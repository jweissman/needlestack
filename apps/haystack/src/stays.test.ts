// A process that stays (NS-1076) says what a new one would say. Each test changes something and asks at once: an old answer given as new is the fault to find.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ask, askedLately, mayAsk, socketOf, stays, type Reply, stop, toTell } from "./stay-ask.ts";
import { onlyReads, serve } from "./stay-answer.ts";

const CLI = join(import.meta.dir, "cli.ts");
const ENV = { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: "1", HAYSTACK_TELEMETRY: "off", HAYSTACK_RUNNER: "local:scene" };
let dir: string, main: string, socket: string;
let server: Bun.Subprocess;
const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
const alone = (cwd: string, argv: string[], env: Record<string, string | undefined> = ENV): Reply => {
  const r = Bun.spawnSync([process.execPath, CLI, ...argv], { cwd, stdout: "pipe", stderr: "pipe", env });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const stayed = (cwd: string, argv: string[], env: Record<string, string | undefined> = ENV) => ask(socket, { cwd, argv, env, tty: { out: false, err: false } }, 20_000, 20_000); // a full machine is no reason to answer elsewhere
/** Both, the process that stays first: it is asked the moment after whatever was changed. */
async function same(cwd: string, ...argv: string[]): Promise<string> {
  const got = await stayed(cwd, argv);
  expect({ argv, got }).toEqual({ argv, got: alone(cwd, argv) });
  return (got as { out: string }).out;
}
const register = () => join(main, "docs/register.md");

beforeAll(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-stays-")));
  main = join(dir, "main");
  cpSync("examples/orchard", main, { recursive: true });
  git(main, "init", "-q", "-b", "main");
  git(main, "add", ".");
  git(main, "commit", "-qm", "one");
  socket = join(dir, "s.sock");
  server = Bun.spawn([process.execPath, CLI, "stay", socket], { cwd: dir, stdout: "ignore", stderr: "ignore", env: ENV });
  for (let i = 0; i < 200 && !(await stayed(main, ["help"])); i++) await Bun.sleep(50);
});
afterAll(() => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
});

test("it says what hs says alone: words, errors and exit code, from any folder of any working tree and by a link to it", async () => {
  for (const words of ["", "help", "next", "next --json", "defects list", "register --json", "atlas", "show OR-5", "show OR-999", "info basket", "context OR-5", "sprint", "readiness", "defects --bogus"]) await same(main, ...words.split(" ").filter(Boolean));
  expect(await same(join(main, "docs"), "show", "OR-5")).toBe(await same(main, "show", "OR-5"));
  symlinkSync(main, join(dir, "link"));
  await same(join(dir, "link"), "show", "OR-5");
  await same(dir, "next"); // not a repository
  await same(dir, "--root", main, "show", "OR-5");
}, 60_000);

test("a change is seen by the very next question: a line added, an edit of the same size with its time put back, a file taken away", async () => {
  appendFileSync(register(), "");
  const was = readFileSync(register(), "utf8");
  const old = new Date(Date.now() - 60_000);
  utimesSync(register(), old, old);
  await Bun.sleep(2_100); // old enough to be kept
  await same(main, "show", "OR-5");
  await same(main, "show", "OR-5");
  const { atime, mtime, size } = statSync(register());
  const edited = was.replace(/apple:x/, "apple:y");
  expect(edited).not.toBe(was);
  writeFileSync(register(), edited);
  utimesSync(register(), atime, mtime);
  expect(statSync(register()).size).toBe(size);
  expect(await same(main, "show", "OR-5")).toContain("apple:y");
  for (let i = 0; i < 5; i++) {
    writeFileSync(register(), was.replace(/apple:x/, `apple:${i}`)); // one after another, inside the clock's grain
    expect(((await stayed(main, ["show", "OR-5"])) as { out: string }).out).toContain(`apple:${i}`);
  }
  rmSync(register());
  await same(main, "show", "OR-5");
  writeFileSync(register(), was);
  await same(main, "show", "OR-5");
}, 60_000);

test("a change is seen also when it is old enough for what was read before it to have been kept (NS-1091)", async () => {
  const old = 2_200; // stays.ts keeps nothing made from a file younger than two seconds, so a question asked at once never meets what is kept
  await Bun.sleep(old);
  for (let i = 0; i < 2; i++) await same(main, "list", "items");
  const text = readFileSync(register(), "utf8");
  const { ino } = statSync(register());
  writeFileSync(register(), text.replace(/\| open \|/, "| held |")); // as long as it was, and the same file
  expect(statSync(register()).ino).toBe(ino);
  await Bun.sleep(old);
  expect(await same(main, "list", "items")).toContain("held");
  writeFileSync(register(), text);
}, 60_000);

test("a process whose hs has changed answers nothing more, and leaves its place to the next (NS-1091)", async () => {
  const at = join(dir, "old.sock");
  const q = { cwd: main, argv: ["help"], env: ENV, tty: { out: false, err: false } };
  let built = 1;
  const says = (out: string) => async (): Promise<Reply> => ({ code: 0, out, err: "" });
  const old = serve(at, says("old"), () => built !== 1);
  expect(await ask(at, q)).toEqual({ code: 0, out: "old", err: "" });
  built = 2;
  expect(await Promise.all([ask(at, q), ask(at, q)])).not.toContainEqual({ code: 0, out: "old", err: "" });
  expect(await old).toBe(0);
  let on = true;
  const next = serve(at, says("new"), () => !on);
  expect(await ask(at, q)).toEqual({ code: 0, out: "new", err: "" });
  on = false;
  expect(await ask(at, q)).toEqual({ self: true });
  expect(await next).toBe(0);
}, 60_000);

test("commits and branches: one that changes no file, a branch made, another checked out", async () => {
  await Bun.sleep(2_100);
  await same(main, "next");
  git(main, "commit", "-q", "--allow-empty", "-m", "nothing");
  await same(main, "stats");
  git(main, "switch", "-qc", "side");
  writeFileSync(join(main, "new.txt"), "x");
  git(main, "add", "new.txt");
  git(main, "commit", "-qm", "side");
  git(main, "switch", "-q", "main");
  expect(await same(main, "next")).toContain("side");
  git(main, "branch", "-D", "side");
  expect(await same(main, "next")).not.toContain("land side");
}, 60_000);

test("working trees are not mixed: each answers for its own files, also asked at once, and one made anew where another was", async () => {
  const other = join(dir, "other");
  git(main, "worktree", "add", "-q", "--detach", other);
  const text = readFileSync(register(), "utf8");
  writeFileSync(join(other, "docs/register.md"), text.replace("apple:x", "apple:other"));
  const both = await Promise.all(Array.from({ length: 12 }, (_, i) => stayed(i % 2 ? other : main, ["show", "OR-5"])));
  // It takes one of them and leaves those that come meanwhile to their askers.
  for (let i = 0; i < both.length; i++) if ("self" in both[i]!) both[i] = await stayed(i % 2 ? other : main, ["show", "OR-5"]);
  both.forEach((r, i) => expect((r as { out: string }).out).toContain(i % 2 ? "apple:other" : "apple:x"));
  git(main, "worktree", "remove", "--force", other);
  mkdirSync(other);
  cpSync(join(main, "docs"), join(other, "docs"), { recursive: true });
  cpSync(join(main, ".haystack"), join(other, ".haystack"));
  await same(other, "show", "OR-5"); // no repository at all now
}, 60_000);

test("the asker's environment and terminal are its own, and gone with its question", async () => {
  const forced = { ...ENV, NO_COLOR: undefined, FORCE_COLOR: "1" };
  const got = (await stayed(main, ["defects", "list"], forced)) as { out: string };
  expect(got.out).toContain("\x1b[");
  expect(got).toEqual(alone(main, ["defects", "list"], forced) as typeof got);
  expect(await same(main, "defects", "list")).not.toContain("\x1b[");
}, 60_000);

test("what writes, waits or runs one of the repository's own commands is left to the asker", async () => {
  for (const words of ["bug x", "verify", "check", "land a", "note x", "nosuchword", "atlas --open", "--update", "--update --wait 0", "--foreground verify", "--root /x --update"]) expect({ words, reads: onlyReads(words.split(" ")) }).toEqual({ words, reads: false });
  for (const words of ["", "show A-1", "--root /x next", "stats --json"]) expect({ words, reads: onlyReads(words.split(" ").filter(Boolean)) }).toEqual({ words, reads: true });
  const on = { HAYSTACK_STAYS: "1" };
  expect(mayAsk(["next"], CLI, {})).toBe(false);
  expect(mayAsk(["next"], CLI, on)).toBe(process.platform !== "win32");
  for (const w of ["-", "--apply", "--pure", "--fresh"]) expect(mayAsk(["set", w], CLI, on)).toBe(false);
  // A provider that has to run is one of the repository's commands.
  const own = join(dir, "own");
  mkdirSync(own);
  git(own, "init", "-q");
  writeFileSync(join(own, "atlas.md"), "## I. World\n- `travel` Travel\n");
  writeFileSync(join(own, "p.sh"), 'touch ran\nprintf \'{"schema":1,"revision":"%s","items":[],"pins":[]}\' "$(git rev-parse HEAD)"\n');
  writeFileSync(join(own, ".haystack"), 'atlas = "atlas.md"\n[register]\nsources = ["provider:p"]\n[provider.p]\ncommand = "sh p.sh"\ninputs = ["p.sh"]\n');
  git(own, "add", ".");
  git(own, "commit", "-qm", "one");
  expect(await stayed(own, ["list", "items"])).toEqual({ self: true });
  expect(Bun.file(join(own, "ran")).size).toBe(0);
  await same(main, "show", "OR-5"); // and it goes on
  // So is the plan command, though hs next goes on without a plan when that command fails: without one is not the answer (NS-1092).
  writeFileSync(join(own, "plan.json"), '{"recent":["K-2"]}');
  writeFileSync(join(own, "r.md"), "| ID | What | State | Pri |\n| --- | --- | --- | --- |\n| K-1 | the lamp | open | P1 |\n| K-2 | the wick | open | P3 |\n");
  writeFileSync(join(own, ".haystack"), 'atlas = "atlas.md"\n[register]\nsources = ["r.md"]\n[plan]\ncommand = "touch planned; cat plan.json"\ninputs = ["plan.json"]\n');
  expect(await stayed(own, ["next"])).toEqual({ self: true });
  expect(existsSync(join(own, "planned"))).toBe(false);
  expect((alone(own, ["next"]) as { out: string }).out).toContain("K-2");
  expect(await same(own, "next")).toContain("K-2"); // read by the one who asked, and kept
}, 60_000);

test("an installed hs has one without being asked to, from the second question on; a checkout and CI have not, and a word turns it on or off (NS-1086)", async () => {
  const [installed, checkout] = ["/u/.bun/install/global/node_modules/needlestack/bin/hs", "/u/work/needlestack/bin/hs"];
  expect([stays(installed, {}), stays(checkout, {})]).toEqual([true, false]);
  expect([stays(installed, { CI: "true" }), stays(installed, { GITHUB_ACTIONS: "true" }), stays(installed, { HAYSTACK_STAYS: "0" })]).toEqual([false, false, false]);
  expect([stays(checkout, { HAYSTACK_STAYS: "1" }), stays(installed, { HAYSTACK_STAYS: "1", CI: "true" })]).toEqual([true, true]);
  const at = join(dir, "lately.sock");
  const now = Date.now();
  expect([askedLately(at, now), askedLately(at, now + 1_000)]).toEqual([false, true]);
  expect(askedLately(at, now + 11 * 60_000)).toBe(false);
});

test("one question at a time: at work for one, it leaves another to its asker at once, and does nothing for an asker who has gone (NS-1095)", async () => {
  const at = join(dir, "busy.sock");
  const asked: string[] = [];
  let finish = () => {};
  const ends = serve(at, (q) => (asked.push(q.argv[0]!), new Promise((r) => (finish = () => r({ code: 0, out: q.argv[0]!, err: "" })))), () => asked.length > 2);
  const put = (word: string, taken?: number, patience?: number) => ask(at, { cwd: main, argv: [word], env: {}, tty: { out: false, err: false } }, taken, patience);
  while (!existsSync(at)) await Bun.sleep(5);
  const one = put("one", 20_000, 20_000);
  while (!asked.length) await Bun.sleep(5);
  expect(await put("two", 20_000)).toEqual({ self: true });
  finish();
  expect(await one).toEqual({ code: 0, out: "one", err: "" });
  // Taken, and then too slow: no answer.
  expect(await put("three", 20_000, 50)).toBeUndefined();
  finish();
  expect(asked).toEqual(["one", "three"]);
  // One that says nothing at all is at work for somebody else: that is not the same as none being there.
  const mute = Bun.listen({ unix: join(dir, "mute.sock"), socket: { data: () => {} } });
  expect(await ask(join(dir, "mute.sock"), { cwd: main, argv: ["next"], env: {}, tty: { out: false, err: false } })).toEqual({ self: true });
  mute.stop(true);
  asked.push("changed"); // and with that this one ends
  while (existsSync(at)) (await put("four", 20_000), await Bun.sleep(5));
  expect(await ends).toBe(0);
}, 60_000);

test("no process, one that was killed, or half an answer is no answer; and each hs has a socket of its own", async () => {
  expect(await ask(join(dir, "none.sock"), { cwd: main, argv: ["next"], env: ENV, tty: { out: false, err: false } })).toBeUndefined();
  const half = Bun.listen({ unix: join(dir, "half.sock"), socket: { data: (s) => void (s.write('{"code":0,"ou'), s.end()) } });
  expect(await ask(join(dir, "half.sock"), { cwd: main, argv: ["next"], env: ENV, tty: { out: false, err: false } })).toBeUndefined();
  half.stop(true);
  const [a, b] = [join(dir, "a"), join(dir, "b")];
  writeFileSync(a, "1");
  writeFileSync(b, "1");
  expect(socketOf(a)).not.toBe(socketOf(b));
  const first = socketOf(a);
  writeFileSync(a, "22"); // installed again
  expect(socketOf(a)).not.toBe(first);
}, 60_000);

test.skipIf(process.platform === "win32")("the launcher finds its own folder through links, in a folder with a space, from anywhere, and starts nothing for it but readlink (NS-1077)", () => {
  const far = join(dir, "a b");
  mkdirSync(join(far, "x"), { recursive: true });
  const real = join(import.meta.dir, "../../../bin/hs");
  symlinkSync(real, join(far, "hs"));
  symlinkSync("../hs", join(far, "x/hs2"));
  const version = (cwd: string, ...cmd: string[]) => Bun.spawnSync(cmd, { cwd, env: { ...ENV, PATH: `${far}:${ENV.PATH}` } }).stdout.toString();
  const said = version(dir, real, "--version");
  expect(said).toStartWith("hs ");
  expect([version(dir, join(far, "x/hs2"), "--version"), version(dir, "hs", "--version"), version(far, "./hs", "--version"), version(far, "sh", "hs", "--version")]).toEqual([said, said, said, said]);
  for (const f of ["hs", "haystack"]) expect(readFileSync(join(import.meta.dir, "../../../bin", f), "utf8").split("\n")[1]).not.toMatch(/dirname|pwd|env true/);
}, 60_000);

test("hs stay stop ends each process that stays of this user, after what it is answering; one of an older hs is said to end by itself, and a user is told once that one stays (NS-1165)", async () => {
  const folder = join(dir, "sockets");
  mkdirSync(folder);
  expect(await stop(folder)).toStartWith("no process stays\n");
  const at = join(folder, "a.sock");
  let finish = () => {};
  const asked: string[] = [];
  const ends = serve(at, (q) => (asked.push(q.argv[0]!), new Promise((r) => (finish = () => r({ code: 0, out: "whole", err: "" })))));
  while (!existsSync(at)) await Bun.sleep(5);
  expect([askedLately(at), askedLately(at)]).toEqual([false, true]);
  const answer = ask(at, { cwd: main, argv: ["one"], env: {}, tty: { out: false, err: false } }, 20_000, 20_000);
  while (!asked.length) await Bun.sleep(5);
  expect(await stop(folder)).toStartWith("✓ ended 1 process that stayed\n");
  finish();
  expect([await answer, await ends, existsSync(at)]).toEqual([{ code: 0, out: "whole", err: "" }, 0, false]);
  expect(askedLately(at)).toBe(false); // the next question is a first one again
  const old = Bun.listen({ unix: join(folder, "old.sock"), socket: { data: (s) => void (s.write('{"self":true}'), s.end()) } });
  expect(await stop(folder)).toStartWith("1 process did not take the word (of an older hs, or busy)");
  old.stop(true);
  expect([toTell(at), toTell(at)]).toEqual([true, false]);
}, 30_000);
