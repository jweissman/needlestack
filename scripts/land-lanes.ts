// Lands lanes one after the other, and overlaps the two waits (NS-1057): while CI judges what landed last, the next lane is checked whole on that very
// tree, and it lands only once that CI is green. No check is left out; a red CI costs the check of the lane behind it and lands nothing more.
//   bun scripts/land-lanes.ts LANE [LANE ...]

import { existsSync } from "node:fs";
import { join } from "node:path";
import { $ } from "bun";

export interface Steps {
  /** Why nothing can land now: uncommitted work, or a main that is not where its remote is. */
  hindered(): Promise<string | undefined>;
  head(): Promise<string>;
  /** False once a landing has taken the lane: the queue lands what stood in it before, too. */
  there(lane: string): boolean;
  /** CI on that very commit, waited for: true only when it ended green. */
  green(sha: string): Promise<boolean>;
  /** Everything a landing would ask of the lane, on main as it is. */
  check(lane: string): Promise<boolean>;
  land(lane: string): Promise<boolean>;
  say(line: string): void;
}

/** The order of it, without the doing. True when every lane landed and CI is green on the last. */
export async function landLanes(lanes: readonly string[], s: Steps): Promise<boolean> {
  const stop = (why: string) => (s.say(`stopped: ${why}`), false);
  const missing = lanes.filter((l) => !s.there(l));
  if (missing.length) return stop(`no lane ${missing.join(", ")}`);
  for (const lane of lanes) {
    if (!s.there(lane)) {
      s.say(`${lane}: landed with the one before`);
      continue;
    }
    const why = await s.hindered();
    if (why) return stop(`${why}, before ${lane}`);
    const head = await s.head();
    const [green, holds] = await Promise.all([s.green(head), s.check(lane)]);
    if (!holds) return stop(`${lane} does not hold`);
    if (!green) return stop(`CI is not green on ${head.slice(0, 8)}; ${lane} holds, and was not landed`);
    if ((await s.head()) !== head) return stop(`main moved while ${lane} was checked`);
    if (!(await s.land(lane))) return stop(`${lane} did not land`);
  }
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
    async check(lane) {
      if ((await $`git status --porcelain`.cwd(at(lane)).quiet().text()).trim()) return say(`${lane} has uncommitted work`), false;
      if (!(await holds(`${lane}: rebased on main`, at(lane), "git", "rebase", "-q", "main"))) return await $`git rebase --abort`.cwd(at(lane)).quiet().nothrow(), false;
      // What takes a second is asked before what takes minutes.
      if (!(await holds(`${lane}: the command index`, at(lane), "bun", "scripts/gen-commands.ts", "--check"))) return false;
      for (const r of ["printing", "long_functions", "porcelain_gaps", "type_errors_haystack"]) if (!(await holds(`${lane}: ${r}`, at(lane), "bun", "bin/hs", "ratchets", r, "--run"))) return false;
      return holds(`${lane}: the gate, on the tree that would land`, root, "bun", "bin/hs", "land", lane, "--dry-run");
    },
    async land(lane) {
      if (!(await holds(`${lane}: queued`, root, "bun", "bin/hs", "landing", "enqueue", lane, "--apply"))) return false;
      if (!(await holds(`${lane}: landed and pushed`, root, "bun", "bin/hs", "landing", "run", "--apply")) || existsSync(at(lane))) return false;
      if (!(await holds("the baselines", root, "bun", "bin/hs", "ratchets", "--update"))) return false;
      if (await git("status", "--porcelain", "--", ".", ":!ratchets")) return say("more than baselines changed"), false;
      if (!(await git("status", "--porcelain"))) return true;
      await git("add", "ratchets");
      await git("commit", "-q", "-m", `Baselines after ${lane}`);
      return holds("the baselines pushed", root, "git", "push", "-q");
    },
  };
  const lanes = process.argv.slice(2);
  if (!lanes.length) console.error("bun scripts/land-lanes.ts LANE [LANE ...]"), process.exit(2);
  process.exit((await landLanes(lanes, steps)) ? 0 : 1);
}
