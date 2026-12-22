// NS-525 acceptance (second-hand, written before the fix): a gate runs its cheapest requirements first, and a
// bisect says what it is gating. Driven through the real `bin/hs` in temp git repositories; tier-0 (no network).
//
// THE ORDERING RULE these tests hold the implementation to (any implementation that satisfies it passes):
//   1. Built-in static requirements (lint, pins, ratchets, boundaries, register rules, ...) run before any `repo:TASK`.
//   2. `repo:TASK` requirements run shortest-recorded-duration first. A duration is recorded whenever a task runs in a
//      gate (the same record `hs` keeps for timings, per clone, never committed), so the test warms the record with one
//      collect-mode gate run first. Durations within 1 s of each other are ties; ties keep declared order. A task with
//      no record yet counts as a tie with everything (declared order), so a first-ever run behaves as it does today.
//   3. The receipt (`hs gate NAME --json`, outputs.requirements) lists requirements in DECLARED order whatever order
//      they ran in, so readers and parity are unchanged.
//   4. Fail-fast stops at the first failing requirement in RUN order; the ones not yet run are "blocked by" it.
// The tasks below differ by ~3 s (a sleep) against ~0 s, so they are clearly not ties even when load stretches an instant task past the 1 s tie window (NS-655).

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HS = join(new URL("..", import.meta.url).pathname, "bin/hs");
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function hs(cwd: string, args: string[], env: Record<string, string> = {}) {
  const e: Record<string, string | undefined> = { ...process.env, HAYSTACK_RUNNER: "local:test", TZ: "UTC", NO_COLOR: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...env };
  for (const k of ["HAYSTACK_SESSION", "HAYSTACK_TELEMETRY", "NEEDLE_JOB", "HAYSTACK_PROGRESS"]) if (!(k in env)) delete e[k];
  const p = Bun.spawn([process.execPath, HS, ...args], { cwd, env: e, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, stdout, stderr, all: stdout + stderr };
}

function git(cwd: string, ...a: string[]) {
  const r = Bun.spawnSync(["git", ...a], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.toString().trim();
}

/** A repo whose support tasks count their runs in a directory outside it. `slow` sleeps ~3 s and passes; `cheap` is instant and fails when bad.txt exists. */
function repo(gates: string) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "ns525-")));
  dirs.push(top);
  const root = join(top, "repo");
  const ctl = join(top, "ctl");
  mkdirSync(root);
  mkdirSync(ctl);
  const task = (name: string, body: string) => `[support.${name}]\ncommand = ${JSON.stringify(`echo x >> ${ctl}/${name}.count; ${body}`)}\nshell = true\npermissions = ["repository:read"]\n`;
  writeFileSync(join(root, ".haystack"), `${task("slow", "sleep 3")}\n${task("cheap", "test ! -f bad.txt")}\n${task("mid", "sleep 0.1")}\n${gates}\n`);
  writeFileSync(join(root, "a.txt"), "a\n");
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "init");
  const count = (n: string) => {
    try {
      return readFileSync(join(ctl, `${n}.count`), "utf8").split("\n").filter(Boolean).length;
    } catch {
      return 0;
    }
  };
  const reset = () => ["slow", "cheap", "mid"].forEach((n) => rmSync(join(ctl, `${n}.count`), { force: true }));
  return { root, ctl, count, reset };
}

/** Learn each task's duration: one collect-mode gate that runs them all (and passes, so nothing is skipped). */
async function warm(r: ReturnType<typeof repo>, name = "warm") {
  const w = await hs(r.root, ["gate", name]);
  expect(w.code, w.all).toBe(0);
  r.reset();
}

const ranOrder = (stderr: string) => [...stderr.matchAll(/gate \S+ · (repo:\w+) …/g)].map((m) => m[1]);
const receiptOrder = (stdout: string) => {
  const rec = stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((j) => j.type === "receipt");
  return (rec.outputs.requirements as { requirement: string }[]).map((q) => q.requirement);
};

const GATES = (mode: string) => `[gate.warm]\nrequires = ["repo:slow", "repo:cheap", "repo:mid"]\n\n[gate.g]\nmode = "${mode}"\nrequires = ["repo:slow", "repo:mid", "repo:cheap"]\n`;

// Side by side: each test has its repository to itself and spends its time in the slow task's sleep, which in turn cost 57 s (NS-675).
describe("a gate runs its cheap requirements first (NS-525)", () => {
  test.concurrent("fail-fast: a slow task declared before a cheap failing one never runs (NS-525)", async () => {
    const r = repo(GATES("fail-fast"));
    await warm(r);
    // The warm gate recorded all three; their real times are put back in its record, because 60 ms of load on the instant
    // task would tie it with the 100 ms one (a fail-fast gate's tie is 40 ms) and declared order would run that first.
    const record = join(r.root, ".git", "haystack", "durations.json");
    const kept = Object.keys(JSON.parse(readFileSync(record, "utf8")) as Record<string, number>).filter((k) => /repo:(slow|mid|cheap)$/.test(k));
    expect(kept).toHaveLength(3);
    writeFileSync(record, JSON.stringify(Object.fromEntries(kept.map((k) => [k, k.endsWith("slow") ? 3000 : k.endsWith("mid") ? 100 : 5]))));
    writeFileSync(join(r.root, "bad.txt"), "x\n"); // untracked: makes `cheap` fail
    const g = await hs(r.root, ["gate", "g"]);
    expect(g.code).not.toBe(0);
    expect(r.count("cheap")).toBe(1);
    expect(r.count("slow")).toBe(0);
    expect(r.count("mid")).toBe(0);
  }, 60_000);

  test.concurrent("collect: both run, the cheap one first, as the progress lines show (NS-525)", async () => {
    const r = repo(GATES("collect"));
    await warm(r);
    writeFileSync(join(r.root, "bad.txt"), "x\n");
    const g = await hs(r.root, ["gate", "g"], { HAYSTACK_PROGRESS: "1" });
    expect(g.code).not.toBe(0);
    expect(r.count("slow")).toBe(1);
    expect(r.count("cheap")).toBe(1);
    // shortest recorded duration first: cheap (~0 s), mid (~0.1 s: a tie with cheap, so declared order mid, cheap), then slow
    expect(ranOrder(g.stderr)).toEqual(["repo:mid", "repo:cheap", "repo:slow"]);
  }, 60_000);

  test.concurrent("built-in static requirements run before any support task, even a recorded-cheap one (NS-525)", async () => {
    const r = repo(`[gate.warm]\nrequires = ["repo:slow", "repo:cheap", "repo:mid"]\n\n[gate.g]\nmode = "collect"\nrequires = ["repo:cheap", "lint", "boundaries", "repo:slow"]\n`);
    await warm(r);
    const g = await hs(r.root, ["gate", "g"], { HAYSTACK_PROGRESS: "1" });
    const order = [...g.stderr.matchAll(/gate g · (\S+) …/g)].map((m) => m[1]);
    expect(order, g.stderr).toContain("repo:cheap");
    expect(order.indexOf("lint")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("boundaries")).toBeGreaterThanOrEqual(0);
    expect(Math.max(order.indexOf("lint"), order.indexOf("boundaries"))).toBeLessThan(order.indexOf("repo:cheap"));
    expect(order.indexOf("repo:cheap")).toBeLessThan(order.indexOf("repo:slow"));
  }, 60_000);

  test.concurrent("a first-ever run, with nothing recorded, keeps the declared order (NS-525)", async () => {
    const r = repo(GATES("collect"));
    const g = await hs(r.root, ["gate", "g"], { HAYSTACK_PROGRESS: "1" });
    expect(ranOrder(g.stderr)).toEqual(["repo:slow", "repo:mid", "repo:cheap"]);
  }, 60_000);

  test.concurrent("the receipt lists requirements in the declared order, though they ran in another (NS-525)", async () => {
    const r = repo(GATES("collect"));
    await warm(r);
    const g = await hs(r.root, ["gate", "g", "--json"], { HAYSTACK_PROGRESS: "1" });
    expect(ranOrder(g.stderr)).not.toEqual(["repo:slow", "repo:mid", "repo:cheap"]); // it did reorder
    expect(receiptOrder(g.stdout)).toEqual(["repo:slow", "repo:mid", "repo:cheap"]);
  }, 60_000);

  test.concurrent("fail-fast receipt: the declared order holds, the unrun are blocked by the one that failed (NS-525)", async () => {
    const r = repo(GATES("fail-fast"));
    await warm(r);
    writeFileSync(join(r.root, "bad.txt"), "x\n");
    const g = await hs(r.root, ["gate", "g", "--json"]);
    expect(receiptOrder(g.stdout)).toEqual(["repo:slow", "repo:mid", "repo:cheap"]);
    const rec = g.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((j) => j.type === "receipt");
    const by = Object.fromEntries(rec.outputs.requirements.map((q: any) => [q.requirement, q]));
    expect(by["repo:cheap"].passed).toBe(false);
    expect(by["repo:slow"].notRun).toBe(true);
    expect(by["repo:slow"].detail.join(" ")).toContain("blocked by repo:cheap");
  }, 60_000);
});

describe("a bisect says what it is gating, and a cheap failure spares the slow suite (NS-525)", () => {
  /** Three lanes (branches) off main; `bad` adds bad.txt, which the cheap check rejects. */
  async function batch() {
    const r = repo(`[gate.warm]\nrequires = ["repo:slow", "repo:cheap"]\n\n[gate.land]\nmode = "fail-fast"\nrequires = ["repo:slow", "repo:cheap"]\n`);
    await warm(r);
    for (const [name, file] of [["ok1", "ok1.txt"], ["bad", "bad.txt"], ["ok2", "ok2.txt"]] as const) {
      git(r.root, "checkout", "-q", "-b", name, "main");
      writeFileSync(join(r.root, file), `${name}\n`);
      git(r.root, "add", "-A");
      git(r.root, "commit", "-qm", file);
    }
    git(r.root, "checkout", "-q", "main");
    return r;
  }

  test.concurrent("hs land says, as it happens, that it is bisecting and which candidates it is gating (NS-525)", async () => {
    const r = await batch();
    const l = await hs(r.root, ["land", "ok1", "bad", "ok2"], { HAYSTACK_PROGRESS: "1" });
    expect(l.stdout).toContain("culprit   bad");
    const says = l.stderr.split("\n").filter((x) => /bisect: gating \d+ of 3 lanes/.test(x));
    expect(says.length, l.stderr).toBeGreaterThanOrEqual(2);
    // each announcement names the candidates, before that trial's gate lines
    expect(says.some((x) => x.includes("ok1") && x.includes("bad"))).toBe(true);
    const at = (needle: RegExp) => l.stderr.search(needle);
    expect(at(/bisect: gating/)).toBeGreaterThan(-1);
    // announced before the trial's own gate lines, not after the fact: a gate line follows the first announcement
    expect(l.stderr.slice(at(/bisect: gating/))).toMatch(/gate land · /);
  }, 120_000);

  test.concurrent("the slow suite stand-in runs only for candidates that pass the cheap check, not once per candidate (NS-525)", async () => {
    const r = await batch();
    const l = await hs(r.root, ["land", "ok1", "bad", "ok2"]);
    expect(l.stdout).toContain("culprit   bad");
    expect(l.stdout).toMatch(/bisected: the gate ran (\d+) times/);
    const gateRuns = Number(l.stdout.match(/the gate ran (\d+) times/)![1]);
    // gate runs: whole batch (cheap fails), [ok1,bad] (fails), [ok1] (passes), [ok1,ok2] (passes) = 4. Slow may run
    // only in the two passing ones, never in the failing ones.
    expect(gateRuns).toBeGreaterThanOrEqual(3);
    // NS-601: trunk is gated alone once before the bisect and its slow suite passes: one more slow run.
    expect(r.count("slow")).toBeLessThanOrEqual(3);
    expect(r.count("slow")).toBeLessThan(gateRuns);
    expect(r.count("cheap")).toBe(gateRuns);
  }, 120_000);
});
