// NS-369: the operator briefing. Pure precedence over signals, then fixture repositories: the trunk's last recorded
// state with its age, the lease holder, a stale gate, and that attention never runs a support task.
import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assertUnderTmp } from "../../../test/safe-git.ts";
import { briefing, renderBriefing, type BriefingSignals } from "./briefing.ts";
import { commonDir } from "./lanes.ts";
import { lockPath } from "./lock.ts";
import { leaseHome, leaseName } from "./landing-run.ts";
import type { Queue, QueueItem } from "./landing-queue.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

const now = new Date("2026-12-10T12:00:00Z");
const entry = (id: string, state: QueueItem["state"], over: Partial<QueueItem> = {}): QueueItem => ({
  kind: "entry", id, at: "2026-12-10T10:00:00Z", by: "t", refs: [{ name: id.toLowerCase(), sha: "abcdef0123", kind: "lane" }], batch: false, trunk: "main", tags: [],
  state, since: "2026-12-10T10:00:00Z", history: [], ...over,
});
const queue = (...items: QueueItem[]): Queue => ({ items, faults: [] });
const quiet: BriefingSignals = {
  stopTheLine: [], trunk: { state: "green", task: "trunk", at: "2026-12-10T11:00:00Z", revision: "abc1234", why: "repo:trunk passed" }, lanes: [], queue: queue(), trunkName: "main", gates: [], head: "abc1234", now,
};
const rule = (s: Partial<BriefingSignals>) => briefing({ ...quiet, ...s }).next.rule;

describe("the next action: one deterministic precedence (NS-369)", () => {
  const p0 = [{ id: "X-9", what: "the build eats data" }];
  const red: BriefingSignals["trunk"] = { state: "red", task: "trunk", at: "2026-12-10T11:00:00Z", since: "2026-12-10T08:00:00Z", revision: "abc1234", why: "repo:trunk failed (exit 1)" };
  const lanes = [{ id: "alpha", state: "open" as const, ahead: 2 }];
  const stale = [{ name: "land", outcome: "holds" as const, revision: "old1234", at: "2026-12-10T09:00:00Z", stale: true }];
  const all = { stopTheLine: p0, trunk: red, queue: queue(entry("Q-1", "queued")), lanes, gates: stale, work: { id: "W-1", what: "ranked" } };

  test("each rung outranks the ones below it", () => {
    expect(rule(all)).toBe("stop-the-line");
    expect(rule({ ...all, stopTheLine: [] })).toBe("red-trunk");
    expect(rule({ ...all, stopTheLine: [], trunk: quiet.trunk })).toBe("queue");
    expect(rule({ ...all, stopTheLine: [], trunk: quiet.trunk, queue: queue() })).toBe("ready-lane");
    expect(rule({ ...all, stopTheLine: [], trunk: quiet.trunk, queue: queue(), lanes: [] })).toBe("stale-gate");
    expect(rule({ ...all, stopTheLine: [], trunk: quiet.trunk, queue: queue(), lanes: [], gates: [] })).toBe("ranked-work");
    expect(rule({})).toBe("quiet");
  });

  test("red trunk: names the mend, since when, and the remote-red entry waiting on it", () => {
    const n = briefing({ ...quiet, trunk: red, queue: queue(entry("Q-2", "remote-red", { why: "ci red after landing" })) }).next;
    expect(n.says).toBe("mend main: trunk is red since 4h ago; Q-2 waits on it");
    expect(n.because.join(" ")).toContain("Q-2 is remote-red");
    expect(n.command).toContain("hs landing resume Q-2");
    // A remote-red entry makes the trunk red even when no status is recorded.
    expect(rule({ queue: queue(entry("Q-2", "remote-red")) })).toBe("red-trunk");
  });

  test("queue: a live lease says wait; held entries need a person; queued entries with no runner say run it", () => {
    const lease = { pid: 4242, at: "2026-12-10T11:55:00Z", alive: true };
    expect(briefing({ ...quiet, lease, queue: queue(entry("Q-1", "queued")) }).next.says).toContain("wait: a landing run holds the main lease (pid 4242, 5m)");
    // A dead holder's lease is not a hold.
    expect(rule({ lease: { ...lease, alive: false }, queue: queue(entry("Q-1", "queued")) })).toBe("queue");
    expect(briefing({ ...quiet, lease: { ...lease, alive: false }, queue: queue(entry("Q-1", "queued")) }).queue.lease).toBeUndefined();
    const held = briefing({ ...quiet, queue: queue(entry("Q-1", "queued"), entry("Q-2", "held", { why: "waiting on a decision" })) }).next;
    expect(held.says).toBe("queue: Q-2 is held (waiting on a decision)");
    expect(held.because[0]).toContain("queue position 2 of 2");
    const run = briefing({ ...quiet, queue: queue(entry("Q-1", "queued"), entry("Q-3", "queued")) }).next;
    expect(run.says).toBe("hs landing run: 2 queued, trunk green");
    expect(run.command).toBe("hs landing run --apply");
    expect(run.because[0]).toContain("queue position 1 of 2");
  });

  test("ready lanes name the lane, its commits and the land gate's word; refused and landed lanes are not ready", () => {
    const g = [{ name: "land", outcome: "holds" as const, revision: "abc1234", at: "2026-12-10T11:00:00Z", stale: false }];
    const n = briefing({ ...quiet, lanes, gates: g }).next;
    expect(n.says).toBe("land lane alpha (2 commits ahead; gate land holds at HEAD)");
    expect(rule({ lanes: [{ id: "a", state: "refused", ahead: 1, why: "gate-failed in L-1" }, { id: "b", state: "landed", ahead: 0 }] })).toBe("quiet");
  });

  test("stale gates and the ranked work close the list", () => {
    expect(briefing({ ...quiet, gates: stale }).next.says).toBe("re-run gate land: stale at HEAD");
    expect(briefing({ ...quiet, gates: stale }).next.command).toBe("hs gate land");
    expect(briefing({ ...quiet, work: { id: "W-1", what: "ranked" } }).next.says).toBe("work W-1: ranked");
  });

  test("the same signals give the same briefing, and it renders as trunk, lanes, queue, gates, next", () => {
    const b = briefing({ ...quiet, queue: queue(entry("Q-1", "queued")), lanes, gates: stale });
    expect(briefing({ ...quiet, queue: queue(entry("Q-1", "queued")), lanes, gates: stale })).toEqual(b);
    const lines = renderBriefing(b);
    expect(lines.map((l) => l.slice(0, 5))).toEqual(["trunk", "lanes", "queue", "gates", "next:", "     "]);
    expect(lines[0]).toBe("trunk:  green, recorded 1h ago at abc1234");
    expect(lines[2]).toBe("queue:  1 queued; first Q-1 queued");
    expect(lines[3]).toBe("gates:  stale at HEAD: land");
  });
});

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

/** A repository declaring a trunk_status task that would write a sentinel if anything ran it. */
function repo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-brief-")));
  const sentinel = join(root, "..", `sentinel-${root.split("-").pop()}`);
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(
    join(root, ".haystack"),
    `[register]\nsources = ["register.md"]\n[land]\ntrunk_status = "trunk"\n[support.trunk]\ncommand = 'touch ${sentinel}; exit 0'\n[gate.land]\nrequires = ["repo:trunk"]\n`,
  );
  writeFileSync(join(root, "register.md"), "# Register\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  const receipt = (capability: string, status: string, exit: number | undefined, at: string) => {
    const dir = join(commonDir(root), "haystack");
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "receipts.ndjson"), `${JSON.stringify({ run: `r-${at}`, capability, status, revision: sh(root, "rev-parse", "--short", "HEAD"), runner: "t", origin: "direct", finished_at: at, digest: exit === undefined ? {} : { exit_code: exit } })}\n`);
  };
  return { root, sentinel, receipt, json: () => JSON.parse(hs(root, "attention", "--json").out).briefing };
}

describe("hs attention runs nothing heavy (NS-369)", () => {
  test("it never runs the trunk_status task: no sentinel, and an unrecorded trunk is unknown", () => {
    const r = repo();
    const text = hs(r.root, "attention");
    expect(text.code).toBe(0);
    expect(text.out).toContain("trunk:  unknown (hs landing run records it)");
    expect(r.json().trunk.state).toBe("unknown");
    expect(existsSync(r.sentinel)).toBe(false);
  });

  test("the trunk is the last recorded receipt: green with its age, red since the first red of the run", () => {
    const r = repo();
    r.receipt("repo:trunk", "passed", 0, new Date(Date.now() - 5 * 3_600_000).toISOString());
    expect(r.json().trunk).toMatchObject({ state: "green", task: "trunk" });
    expect(hs(r.root, "attention").out).toMatch(/trunk:  green, recorded 5h ago/);
    r.receipt("repo:trunk", "failed", 1, new Date(Date.now() - 3 * 3_600_000).toISOString());
    r.receipt("repo:trunk", "failed", 1, new Date(Date.now() - 1 * 3_600_000).toISOString());
    const t = r.json();
    expect(t.trunk.state).toBe("red");
    expect(t.next.rule).toBe("red-trunk");
    expect(hs(r.root, "attention").out).toContain("mend main: trunk is red since 3h ago");
    // A failure that is not exit 1 cannot say red: unknown.
    r.receipt("repo:trunk", "failed", 127, new Date().toISOString());
    expect(r.json().trunk.state).toBe("unknown");
    expect(existsSync(r.sentinel)).toBe(false);
  });

  test("the lease holder is read without taking the lease", () => {
    const r = repo();
    const path = lockPath(leaseHome(r.root), leaseName("main"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ pid: process.pid, at: Date.now() - 120_000 }));
    const q = r.json().queue;
    expect(q.lease).toMatchObject({ pid: process.pid, alive: true });
    expect(r.json().next.says).toContain(`pid ${process.pid}`);
    // Reading it left it as it was: still held by the same process, not broken or replaced.
    expect(JSON.parse(require("node:fs").readFileSync(path, "utf8")).pid).toBe(process.pid);
    // A lease a dead process left is not shown as held.
    writeFileSync(path, JSON.stringify({ pid: 2 ** 22 + 12345, at: Date.now() }));
    expect(r.json().queue.lease).toBeUndefined();
  });

  test("a lane ahead of trunk is ready; a gate evidenced at an older revision is stale at HEAD", () => {
    const r = repo();
    expect(hs(r.root, "lane", "new", "alpha").code).toBe(0);
    const lane = JSON.parse(hs(r.root, "lane", "list", "--json").out).find((l: { id: string }) => l.id === "alpha");
    assertUnderTmp(lane.path);
    writeFileSync(join(lane.path, "a.txt"), "a");
    sh(lane.path, "add", ".");
    sh(lane.path, "commit", "--quiet", "-m", "alpha work");
    const ready = r.json();
    expect(ready.lanes).toEqual([{ id: "alpha", state: "open", ahead: 1 }]);
    expect(ready.next.rule).toBe("ready-lane");
    expect(ready.next.says).toContain("land lane alpha (1 commit ahead");
    // Kept evidence for gate land, taken at a revision that is not HEAD: stale, but a ready lane still comes first.
    const dir = join(commonDir(r.root), "haystack", "evidence");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "gate_land.json"), JSON.stringify({ schema: 1, revision: "0000000", created: "2026-12-09T00:00:00Z", observations: [], verdicts: [] }));
    const g = r.json().gates.find((x: { name: string }) => x.name === "land");
    expect(g).toMatchObject({ outcome: "holds", revision: "0000000", stale: true });
    expect(r.json().next.says).toContain("gate land stale");
    expect(hs(r.root, "lane", "rm", "alpha", "--force").code).toBe(0);
    expect(r.json().next.says).toBe("re-run gate land: stale at HEAD");
  });
});
