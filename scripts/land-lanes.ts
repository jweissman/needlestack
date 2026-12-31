// Lands lanes as one batch, and overlaps the two waits (NS-1057, NS-1109): while CI judges what landed last, the lanes are checked whole, stacked on that very tree, and they land only once
// that CI is green. No check is left out: the gate judges the tree that will be main, once for all of them, and where it fails hs finds whose fault it is. Then nothing lands: mend that
// lane, or leave it out and ask again.
//   bun scripts/land-lanes.ts LANE [LANE ...]

import { existsSync } from "node:fs";
import { join } from "node:path";
import { $ } from "bun";

export interface Steps {
  /** Why nothing can land now: uncommitted work, or a main that is not where its remote is. */
  hindered(): Promise<string | undefined>;
  head(): Promise<string>;
  there(lane: string): boolean;
  /** CI on that very commit, waited for: true only when it ended green. */
  green(sha: string): Promise<boolean>;
  /** Everything a landing would ask of the lanes, stacked in this order on main as it is. */
  check(lanes: readonly string[]): Promise<boolean>;
  land(lanes: readonly string[]): Promise<boolean>;
  say(line: string): void;
}

/** The order of it, without the doing. True when every lane landed and CI is green on the last commit. */
export async function landLanes(lanes: readonly string[], s: Steps): Promise<boolean> {
  const stop = (why: string) => (s.say(`stopped: ${why}`), false);
  const missing = lanes.filter((l) => !s.there(l));
  if (missing.length) return stop(`no lane ${missing.join(", ")}`);
  const all = lanes.join(", ");
  const why = await s.hindered();
  if (why) return stop(why);
  const head = await s.head();
  const [green, holds] = await Promise.all([s.green(head), s.check(lanes)]);
  if (!holds) return stop(`${all}: refused, and nothing landed`);
  if (!green) return stop(`CI is not green on ${head.slice(0, 8)}; ${all} would hold, and did not land`);
  if ((await s.head()) !== head) return stop(`main moved while ${all} was checked`);
  if (!(await s.land(lanes))) return stop(`${all} did not land`);
  const last = await s.head();
  return (await s.green(last)) || stop(`everything landed, and CI is not green on ${last.slice(0, 8)}`);
}

/** What a failed command said: hs gives its verdict on stdout, from the top, and how it went on stderr, which is only told where there is no verdict. */
export function saidOf(stdout: string, stderr: string, most = 20): string {
  const lines = (s: string) => s.split("\n").map((l) => l.trimEnd()).filter(Boolean);
  const verdict = lines(stdout);
  return (verdict.length ? verdict.slice(0, most) : lines(stderr).slice(-most)).join("\n");
}

/** CI's run of the push that made SHA the tip of main, waited for: true only when it ended green. */
export async function greenOn(root: string, sha: string, say: (line: string) => void): Promise<boolean> {
  const began = Date.now();
  for (;;) {
    const r = await $`gh run list --commit ${sha} --branch main --event push --workflow haystack.yml --json status,conclusion`.cwd(root).quiet().nothrow();
    const run = r.exitCode === 0 ? (r.json() as { status: string; conclusion: string }[])[0] : undefined;
    const waited = (Date.now() - began) / 60_000;
    if (run?.status === "completed" || waited > (run ? 30 : 3)) {
      say(`CI on ${sha.slice(0, 8)}: ${run ? run.conclusion || run.status : "no run of it"}`);
      return run?.conclusion === "success";
    }
    await Bun.sleep(15_000);
  }
}

if (import.meta.main) {
  const root = (await $`git worktree list --porcelain`.text()).split("\n")[0]!.slice("worktree ".length);
  const at = (lane: string) => join(`${root}.lanes`, lane);
  const say = (line: string) => console.log(`${new Date().toTimeString().slice(0, 8)}  ${line}`);
  const git = async (...args: string[]) => (await $`git ${args}`.cwd(root).quiet().text()).trim();
  /** Runs it, and says the end of what it printed where it failed. */
  const holds = async (what: string, cwd: string, ...cmd: string[]) => {
    const began = Date.now();
    const r = await $`${cmd}`.cwd(cwd).quiet().nothrow();
    say(`${r.exitCode ? "✗" : "✓"} ${what}  ${Math.round((Date.now() - began) / 1000)} s${r.exitCode ? `\n${saidOf(r.stdout.toString(), r.stderr.toString())}` : ""}`);
    return r.exitCode === 0;
  };
  const steps: Steps = {
    say,
    there: (lane) => existsSync(at(lane)),
    head: () => git("rev-parse", "main"),
    async hindered() {
      if (await git("status", "--porcelain")) return "main has uncommitted work";
      await git("fetch", "-q", "origin");
      return (await git("rev-parse", "main")) === (await git("rev-parse", "origin/main")) ? undefined : "main is not where origin/main is";
    },
    green: (sha) => greenOn(root, sha, say),
    async check(lanes) {
      // What takes seconds is asked of every lane, side by side, before what takes minutes; and each says all that is wrong with it.
      const quick = await Promise.all(lanes.map(async (lane) => {
        if ((await $`git status --porcelain`.cwd(at(lane)).quiet().text()).trim()) return say(`${lane} has uncommitted work`), false;
        if (!(await holds(`${lane}: rebased on main`, at(lane), "git", "rebase", "-q", "main"))) return await $`git rebase --abort`.cwd(at(lane)).quiet().nothrow(), false;
        return holds(`${lane}: what takes seconds (bun run ready --quick)`, at(lane), "bun", join(root, "scripts/ready.ts"), "--quick");
      }));
      return quick.every(Boolean) && holds(`${lanes.join(", ")}: the gate, on the tree that would land`, root, "bun", "bin/hs", "land", ...lanes, "--dry-run");
    },
    async land(lanes) {
      const all = lanes.join(", ");
      if (!(await holds(`${all}: queued`, root, "bun", "bin/hs", "landing", "enqueue", lanes.join(","), ...(lanes.length > 1 ? ["--batch"] : []), "--apply"))) return false;
      if (!(await holds(`${all}: landed and pushed`, root, "bun", "bin/hs", "landing", "run", "--apply")) || lanes.some((l) => existsSync(at(l)))) return false;
      if (!(await holds("the baselines", root, "bun", "bin/hs", "ratchets", "--update"))) return false;
      if (await git("status", "--porcelain", "--", ".", ":!ratchets")) return say("more than baselines changed"), false;
      if (!(await git("status", "--porcelain"))) return true;
      await git("add", "ratchets");
      await git("commit", "-q", "-m", `Baselines after ${all}`);
      return holds("the baselines pushed", root, "git", "push", "-q");
    },
  };
  const lanes = process.argv.slice(2);
  if (!lanes.length) console.error("bun scripts/land-lanes.ts LANE [LANE ...]"), process.exit(2);
  process.exit((await landLanes(lanes, steps)) ? 0 : 1);
}
