// NS-490: hs landing run publishes (push) and tidies after a landing, and carries a config approval with the entry.
// Temp repositories with a local bare remote; no network.
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, rmSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig, landPublishProblem } from "../../../packages/protocol/src/index.ts";
import { newLane, readLanes } from "./lanes.ts";
import { readQueue } from "./landing-queue.ts";
import { lint } from "./lint.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));

const TOML = (land: string, requires = '["repo:ok"]') => `[register]
sources = ["register.md"]
[land]
${land}
[support.ok]
command = "true"
permissions = ["repository:read"]
[support.strict]
command = "test ! -f nostrict.txt"
permissions = ["repository:read"]
[gate.land]
requires = ${requires}
`;

/** main (with a bare origin it tracks), and lanes made by the caller. */
function repo(land: string, requires?: string) {
  const root = tmp("hs-pub-");
  const bare = tmp("hs-pub-bare-");
  sh(bare, "init", "--quiet", "--bare", "-b", "main");
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), TOML(land, requires));
  writeFileSync(join(root, "register.md"), "# Register\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  sh(root, "remote", "add", "origin", bare);
  sh(root, "push", "--quiet", "-u", "origin", "main");
  const lane = async (id: string, file = `${id}.txt`, extra: Record<string, string> = {}) => {
    const l = await newLane(root, id);
    for (const [f, t] of Object.entries({ [file]: id, ...extra })) writeFileSync(join(l.path, f), t);
    sh(l.path, "add", ".");
    sh(l.path, "commit", "--quiet", "-m", id);
    return l;
  };
  const run = (...a: string[]) => hs(root, "landing", "run", "--apply", ...a);
  return { root, bare, lane, run };
}

describe("[land] publish and tidy (NS-490)", () => {
  test("publish = push pushes trunk to its upstream after landing and notes the pushed sha; tidy removes the clean lane", async () => {
    const { root, bare, lane, run } = repo('publish = "push"\ntidy = true');
    const l = await lane("NS-1");
    expect(hs(root, "landing", "enqueue", "NS-1", "--apply").code).toBe(0);
    const plan = hs(root, "landing", "run");
    expect(plan.out).toContain("then push main to its upstream, tidy the lane if it is clean");
    const r = run();
    expect(r.code).toBe(0);
    const head = sh(root, "rev-parse", "main");
    expect(sh(bare, "rev-parse", "main")).toBe(head);
    expect(r.out).toContain(`published ${head.slice(0, 8)}`);
    expect(r.out).toContain("tidied lane NS-1");
    expect(readQueue(root).items[0]!.state).toBe("landed");
    expect(existsSync(l.path)).toBe(false);
    expect((await readLanes(root)).length).toBe(0);
    expect(Bun.spawnSync(["git", "rev-parse", "--verify", "--quiet", l.branch], { cwd: root }).exitCode).not.toBe(0);
  });

  test("without publish nothing is pushed; without tidy the lane stays", async () => {
    const { root, bare, lane, run } = repo("");
    const before = sh(bare, "rev-parse", "main");
    const l = await lane("NS-1");
    hs(root, "landing", "enqueue", "NS-1", "--apply");
    expect(run().code).toBe(0);
    expect(sh(bare, "rev-parse", "main")).toBe(before);
    expect(existsSync(l.path)).toBe(true);
  });

  test("a failed push leaves the entry unpublished and stops the run; resume publishes without landing again", async () => {
    const { root, bare, lane, run } = repo('publish = "push"');
    await lane("NS-1");
    await lane("NS-2");
    hs(root, "landing", "enqueue", "NS-1,NS-2", "--apply");
    // Reject one push, then allow retry of the same judged candidate.
    const hook = join(bare, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\nexit 1\n");
    chmodSync(hook, 0o755);
    const r = run("--json");
    expect(r.code).toBe(1);
    const report = JSON.parse(r.out);
    expect(report.status).toBe("stopped");
    expect(report.steps.map((s: { outcome: string }) => s.outcome)).toEqual(["unpublished"]);
    const states = readQueue(root).items.map((i) => i.state);
    expect(states).toEqual(["unpublished", "queued"]);
    expect(readQueue(root).items[0]!.why).toContain("landed, not published");
    const landedHead = sh(root, "rev-parse", "main");
    // A second run refuses to go on while an entry is unpublished.
    expect(JSON.parse(run("--json").out).stopped).toContain("landed but not published");
    rmSync(hook);
    const id = readQueue(root).items[0]!.id;
    expect(hs(root, "landing", "resume", id, "--apply").code).toBe(0);
    const again = run();
    expect(again.code).toBe(0);
    expect(again.out).toContain("already landed");
    expect(again.out).toContain("published");
    expect(sh(bare, "rev-parse", "main")).toBe(sh(root, "rev-parse", "main"));
    // NS-1 was not landed a second time; NS-2 landed after it.
    const log = sh(root, "log", "--format=%s", "main");
    expect(log.split("\n").filter((s) => s === "NS-1").length).toBe(1);
    expect(readQueue(root).items.map((i) => i.state)).toEqual(["landed", "landed"]);
    expect(landedHead).toHaveLength(40);
  });

  test("tidy keeps a lane with commits trunk lacks or uncommitted changes, and says so", async () => {
    const { root, lane } = repo("tidy = true");
    const l = await lane("NS-1");
    const { tidy } = await import("./landing-trunk.ts");
    writeFileSync(join(l.path, "unlanded.txt"), "never landed");
    sh(l.path, "add", ".");
    sh(l.path, "commit", "--quiet", "-m", "unlanded");
    const item = { refs: [{ name: "NS-1", sha: "0".repeat(40), kind: "lane" as const }], trunk: "main" } as never;
    const said = await tidy(root, item);
    expect(said[0]).toContain("kept lane NS-1");
    expect(said[0]).toContain("lacks");
    expect(existsSync(l.path)).toBe(true);
    // uncommitted changes are kept too
    const m = await lane("NS-2");
    sh(root, "merge", "--quiet", "--ff-only", m.branch);
    writeFileSync(join(m.path, "dirty.txt"), "dirty");
    const said2 = await tidy(root, { refs: [{ name: "NS-2", sha: "0".repeat(40), kind: "lane" as const }], trunk: "main" } as never);
    expect(said2[0]).toContain("kept lane NS-2");
    expect(existsSync(m.path)).toBe(true);
  });

  for (const how of ["conflict", "culprit"] as const) {
    test(`NS-503: tidy leaves the lane and branch of a batch member that was left out (${how}); only the landed lane is tidied`, async () => {
      const { root, bare, lane, run } = repo('publish = "push"\ntidy = true', how === "culprit" ? '["repo:ok", "repo:strict"]' : undefined);
      const one = await lane("NS-1", "shared.txt");
      const two = how === "conflict" ? await lane("NS-2", "shared.txt", { "shared.txt": "from two\n" }) : await lane("NS-2", "nostrict.txt");
      expect(hs(root, "landing", "enqueue", "NS-1,NS-2", "--batch", "--apply").code).toBe(0);
      const r = run();
      expect(r.out).toContain("LEFT OUT");
      expect(r.out).toContain("tidied lane NS-1");
      expect(r.out).not.toContain("tidied lane NS-2");
      expect(existsSync(one.path)).toBe(false);
      expect(existsSync(two.path)).toBe(true);
      expect((await readLanes(root)).map((l) => l.id)).toEqual(["NS-2"]);
      const has = (b: string) => Bun.spawnSync(["git", "rev-parse", "--verify", "--quiet", b], { cwd: root }).exitCode === 0;
      expect(has(one.branch)).toBe(false);
      expect(has(two.branch)).toBe(true);
      expect(sh(bare, "rev-parse", "main")).toBe(sh(root, "rev-parse", "main"));
      // the re-queued left-out lane is tried again in the same run and fails again; it never lands
      expect(readQueue(root).items.some((i) => i.refs.length === 1 && i.refs[0]!.name === "NS-2" && i.state !== "landed")).toBe(true);
    }, 60_000);
  }

  test("an entry with --accept-config lands a .haystack loosening; one without is refused", async () => {
    const { root, lane, run } = repo("", '["repo:ok", "repo:strict"]');
    // The lane removes the strict requirement from the gate and adds a file that requirement would reject.
    await lane("NS-1", "nostrict.txt", { ".haystack": TOML("", '["repo:ok"]') });
    await lane("NS-2", "other.txt", { ".haystack": TOML("", '["repo:ok"]') });
    expect(hs(root, "landing", "enqueue", "NS-1", "--accept-config", "--apply").err).toContain("--reason");
    expect(readQueue(root).items.length).toBe(0);
    // NS-2 first (no approval, refused), then NS-1 (approved, lands and loosens trunk's gate).
    expect(hs(root, "landing", "enqueue", "NS-2", "--apply").code).toBe(0);
    expect(hs(root, "landing", "enqueue", "NS-1", "--accept-config", "--reason", "strict is retired", "--apply").code).toBe(0);
    const q = hs(root, "landing", "queue");
    expect(q.out).toContain("config accepted: strict is retired");
    const r = run("--json");
    const steps = JSON.parse(r.out).steps as { id: string; outcome: string; why: string }[];
    const items = readQueue(root).items;
    expect(items[0]!.refs[0]!.name).toBe("NS-2");
    expect(items[0]!.state).toBe("failed");
    expect(items[0]!.why).toContain("config-refused");
    expect(items[1]!.state).toBe("landed");
    expect(steps.length).toBe(2);
  });

  test("[land] publish = a command is refused by the runner, by lint and by the validator", async () => {
    const { root } = repo('publish = "rm -rf /"');
    expect(landPublishProblem({ publish: "rm -rf /" })).toContain("never a command");
    expect(landPublishProblem({ publish: "push", tidy: true })).toBeUndefined();
    const cfg = await readHaystackConfig(root);
    const l = await lint(root, cfg);
    expect(l.errors.some((e) => e.rule === "land-publish")).toBe(true);
    const r = hs(root, "landing", "run", "--apply");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("not a step hs knows");
  });
});

describe("publish needs an upstream before anything lands (NS-600)", () => {
  test("a trunk pushed without -u: the run refuses up front with the fix, lands nothing, and the entry stays queued", async () => {
    const { root, bare, lane, run } = repo('publish = "push"');
    sh(root, "branch", "--unset-upstream", "main");
    const before = sh(root, "rev-parse", "main");
    await lane("NS-1");
    expect(hs(root, "landing", "enqueue", "NS-1", "--apply").code).toBe(0);
    const r = run();
    expect(r.code).toBe(1);
    expect(r.out + r.err).toContain("git branch --set-upstream-to=origin/main main");
    expect(r.out + r.err).toContain("nothing landed");
    expect(sh(root, "rev-parse", "main")).toBe(before);
    expect(sh(bare, "rev-parse", "main")).toBe(before);
    expect(readQueue(root).items.at(-1)!.state).toBe("queued");
    // The fix it names works: the same entry then lands and publishes.
    sh(root, "branch", "--set-upstream-to=origin/main", "main");
    const again = run();
    expect(again.code).toBe(0);
    expect(sh(bare, "rev-parse", "main")).toBe(sh(root, "rev-parse", "main"));
    expect(readQueue(root).items.at(-1)!.state).toBe("landed");
  });

  test("a repository with no remote at all says to add one", async () => {
    const { root, lane, run } = repo('publish = "push"');
    sh(root, "branch", "--unset-upstream", "main");
    sh(root, "remote", "remove", "origin");
    await lane("NS-1");
    hs(root, "landing", "enqueue", "NS-1", "--apply");
    const r = run();
    expect(r.code).toBe(1);
    expect(r.out + r.err).toContain("git remote add origin URL");
  });
});
