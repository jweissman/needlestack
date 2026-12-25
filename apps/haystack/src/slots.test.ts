import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { GateSlot, goesFirst, leftovers, listSlots, slotsOff, withSlot } from "./slots.ts";

const BIN = join(import.meta.dir, "../../../bin/hs");
const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const opts = (dir: string, task: string, say: string[]) => ({ dir, slots: 1, task, root: "/r", pollMs: 10, say: (l: string) => say.push(l) });

test("two runs for one slot: the second waits, says so once, and runs after the first releases", async () => {
  const dir = tmp("hs-slots-");
  const said: string[] = [];
  const order: string[] = [];
  const first = withSlot(opts(dir, "one", said), async () => {
    order.push("one in");
    await sleep(120);
    order.push("one out");
  });
  await sleep(30);
  expect(listSlots(dir, 1)[0]).toMatchObject({ held: true, alive: true, holder: { task: "one", pid: process.pid } });
  const second = withSlot(opts(dir, "two", said), async () => void order.push("two in"));
  await Promise.all([first, second]);
  expect(order).toEqual(["one in", "one out", "two in"]);
  expect(said.filter((l) => l.startsWith("waiting for a machine slot: held by one in /r (pid"))).toHaveLength(1);
  expect(said.some((l) => l.startsWith("machine slot taken"))).toBe(true);
  expect(readdirSync(dir)).toEqual([]);
});

test("a dead holder is cleared with a note, and the run goes on", async () => {
  const dir = tmp("hs-slots-");
  const dead = Bun.spawnSync(["true"]);
  writeFileSync(join(dir, "slot-1.lock"), JSON.stringify({ pid: dead.pid, host: hostname(), task: "ghost", root: "/gone", started: Date.now() - 1000 }));
  expect(listSlots(dir, 1)[0]!.alive).toBe(false);
  const said: string[] = [];
  let ran = false;
  await withSlot(opts(dir, "t", said), async () => void (ran = true));
  expect(ran).toBe(true);
  expect(said[0]).toContain("cleared a machine slot held by ghost in /gone");
  expect(said.some((l) => l.startsWith("waiting"))).toBe(false);
});

test("a landing that waits goes before a run that waited longer, which says for whom (NS-914)", async () => {
  const dir = tmp("hs-slots-");
  const said: string[] = [];
  const order: string[] = [];
  const holder = withSlot(opts(dir, "suite", []), () => sleep(150));
  await sleep(20);
  const lane = withSlot({ ...opts(dir, "lane's suite", said), repeatMs: 40 }, async () => void order.push("lane"));
  await sleep(40);
  const landing = withSlot({ ...opts(dir, "test", []), root: "/landing", first: true }, async () => {
    order.push("landing");
    await sleep(80);
  });
  await sleep(30);
  expect(goesFirst(dir)).toMatchObject({ root: "/landing", pid: process.pid });
  await Promise.all([holder, lane, landing]);
  expect(order).toEqual(["landing", "lane"]);
  expect(said.some((l) => l.startsWith(`waiting for a machine slot: the landing in /landing goes first (pid ${process.pid}, waiting for `))).toBe(true);
  expect(readdirSync(dir)).toEqual([]);
});

test("the mark of a landing that is gone holds nobody up, and one that is cancelled takes its mark away (NS-914)", async () => {
  const dir = tmp("hs-slots-");
  const dead = Bun.spawnSync(["true"]);
  writeFileSync(join(dir, `first-${dead.pid}.lock`), JSON.stringify({ pid: dead.pid, host: hostname(), task: "test", root: "/gone", started: Date.now() }));
  let ran = false;
  await withSlot(opts(dir, "t", []), async () => void (ran = true));
  expect([ran, readdirSync(dir)]).toEqual([true, []]);
  const stop = new AbortController();
  const holder = withSlot(opts(dir, "suite", []), () => sleep(80));
  await sleep(10);
  const landing = withSlot({ ...opts(dir, "test", []), first: true, signal: stop.signal }, async () => {});
  await sleep(20);
  expect(goesFirst(dir)).toBeDefined();
  stop.abort();
  await expect(landing).rejects.toThrow("cancelled");
  expect(goesFirst(dir)).toBeUndefined();
  await holder;
});

test("a landing's gate keeps one slot from its first heavy part to its end, so no other run starts between two of them", async () => {
  const dir = tmp("hs-slots-");
  const order: string[] = [];
  const gate = new GateSlot();
  expect(await gate.take(opts(dir, "test", []))).toBe(join(dir, "slot-1.lock"));
  const lane = withSlot(opts(dir, "lane's suite", []), async () => void order.push("lane"));
  await sleep(30);
  expect(listSlots(dir, 1)[0]!.holder).toMatchObject({ task: "landing" });
  expect(await gate.take(opts(dir, "parity", []))).toBe(join(dir, "slot-1.lock"));
  order.push("parity");
  await sleep(30);
  gate.release();
  await lane;
  gate.release(); // twice is once: nobody else's slot is given back
  expect([order, readdirSync(dir)]).toEqual([["parity", "lane"], []]);
});

test("a failing task still releases its slot", async () => {
  const dir = tmp("hs-slots-");
  await expect(withSlot(opts(dir, "t", []), async () => { throw new Error("boom"); })).rejects.toThrow("boom");
  expect(existsSync(join(dir, "slot-1.lock"))).toBe(false);
});

test("CI=true takes no slot", () => {
  const was = process.env.CI;
  process.env.CI = "true";
  try {
    expect(slotsOff()).toBe(true);
  } finally {
    if (was === undefined) delete process.env.CI;
    else process.env.CI = was;
  }
});

function repo(heavy: boolean): string {
  const root = tmp("hs-slots-repo-");
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  writeFileSync(join(root, "docs.md"), "x");
  writeFileSync(join(root, ".haystack"), `[machine]\nslots = 1\n\n[support.job]\ncommand = "sh -c 'exit 3'"\n${heavy ? "heavy = true\n" : ""}permissions = ["repository:read"]\n`);
  return root;
}
const hs = (root: string, env: Record<string, string>, ...args: string[]) => {
  const p = Bun.spawnSync(["bun", BIN, "--root", root, ...args], { cwd: root, env: { ...process.env, CI: "", HAYSTACK_TELEMETRY: "", ...env } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};

test("hs run of a heavy task waits behind a live holder, and a failing run releases the slot", async () => {
  const root = repo(true);
  const dir = tmp("hs-slots-dir-");
  const env = { HAYSTACK_SLOTS_DIR: dir };
  const release = Promise.withResolvers<void>();
  const holding = withSlot(opts(dir, "other", []), () => release.promise);
  await sleep(30);
  const child = Bun.spawn(["bun", BIN, "--root", root, "run", "repo:job"], { cwd: root, env: { ...process.env, CI: "", ...env }, stderr: "pipe", stdout: "pipe" });
  await sleep(1500);
  expect(child.exitCode).toBeNull(); // still waiting
  release.resolve();
  await holding;
  const err = await new Response(child.stderr).text();
  await child.exited;
  expect(err).toContain("waiting for a machine slot: held by other in /r");
  expect(err).toContain("machine slot taken");
  expect(child.exitCode).not.toBe(0); // the task exits 3
  expect(existsSync(join(dir, "slot-1.lock"))).toBe(false);
}, 15000);

test("CI=true and a task that is not heavy take no slot; hs support slots lists them", () => {
  const dir = tmp("hs-slots-dir-");
  const held = { pid: process.pid, host: hostname(), task: "test", root: "/lane/a", started: Date.now() - 130_000 };
  writeFileSync(join(dir, "slot-1.lock"), JSON.stringify(held));
  const env = { HAYSTACK_SLOTS_DIR: dir };
  const ci = hs(repo(true), { ...env, CI: "true" }, "run", "repo:job");
  expect(ci.err).not.toContain("waiting");
  const light = hs(repo(false), env, "run", "repo:job");
  expect(light.err).not.toContain("waiting");
  const list = hs(repo(true), env, "support", "slots");
  expect(list.code).toBe(0);
  expect(list.out).toContain("slot 1  held by test in /lane/a");
  expect(list.out).toMatch(/for 2m1\ds {2}alive/);
  const json = JSON.parse(hs(repo(true), env, "support", "slots", "--json").out);
  expect(json.slots[0]).toMatchObject({ slot: 1, held: true, task: "test", alive: true });
});

test("a heavy task that runs another heavy task completes with one slot (re-entrant for descendants)", () => {
  const root = tmp("hs-slots-repo-");
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  writeFileSync(join(root, ".haystack"), `[machine]\nslots = 1\n\n[support.inner]\ncommand = "echo inner-ran"\nheavy = true\npermissions = ["repository:read"]\n\n[support.outer]\ncommand = ["bun", "${BIN}", "--root", "${root}", "run", "repo:inner"]\nheavy = true\npermissions = ["repository:read"]\n`);
  const dir = tmp("hs-slots-dir-");
  const r = hs(root, { HAYSTACK_SLOTS_DIR: dir }, "run", "repo:outer");
  expect(r.code).toBe(0);
  expect(r.out + r.err).toContain("inner-ran");
  expect(r.err).not.toContain("waiting");
  expect(existsSync(join(dir, "slot-1.lock"))).toBe(false);
}, 8000);

test("two heavy parts of a landing's gate run under one slot, taken once, and it is free when the landing ends", () => {
  const root = tmp("hs-slots-repo-");
  const git = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd });
  const seen = join(tmp("hs-slots-seen-"), "holders");
  const part = (name: string) => `[support.${name}]\ncommand = "sh -c 'cat $HAYSTACK_SLOT >> ${seen}; echo >> ${seen}'"\nheavy = true\npermissions = ["repository:read"]\n\n`;
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[machine]\nslots = 1\n\n${part("suite")}${part("parity")}[gate.land]\nrequires = ["repo:suite", "repo:parity"]\n`);
  git(root, "add", ".");
  git(root, "commit", "-qm", "init");
  git(root, "switch", "-qc", "lane/a");
  writeFileSync(join(root, "a.txt"), "a");
  git(root, "add", ".");
  git(root, "commit", "-qm", "Say what a.txt is for");
  git(root, "switch", "-q", "main");
  const dir = tmp("hs-slots-dir-");
  const r = hs(root, { HAYSTACK_SLOTS_DIR: dir, HAYSTACK_SLOT: "" }, "land", "lane/a", "--dry-run");
  expect([r.code, r.out + r.err]).toEqual([0, expect.not.stringContaining("waiting")]);
  const holders = readFileSync(seen, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  expect(holders).toEqual([holders[0], holders[0]]);
  expect(holders[0].task).toBe("landing");
  expect(readdirSync(dir)).toEqual([]);
}, 20_000);

test("the wait line repeats at the given interval, not every poll", async () => {
  const dir = tmp("hs-slots-");
  const said: string[] = [];
  const hold = Promise.withResolvers<void>();
  const first = withSlot(opts(dir, "one", []), () => hold.promise);
  await sleep(20);
  const second = withSlot({ ...opts(dir, "two", said), repeatMs: 100 }, async () => {});
  await sleep(250);
  hold.resolve();
  await Promise.all([first, second]);
  const waits = said.filter((l) => l.startsWith("waiting")).length;
  expect(waits).toBeGreaterThanOrEqual(2);
  expect(waits).toBeLessThanOrEqual(4);
});

test("hs support slots names what is still running from a run that was killed outright, and nothing once it ends (NS-671)", async () => {
  const root = tmp("hs-slots-left-");
  writeFileSync(join(root, "stay.ts"), 'await Bun.write("pid", String(process.pid));\nawait Bun.sleep(20_000);\n');
  writeFileSync(join(root, ".haystack"), `[support.stay]\ncommand = ${JSON.stringify([process.execPath, "stay.ts"])}\npermissions = ["repository:read"]\n`);
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  const run = Bun.spawn([process.execPath, BIN, "--root", root, "support", "stay"], { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  while (!existsSync(join(root, "pid")) || !readFileSync(join(root, "pid"), "utf8")) await sleep(20);
  const pid = Number(readFileSync(join(root, "pid"), "utf8"));
  const mine = () => leftovers().filter((l) => l.pid === pid);
  try {
    expect(mine()).toEqual([]);
    const by = Number(Bun.spawnSync(["ps", "-o", "ppid=", "-p", String(pid)]).stdout.toString());
    process.kill(by, "SIGKILL");
    await run.exited;
    await sleep(50);
    expect(mine()).toMatchObject([{ pid, run: by, command: expect.stringContaining("stay.ts") }]);
    expect(hs(root, {}, "support", "slots").out).toMatch(new RegExp(`still running from a run that is gone.*\\n(.*\\n)* {2}pid ${pid} `));
  } finally {
    process.kill(pid, "SIGKILL");
  }
  await sleep(50);
  expect(mine()).toEqual([]);
}, 20_000);
