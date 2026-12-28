// NS-556 (a queue entry that needs a green CI run of its own) and NS-559 (the reverts guard, exit 5). Local repositories only:
// a fake CI is a support task reading files the test sets; nothing here touches the network.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { newLane } from "./lanes.ts";
import { readQueue } from "./landing-queue.ts";
import { runQueue } from "./landing-run.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}
const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stdin: "ignore", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));

/** main with a local trunk, a gate that always passes, and a fake CI: ci/<sha> says that sha's state, else ci/default. */
function repo(extra = "", ciDeclared = true) {
  const root = tmp("hs-guard-");
  const D = tmp("hs-guard-ctl-");
  mkdirSync(join(D, "ci"));
  writeFileSync(join(D, "ci", "default"), "pending");
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n[land]\n${ciDeclared ? 'ci_status = "ci"\n' : ""}ci_poll = 10\nci_timeout = 100\n${extra}\n` +
    `[support.ok]\ncommand = "true"\npermissions = ["repository:read"]\n[gate.land]\nrequires = ["repo:ok"]\n` +
    `[support.ci]\ncommand = 'f=${D}/ci/$1; [ -f $f ] || f=${D}/ci/default; case "$(cat $f)" in green) exit 0;; red) exit 1;; pending) exit 2;; esac; exit 9'\npermissions = ["repository:read"]\n`);
  writeFileSync(join(root, "register.md"), "# Register\n");
  writeFileSync(join(root, "keep.txt"), "keep");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  const lane = async (id: string, edit: (dir: string) => void = (d) => writeFileSync(join(d, `${id}.txt`), id), enq: string[] = []) => {
    const l = await newLane(root, id);
    edit(l.path);
    sh(l.path, "add", "-A");
    sh(l.path, "commit", "--quiet", "-m", id);
    expect(hs(root, "landing", "enqueue", id, ...enq, "--apply").code).toBe(0);
    return sh(l.path, "rev-parse", "HEAD");
  };
  const ci = (state: string, sha = "default") => writeFileSync(join(D, "ci", sha), state);
  const run = async () => {
    let t = 0;
    const said: string[] = [];
    const config = await readHaystackConfig(root);
    const report = await runQueue({ root, config, runner: "test", revision: "test" }, "main", { apply: true, say: (l) => said.push(l), now: () => t, sleep: async (ms) => void (t += ms) });
    return { report, said: said.join("\n") };
  };
  return { root, lane, ci, run, state: () => readQueue(root).items.map((i) => i.state), cleanup: () => (rmSync(root, { recursive: true, force: true }), rmSync(D, { recursive: true, force: true })) };
}

describe("a queue entry that needs CI (NS-556)", () => {
  test("enqueue --needs-ci is refused without a declared [land] ci_status", () => {
    const r = repo("", false);
    sh(r.root, "branch", "b");
    const e = hs(r.root, "landing", "enqueue", "b", "--needs-ci", "--apply");
    expect(e.code).not.toBe(0);
    expect(e.err + e.out).toContain("ci_status");
    expect(readQueue(r.root).items).toEqual([]);
    r.cleanup();
  });

  test("it waits with a reason while CI on its own sha is running, then lands once that sha is green", async () => {
    const r = repo();
    const sha = await r.lane("NS-1", undefined, ["--needs-ci"]);
    expect(readQueue(r.root).items[0]!.needsCi).toBe(true);
    const first = await r.run();
    expect(first.report.code).toBe(6);
    expect(first.report.stopped).toContain("needs CI");
    expect(first.report.stopped).toContain(sha.slice(0, 8));
    expect(r.state()).toEqual(["queued"]);
    r.ci("green", sha);
    r.ci("green"); // trunk's own head, for the NS-558 wait
    const second = await r.run();
    expect(second.report.code).toBeUndefined();
    expect(r.state()).toEqual(["landed"]);
    r.cleanup();
  });

  test("it fails with a reason when CI on its own sha is red, and a plain entry beside it still lands", async () => {
    const r = repo();
    const bad = await r.lane("NS-1", undefined, ["--needs-ci"]);
    await r.lane("NS-2");
    r.ci("green");
    r.ci("red", bad);
    const { report } = await r.run();
    const items = readQueue(r.root).items;
    expect(items.map((i) => i.state)).toEqual(["failed", "landed"]);
    expect(items[0]!.why).toContain("needs CI: CI is red on NS-1");
    expect(report.steps.find((s) => s.outcome === "failed")?.why).toContain("red");
    r.cleanup();
  });

  test("a dry run reads no CI and says the entry will need it", async () => {
    const r = repo();
    await r.lane("NS-1", undefined, ["--needs-ci"]);
    const out = hs(r.root, "landing", "run");
    expect(out.out).toContain("needs green CI");
    expect(r.state()).toEqual(["queued"]);
    r.cleanup();
  });
});

describe("the reverts guard (NS-559)", () => {
  const rm = (d: string) => rmSync(join(d, "keep.txt"));

  test("hs land refuses a lane that deletes a file main touched recently, exit 5, trunk unmoved", async () => {
    const r = repo();
    await r.lane("NS-9", rm);
    const before = sh(r.root, "rev-parse", "main");
    const l = hs(r.root, "land", "NS-9");
    expect(l.code).toBe(5);
    expect(l.out).toContain("keep.txt");
    expect(l.out).toContain("--allow-reverts");
    expect(sh(r.root, "rev-parse", "main")).toBe(before);
    r.cleanup();
  });

  test("a person names it with --allow-reverts WHY: it lands, and the receipt says so", async () => {
    const r = repo();
    await r.lane("NS-9", rm);
    const l = hs(r.root, "land", "NS-9", "--allow-reverts", "keep.txt is replaced by lib/keep.ts", "--json");
    expect(l.code).toBe(0);
    const landing = JSON.parse(l.out);
    expect(landing.reverts.files).toEqual(["keep.txt"]);
    expect(landing.reverts.allowed.reason).toContain("replaced");
    r.cleanup();
  });

  test("reverts_days = 0 turns the guard off", async () => {
    const r = repo("reverts_days = 0");
    await r.lane("NS-9", rm);
    expect(hs(r.root, "land", "NS-9").code).toBe(0);
    r.cleanup();
  });

  test("a file main last touched before [land] reverts_days may be deleted", async () => {
    const old = repo("reverts_days = 3");
    // Re-date the base commit to 30 days ago: its files are no longer recent.
    const date = new Date(Date.now() - 30 * 86_400_000).toISOString();
    Bun.spawnSync(["git", "commit", "--quiet", "--amend", "--no-edit", "--date", date], { cwd: old.root, env: { ...process.env, GIT_COMMITTER_DATE: date }, stdin: "ignore" });
    await old.lane("NS-9", rm);
    expect(hs(old.root, "land", "NS-9").code).toBe(0);
    old.cleanup();
  });

  test("the queue run fails that entry with the reason and exit 5; --allow-reverts on the entry carries the approval", async () => {
    const r = repo("");
    await r.lane("NS-9", rm);
    const id = readQueue(r.root).items[0]!.id;
    r.ci("green");
    const run = hs(r.root, "landing", "run", "--apply");
    expect(run.code).toBe(5);
    expect(readQueue(r.root).items[0]!.why).toContain("reverts guard");
    expect(hs(r.root, "landing", "retire", id, "--reason", "redo", "--apply").code).toBe(0);
    expect(hs(r.root, "landing", "enqueue", "NS-9", "--allow-reverts", "superseded by lib/keep.ts", "--apply").code).toBe(0);
    const again = hs(r.root, "landing", "run", "--apply");
    expect(again.code).toBe(0);
    expect(r.state().at(-1)).toBe("landed");
    r.cleanup();
  });

  test("enqueue --allow-reverts needs a reason", () => {
    const r = repo();
    sh(r.root, "branch", "b");
    const e = hs(r.root, "landing", "enqueue", "b", "--allow-reverts", " ", "--apply");
    expect(e.code).not.toBe(0);
    r.cleanup();
  });
});

test("an entry refused before its gate says in the queue what refused it and what clears it (NS-959)", async () => {
  const f = repo("", false);
  await f.lane("x"); // its one commit is called "x"
  const { report, said } = await f.run();
  const why = /hs land: refused: x: commit [0-9a-f]+ is called "x", which says nothing of what it does[\s\S]*reword it/;
  expect(f.state()).toEqual(["failed"]);
  expect(said).toMatch(why);
  expect(report.steps[0]!.why).toMatch(why);
  expect(hs(f.root, "landing", "queue").out).toMatch(why);
  f.cleanup();
}, 30_000);
