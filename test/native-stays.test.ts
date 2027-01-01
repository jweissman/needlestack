// The native hs asks the process that stays (NS-1095), laid out as install.sh lays a release out: hsr as `hs` with `hs-ts` beside it. Here hs-ts is a
// script that writes down every time it is run and passes the question on to this checkout's hs, so whoever answered is seen: a command it was not run
// for was answered by the process or by the native hs. Needs a built hsr at least as new as crates/ (as test/native-truth.accept.test.ts).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { ask, socketOf, type Question } from "../apps/haystack/src/stay-ask.ts";
import { compiledHs } from "./compiled-hs.ts";

const HOME = join(import.meta.dir, "..");
const HSR = join(HOME, "target/release/hsr");
const CLI = join(HOME, "apps/haystack/src/cli.ts");
const HS = join(HOME, "bin/hs");

function newest(dir: string): number {
  return Math.max(0, ...readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? newest(join(dir, e.name)) : statSync(join(dir, e.name)).mtimeMs)));
}
const built = process.platform !== "win32" && existsSync(HSR) && statSync(HSR).mtimeMs >= newest(join(HOME, "crates"));

// In /tmp: a socket's path may be 103 bytes long, and a suite's own temporary folder is half of that already.
const top = built ? realpathSync(mkdtempSync("/tmp/hsn-")) : "";
const repo = join(top, "repo");
const calls = join(top, "calls");
const ENV = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: top, NO_COLOR: "1", HAYSTACK_TELEMETRY: "off", HAYSTACK_RUNNER: "local:scene" };
type Env = Record<string, string | undefined>;

const told = () => join(top, `hs-${userInfo().uid}`, "told");

/** A folder with the native hs and an hs-ts beside it. */
function installed(name: string, hsTs: (to: string) => void): { hs: string; ts: string; socket: string } {
  const dir = join(top, name);
  mkdirSync(dir);
  const [hs, ts] = [join(dir, "hs"), join(dir, "hs-ts")];
  copyFileSync(HSR, hs);
  hsTs(ts);
  chmodSync(hs, 0o755);
  chmodSync(ts, 0o755);
  // As the process and the TypeScript hs name it, with the same temporary folder as the hs under test.
  const was = process.env.TMPDIR;
  process.env.TMPDIR = top;
  const socket = socketOf(ts)!;
  process.env.TMPDIR = was;
  writeFileSync(told(), ""); // as for a user who has heard of it
  return { hs, ts, socket };
}
const script = (to: string) => writeFileSync(to, `#!/bin/sh\necho "$1" >> '${calls}'\n[ "$1" = stay ] && exit 0\nHAYSTACK_STAYS=0 exec '${process.execPath}' '${HS}' "$@"\n`);

const run = async (argv: string[], env: Env = ENV, cwd = repo) => {
  const p = Bun.spawn(argv, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
const alone = (words: string[], cwd = repo) => run([process.execPath, HS, ...words], { ...ENV, HAYSTACK_STAYS: "0" }, cwd);
/** What hs-ts was run for since this was last asked. A start is not waited for, so it may take a moment to be written. */
async function ran(wait = false): Promise<string[]> {
  for (let i = 0; wait && i < 100 && !(existsSync(calls) && readFileSync(calls, "utf8").includes("stay")); i++) await Bun.sleep(20);
  const said = existsSync(calls) ? readFileSync(calls, "utf8").split("\n").filter(Boolean) : [];
  rmSync(calls, { force: true });
  return said.sort();
}
const fakes: (() => Promise<void>)[] = [];
/** A process that is not hs's: what it was asked is kept, and it says what it is told to. A program of its own, as the real one is: a test that starts others is too busy to answer in time. */
async function fake(socket: string, says: string, ends = true) {
  const kept = join(top, "asked");
  rmSync(kept, { force: true });
  const code = `const { appendFileSync } = require("node:fs"); require("node:net").createServer((s) => { let t = ""; s.on("error", () => {}); s.on("data", (d) => { t += d; if (!t.endsWith("\\n")) return;
    ${says ? `s.write(${JSON.stringify(says)});` : ""} ${ends ? "s.end();" : ""} appendFileSync(${JSON.stringify(kept)}, t); }); }).listen(${JSON.stringify(socket)}, () => console.log("ready"));`;
  const p = Bun.spawn([process.execPath, "-e", code], { stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  await p.stdout.getReader().read();
  const stop = async () => (p.kill(), await p.exited, rmSync(socket, { force: true }));
  fakes.push(stop);
  return { asked: () => (existsSync(kept) ? readFileSync(kept, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Question) : []), stop };
}
const SAID = JSON.stringify({ code: 7, out: "from the process\n", err: "and on stderr\n" });

beforeAll(() => {
  if (!built) return;
  cpSync(join(HOME, "examples/orchard"), repo, { recursive: true });
  for (const a of [["init", "-q", "-b", "main"], ["add", "."], ["commit", "-qm", "one"]]) Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", ...a], { cwd: repo, env: ENV });
});
afterAll(() => void (built && rmSync(top, { recursive: true, force: true })));

// Not inside the group: bun counts a skipped group that has one of these as a test more, and the number of tests would depend on the machine.
let at: ReturnType<typeof installed>;
beforeAll(() => void (built && (at = installed("one", script))));
afterEach(async () => { for (const stop of fakes.splice(0)) await stop(); });
beforeEach(async () => {
  if (!built) return;
  await ran();
  rmSync(at.socket.replace(/sock$/, "asked"), { force: true });
});

describe.skipIf(!built)("the native hs asks the process that stays before it answers or hands over", () => {
  test("the answer is byte for byte that of hs alone, errors and exit code too, and hs-ts is not run for what the process answers", async () => {
    const server = Bun.spawn([process.execPath, CLI, "stay", at.socket], { cwd: top, env: ENV, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    try {
      for (let i = 0; i < 400 && !(await ask(at.socket, { cwd: repo, argv: ["help"], env: ENV, tty: { out: false, err: false } })); i++) await Bun.sleep(25);
      for (const words of ["", "next", "next --json", "stats", "defects list", "sprint", "show OR-5", "show OR-999", "register --json", "defects --bogus", `--root ${repo} show OR-5`]) {
        const argv = words.split(" ").filter(Boolean);
        const want = { words, ...(await alone(argv)) };
        // On a full machine it may take the question too late, and then hs does the work itself: right, but not what is asked here.
        for (let i = 0; i < 20; i++) {
          expect({ words, ...(await run([at.hs, ...argv])) }).toEqual(want);
          if (!existsSync(calls)) break;
          if (i < 19) await ran();
        }
        expect({ words, ran: await ran() }).toEqual({ words, ran: [] });
      }
      const below = join(repo, "docs");
      expect(await run([at.hs, "show", "OR-5"], ENV, below)).toEqual(await alone(["show", "OR-5"], below));
      // What the process leaves to the asker is done as before.
      await run([at.hs, "verify"]);
      expect(await ran()).toEqual(["verify"]);
    } finally {
      server.kill();
      await server.exited;
      rmSync(at.socket, { force: true });
    }
  }, 60_000);

  test("it asks what stay-ask.ts asks, on the same socket, and prints what it is told with the code it is told", async () => {
    const process_ = await fake(at.socket, SAID);
    expect(await run([at.hs, "next", "--json"])).toEqual({ code: 7, out: "from the process\n", err: "and on stderr\n" });
    const [q] = process_.asked();
    expect({ cwd: q!.cwd, argv: q!.argv, tty: q!.tty, env: q!.env }).toEqual({ cwd: repo, argv: ["next", "--json"], tty: { out: false, err: false }, env: expect.objectContaining(ENV) });
    expect(await ran()).toEqual([]);
    await process_.stop();
  }, 60_000);

  test("half an answer, one that leaves it, or is at work for another, or none in a second: hs answers itself, with what it would have said", async () => {
    const want = await alone(["next"]);
    // Any but the one that leaves it counts as no process: the second time, one is started.
    for (const [says, then] of [['{"code":0,"ou', ["next"]], ['{"self":true}', ["next"]], ['{"code":999,"out":"","err":""}', ["next", "stay"]]] as const) {
      const process_ = await fake(at.socket, says);
      expect(await run([at.hs, "next"])).toEqual(want);
      expect({ says, ran: await ran(then.length > 1) }).toEqual({ says, ran: [...then] });
      expect(process_.asked()).toHaveLength(1);
      await process_.stop();
    }
    // Nothing said is at work for another, and no second one is started for that; taken (a first byte) and then nothing is no answer.
    for (const [first, least, then] of [["", 0, ["next"]], [" ", 900, ["next", "stay"]]] as const) {
      const slow = await fake(at.socket, first, false);
      const began = Date.now();
      expect(await run([at.hs, "next"])).toEqual(want);
      expect(Date.now() - began).toBeGreaterThan(least);
      expect({ first, ran: await ran(then.length > 1) }).toEqual({ first, ran: [...then] });
      expect(slow.asked()).toHaveLength(1);
      await slow.stop();
    }
  }, 60_000);

  test("with no process, or a dead socket, hs answers itself, and the second question within ten minutes starts one", async () => {
    const want = await alone(["next"]);
    writeFileSync(at.socket, ""); // what one that was killed leaves
    expect(await run([at.hs, "next"])).toEqual(want);
    expect(await ran()).toEqual(["next"]);
    rmSync(at.socket);
    rmSync(told());
    // That one stays is said where it is started, once, and also where nothing is a terminal (NS-1165).
    const second = await run([at.hs, "next"]);
    expect({ ...second, err: "" }).toEqual({ ...want, err: "" });
    expect(second.err).toContain("a process stays from here on, to answer sooner; hs stay stop ends it");
    expect(await ran(true)).toEqual(["next", "stay"]);
    expect((await run([at.hs, "next"])).err).toBe(want.err);
    await ran(true);
    // By name it is started at once.
    rmSync(at.socket.replace(/sock$/, "asked"));
    await run([at.hs, "next"], { ...ENV, HAYSTACK_STAYS: "1" });
    expect(await ran(true)).toEqual(["next", "stay"]);
  }, 60_000);

  test("it is not asked in CI, with HAYSTACK_STAYS=0, by what writes or reads its input, or where the socket's folder is open to others", async () => {
    const process_ = await fake(at.socket, SAID);
    const want = await alone(["next"]);
    for (const off of [{ CI: "true" }, { GITHUB_ACTIONS: "true" }, { HAYSTACK_STAYS: "0" }]) expect({ off, got: await run([at.hs, "next"], { ...ENV, ...off }) }).toEqual({ off, got: want });
    for (const word of ["-", "--apply", "--pure", "--fresh"]) expect((await run([at.hs, "next", word])).out).not.toContain("from the process");
    const folder = join(top, `hs-${userInfo().uid}`);
    chmodSync(folder, 0o755);
    expect(await run([at.hs, "next"])).toEqual(want);
    chmodSync(folder, 0o700);
    expect(process_.asked()).toEqual([]);
    expect(await ran()).not.toContain("stay");
    expect((await run([at.hs, "next"], { ...ENV, CI: "true", HAYSTACK_STAYS: "1" })).out).toBe("from the process\n");
    await process_.stop();
  }, 60_000);

  test("the hs-ts of a release, compiled from cli.ts, is started by the second question and answers the next ones", async () => {
    const binary = await compiledHs(top);
    expect(binary).toBeDefined();
    const own = installed("release", (to) => copyFileSync(binary!, to));
    const native = (words: string[]) => run([own.hs, ...words]);
    const asked = () => ask(own.socket, { cwd: repo, argv: ["help"], env: ENV, tty: { out: false, err: false } }, 20_000, 20_000);
    await native(["next"]);
    expect(await asked()).toBeUndefined();
    await native(["next"]);
    try {
      for (let i = 0; i < 400 && !(await asked()); i++) await Bun.sleep(25);
      expect(await asked()).toMatchObject({ code: 0 });
      for (const words of [["next"], ["show", "OR-5"], ["defects", "list"]]) {
        const got = await ask(own.socket, { cwd: repo, argv: words, env: ENV, tty: { out: false, err: false } }, 20_000, 20_000);
        const want = await run([own.ts, ...words], { ...ENV, HAYSTACK_STAYS: "0" });
        expect({ words, got }).toEqual({ words, got: want });
        expect({ words, ...(await native(words)) }).toEqual({ words, ...want });
      }
    } finally {
      // An hs that was replaced ends its process at the next question (NS-1091). Replaced and not written to: Linux refuses that for a program that runs.
      copyFileSync(binary!, `${own.ts}.new`);
      renameSync(`${own.ts}.new`, own.ts);
      await asked();
    }
  }, 120_000);
});
