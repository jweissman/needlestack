// NS-541: an adopter's own queue in `hs landing`. Fake commands and fixture files; no network.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { externalAlerts, parseExternal, type ExternalQueue } from "./landing-external.ts";

const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
const ADAPTER = join(import.meta.dir, "..", "..", "..", "examples", "landing-external", "kyrie-queue.ts");
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "hs-ext-")));
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
function repo(external: string, json?: string) {
  const root = tmp();
  Bun.spawnSync(["git", "init", "--quiet", "-b", "main"], { cwd: root });
  writeFileSync(join(root, "register.md"), "# Register\n");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n\n[landing.external]\n${external}\n`);
  if (json !== undefined) writeFileSync(join(root, "ext.json"), json);
  return root;
}

const sick: ExternalQueue = {
  entries: [
    { tag: "a", sha: "aaa", state: "failed" },
    { tag: "a", sha: "aab", state: "queued" },
    { tag: "b", sha: "bbb", state: "failed", note: "gate red" },
    { tag: "c", sha: "ccc", state: "gating" },
  ],
  watcher: { alive: false, pid: 7 },
  locks: [{ path: "/x/wt-gate", holder: "queue.sh", alive: false }],
  nightly: { status: "red", since: "Mon" },
  main: { status: "green" },
};

describe("alerts", () => {
  test("in order, each with a next step; a failed entry requeued is not alerted", () => {
    const a = externalAlerts(sick);
    expect(a.map((x) => x.kind)).toEqual(["failed", "watcher", "lock", "nightly"]);
    expect(a[0]!.what).toContain("b failed, not requeued or retired");
    expect(a[1]!.what).toContain("locks held: /x/wt-gate");
    expect(a[2]!.what).toContain("safe to clear");
    expect(a[3]!.what).toBe("nightly red since Mon; push CI green");
    expect(a.every((x) => x.next.length > 0)).toBe(true);
  });
  test("main red says the queue stops; a nightly red beside red main is not the news", () => {
    const a = externalAlerts({ entries: [], nightly: { status: "red" }, main: { status: "red" } });
    expect(a.map((x) => x.kind)).toEqual(["main"]);
    expect(a[0]!.what).toBe("main is red: the queue stops; only mend lines land");
  });
  test("a dead watcher with nothing waiting is quiet", () => {
    expect(externalAlerts({ entries: [{ tag: "a", sha: "1", state: "landed" }], watcher: { alive: false } })).toEqual([]);
  });
  test("parse refuses a bad shape", () => {
    expect(parseExternal("nope")).toContain("not JSON");
    expect(parseExternal('{"entries":[{"tag":"a","sha":"1","state":"odd"}]}')).toContain("entry 1");
  });
});

describe("hs landing with [landing.external]", () => {
  test("shows the section and the alerts, text and json", () => {
    const root = repo('command = ["cat", "ext.json"]', JSON.stringify(sick));
    const t = hs(root, "landing");
    expect(t.out).toContain("external queue (cat ext.json)");
    expect(t.out).toContain("needs a person:");
    expect(t.out.indexOf("b failed, not requeued")).toBeLessThan(t.out.indexOf("watcher is not running"));
    expect(t.out).toContain("nothing is waiting to land");
    const j = JSON.parse(hs(root, "landing", "--json").out);
    expect(j.external.ok).toBe(true);
    expect(j.external.alerts).toHaveLength(4);
  });
  test("bad JSON and a failing command are one line, and the own queue still shows", () => {
    for (const [ext, json, want] of [['command = ["cat", "ext.json"]', "not json", "external queue: cat ext.json failed: not JSON"], ['command = ["false"]', undefined, "external queue: false failed: exit 1"]] as const) {
      const r = hs(repo(ext, json), "landing");
      expect(r.out).toContain("nothing is waiting to land");
      expect(r.out.split("\n").filter((l) => l.startsWith("external queue:"))).toHaveLength(1);
      expect(r.out).toContain(want);
    }
  });
  test("a command that runs past its timeout is reported", () => {
    const r = hs(repo('command = ["sleep", "5"]\ntimeout = 1'), "landing");
    expect(r.out).toContain("failed: timed out after 1s");
  });
  test("nothing declared, nothing shown", () => {
    const root = repo("");
    expect(hs(root, "landing").out).not.toContain("external queue");
  });
});

describe("the Kyrie adapter", () => {
  test("landed, failed, failed-then-requeued, queued; dead watcher; stale gate tree; nightly red", () => {
    const d = tmp();
    mkdirSync(join(d, "logs"));
    mkdirSync(join(d, "wt-gate"));
    writeFileSync(join(d, "queue-1.txt"), ["# done alpha wt-alpha aaa111", "# failed beta wt-beta bbb222", "# failed gamma wt-gamma ccc333", "gamma wt-gamma ccc444", "delta wt-delta ddd555", ""].join("\n"));
    writeFileSync(join(d, "logs", "beta-run.log"), "gating bbb222\ncheck:fast failed\n");
    utimesSync(join(d, "logs", "beta-run.log"), new Date("2026-12-12T10:00:00Z"), new Date("2026-12-12T10:00:00Z"));
    writeFileSync(join(d, "ps.txt"), "1 /sbin/launchd\n42 bash scripts/landing/other.sh\n");
    const gh = (...c: (string | undefined)[]) => JSON.stringify(c.map((x, i) => ({ conclusion: x, status: "completed", createdAt: `2026-12-1${5 - i}T00:00:00Z`, url: `u${i}` })));
    writeFileSync(join(d, "nightly.json"), gh("failure", "failure", "failure", "success"));
    writeFileSync(join(d, "main.json"), gh("success"));
    const r = Bun.spawnSync(["bun", ADAPTER, d, "--ps", join(d, "ps.txt"), "--nightly", join(d, "nightly.json"), "--main", join(d, "main.json")], { stdout: "pipe", stderr: "pipe" });
    expect(r.exitCode).toBe(0);
    const j = JSON.parse(r.stdout.toString());
    expect(j.entries).toEqual([
      { tag: "alpha", sha: "aaa111", state: "landed", worktree: "wt-alpha" },
      { tag: "beta", sha: "bbb222", state: "failed", at: "2026-12-12T10:00:00.000Z", worktree: "wt-beta", note: "check:fast failed" },
      { tag: "gamma", sha: "ccc333", state: "failed", worktree: "wt-gamma" },
      { tag: "gamma", sha: "ccc444", state: "queued", worktree: "wt-gamma" },
      { tag: "delta", sha: "ddd555", state: "queued", worktree: "wt-delta" },
    ]);
    expect(j.watcher).toEqual({ alive: false });
    expect(j.locks).toEqual([{ path: join(d, "wt-gate"), holder: "queue.sh (not running)", alive: false }]);
    expect(j.nightly).toEqual({ status: "red", since: "2026-12-13T00:00:00Z", url: "u0" });
    expect(j.main).toEqual({ status: "green" });
    // and hs reads it: only beta is failed and not requeued
    const q = parseExternal(r.stdout.toString()) as ExternalQueue;
    expect(externalAlerts(q).map((a) => a.kind)).toEqual(["failed", "watcher", "lock", "nightly"]);
    expect(externalAlerts(q)[0]!.what).toContain("beta failed");
  });
  test("a running watcher makes the first live line gating", () => {
    const d = tmp();
    writeFileSync(join(d, "queue-1.txt"), "one wt-one 111\ntwo wt-two 222\n");
    writeFileSync(join(d, "ps.txt"), "99 bash scripts/landing/queue.sh --watch /var/tmp/kyrie/queue-1.txt\n");
    const j = JSON.parse(Bun.spawnSync(["bun", ADAPTER, d, "--ps", join(d, "ps.txt")], { stdout: "pipe" }).stdout.toString());
    expect(j.entries.map((e: { state: string }) => e.state)).toEqual(["gating", "queued"]);
    expect(j.watcher).toEqual({ alive: true, pid: 99 });
  });
  test("Kyrie's own file formats: a queue file by path, a batch line, a red stop in queue.log, a stale land.lock", () => {
    const fx = join(import.meta.dir, "..", "..", "..", "examples", "landing-external", "fixtures");
    const fixtures = ["queue.txt", "ps.txt", "holders.txt", "land.lock", "logs/queue.log", "logs/beta-run.log"];
    const tracked = Bun.spawnSync(["git", "ls-files", "--error-unmatch", "--", ...fixtures], { cwd: fx, stderr: "pipe", stdout: "pipe" });
    expect(tracked.stderr.toString()).toBe("");
    expect(tracked.exitCode).toBe(0);
    const r = Bun.spawnSync(["bun", ADAPTER, join(fx, "queue.txt"), "--ps", join(fx, "ps.txt"), "--holders", join(fx, "holders.txt")], { stdout: "pipe", stderr: "pipe", env: { ...process.env, KYRIE_LAND_LOCK: join(fx, "land.lock") } });
    expect(r.exitCode).toBe(0);
    const j = JSON.parse(r.stdout.toString());
    expect(j.entries.map((e: { tag: string; state: string; sha: string }) => `${e.tag}:${e.state}:${e.sha}`)).toEqual(["alpha:landed:a1b2c3d", "beta:failed:b2c3d4e", "batch-1:landed:c3d4e5f,d4e5f6a", "gamma:failed:e5f6a7b", "delta:queued:0a1b2c3"]);
    expect(j.entries[1].note).toBe("check:fast exit 1");
    expect(j.entries[2].worktree).toBeUndefined();
    expect(j.watcher).toEqual({ alive: false });
    expect(j.locks).toEqual([{ path: join(fx, "land.lock"), holder: "pid 4242", alive: false }]);
    expect(j.main).toEqual({ status: "red" });
    // hs parses it and raises the failed (beta, gamma), watcher, lock and main alerts
    const q = parseExternal(r.stdout.toString()) as ExternalQueue;
    expect(externalAlerts(q).map((a) => a.kind)).toEqual(["failed", "failed", "watcher", "lock", "main"]);
  });
});
