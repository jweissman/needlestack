// Commits what changed in docs/ to main and pushes it, and has it judged here and by CI at once (NS-1064). The two ran one after the other, 4 minutes and 3,
// for commits that touch no code. Nothing is left out: it is done when both are green. Any other change goes by a lane.
//   bun scripts/push-docs.ts "MESSAGE"

import { $ } from "bun";
import { grownIdentities } from "../apps/haystack/src/identities.ts";
import { lintFacts } from "../apps/haystack/src/run-facts.ts";
import { readHaystackConfig } from "../packages/protocol/src/index.ts";
import { greenOn, saidOf } from "./land-lanes.ts";

const CENSUS = "ratchets/identities.json";

/** Why these files are not for this script; undefined when they are. */
export function refused(files: readonly string[]): string | undefined {
  if (!files.length) return "nothing changed";
  const other = files.filter((f) => !f.startsWith("docs/") && f !== CENSUS);
  return other.length ? `not documents: ${other.join(", ")}; a lane is for those` : undefined;
}

export interface Steps {
  /** The files git calls changed, staged or new. */
  changed(): Promise<string[]>;
  /** Main is where its remote is. */
  inStep(): Promise<boolean>;
  /** The census takes the new IDs, and lint holds. */
  lint(): Promise<boolean>;
  /** Commits and pushes; the commit's hash, or undefined where the push was refused. */
  push(): Promise<string | undefined>;
  green(sha: string): Promise<boolean>;
  /** The whole suite and every ratchet, here. */
  holds(): Promise<boolean>;
  say(line: string): void;
}

/** The order of it, without the doing. */
export async function pushDocs(s: Steps): Promise<boolean> {
  const stop = (why: string) => (s.say(`stopped: ${why}`), false);
  const why = refused(await s.changed());
  if (why) return stop(why);
  if (!(await s.inStep())) return stop("main is not where origin/main is");
  if (!(await s.lint())) return stop("the register or the atlas does not hold");
  const sha = await s.push();
  if (!sha) return stop("the push was refused; the commit is here");
  const [green, holds] = await Promise.all([s.green(sha), s.holds()]);
  return (green && holds) || stop(`${sha.slice(0, 8)} is on main, and ${[...(green ? [] : ["CI is not green"]), ...(holds ? [] : ["it does not hold here"])].join(", and ")}: mend it first`);
}

if (import.meta.main) {
  const [message, ...more] = process.argv.slice(2);
  if (!message || more.length) console.error('bun scripts/push-docs.ts "MESSAGE"'), process.exit(2);
  const root = (await $`git rev-parse --show-toplevel`.text()).trim();
  const git = async (...args: string[]) => (await $`git ${args}`.cwd(root).quiet().text()).trim();
  if ((await git("symbolic-ref", "--short", "HEAD")) !== "main") console.error("not on main: a lane's documents land with it"), process.exit(2);
  const say = (line: string) => console.log(`${new Date().toTimeString().slice(0, 8)}  ${line}`);
  const hs = async (what: string, ...args: string[]) => {
    const r = await $`bun bin/hs ${args}`.cwd(root).quiet().nothrow();
    say(`${r.exitCode ? "✗" : "✓"} ${what}${r.exitCode ? `\n${saidOf(r.stdout.toString(), r.stderr.toString())}` : ""}`);
    return r.exitCode === 0;
  };
  const ok = await pushDocs({
    say,
    changed: async () => (await $`git status --porcelain=v1 -z --untracked-files=all --no-renames`.cwd(root).quiet().text()).split("\0").filter(Boolean).map((l) => l.slice(3)),
    async inStep() {
      await git("fetch", "-q", "origin");
      return (await git("rev-parse", "main")) === (await git("rev-parse", "origin/main"));
    },
    // New IDs go into the census first: strict, lint refuses one that is not there.
    async lint() {
      const { identities } = await lintFacts({ fresh: true, root, config: await readHaystackConfig(root), runner: "push-docs", revision: await git("rev-parse", "HEAD") });
      const grown = identities && grownIdentities(root, CENSUS, identities);
      if (grown) await Bun.write(`${root}/${CENSUS}`, `${JSON.stringify(grown.census, null, 2)}\n`);
      return hs("lint", "lint", "--strict");
    },
    async push() {
      await git("add", "docs", CENSUS);
      await git("commit", "-q", "-m", message!);
      const tags = (await git("tag", "--list", "sprint/*", "--sort=-creatordate")).split("\n").filter(Boolean).slice(0, 1).map((t) => `refs/tags/${t}`);
      return (await $`git push -q origin main ${tags}`.cwd(root).quiet().nothrow()).exitCode === 0 ? await git("rev-parse", "HEAD") : undefined;
    },
    green: (sha) => greenOn(root, sha, say),
    holds: () => hs("the suite and every ratchet, here", "ratchets", "--run"),
  });
  process.exit(ok ? 0 : 1);
}
