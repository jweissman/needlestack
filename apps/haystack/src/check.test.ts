// NS-833: hs check runs what verify judges and then the specs the feature map names, and never calls a promise kept that it did not look at.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { apartIn, broken, byCapability, checkFrame, fitting, never, standing, unloaded, type Checked, type Claim, type Did } from "./check.ts";
import { draw } from "./frame.ts";
import { endOf } from "./pins.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
const write = (p: string, t: string) => (mkdirSync(dirname(join(root, p)), { recursive: true }), writeFileSync(join(root, p), t));
const hs = (...a: string[]) => {
  const p = Bun.spawnSync([process.execPath, CLI, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", COLUMNS: "200", HAYSTACK_OFFLINE: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const LAMP = 'import { expect, test } from "bun:test";\ntest("it lights", () => { expect(1).toBe(1); });\n';
const BELL = (n: number) => `import { expect, test } from "bun:test";\ntest("it rings", () => { expect(1).toBe(${n}); });\ntest("it stops", () => { expect(1).toBe(1); });\n`;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-check-"));
  write(".haystack", '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n\n[support.check]\ncommand = "true"\npermissions = ["repository:read"]\n');
  write("r.md", "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| D-1 | a fault | defect | open | P2 | bell |\n");
  write("a.md", "# A\n\n## I. House\n\n- `lamp` Lamp\n  - pin: the lamp lights → lamp.test.ts › it lights\n- `bell` Bell\n  - pin: the bell rings → bell.test.ts › it rings\n  - pin: the bell stops → bell.test.ts › it stops\n");
  write("lamp.test.ts", LAMP);
  write("bell.test.ts", BELL(1));
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "one"]]) Bun.spawnSync(["git", ...a], { cwd: root });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("what fits: what failed last first, then the cheapest; one with no time is taken for a slow one", () => {
  const ms = new Map([["a", 900], ["b", 100], ["c", 300], ["d", 5000]]);
  expect(fitting(["a", "b", "c", "d"], ms, new Set(), 1, 1)).toEqual({ run: ["b", "c"], left: ["a", "d"] });
  expect(fitting(["a", "b", "c", "d"], ms, new Set(["a"]), 1, 1)).toEqual({ run: ["a", "b"], left: ["c", "d"] });
  expect(fitting(["a", "b", "c", "d"], ms, new Set(), 1, 2)).toEqual({ run: ["b", "c", "a"].sort((x, y) => ms.get(x)! - ms.get(y)!), left: ["d"] }); // two at once: 1.0 s holds b and a, or c
  expect(fitting(["new", "b"], ms, new Set(), 1, 1).left).toEqual([]);
  expect(fitting(["b", "c", "d", "new"], ms, new Set(), 1, 1).left).toEqual(["d", "new"]);
});

test("a promise holds when every test it names passed; one that was not looked at is neither held nor broken", () => {
  const claim = (id: string, ...proofs: [string, string][]): Claim => ({ capability: "bell", id, claim: id, proofs: proofs.map(([file, t]) => ({ file, test: t })) });
  const did: Record<string, Did> = { "a.test.ts": "passed", "b.test.ts": "failed", "c.test.ts": "left", "d.test.ts": "gone", "e.test.ts": "proved" };
  const [p] = byCapability([claim("held", ["a.test.ts", "x"], ["e.test.ts", "x"]), claim("half", ["a.test.ts", "x"], ["c.test.ts", "x"]), claim("red", ["b.test.ts", "y"]), claim("its spec failed on another test", ["b.test.ts", "x"]), claim("gone", ["d.test.ts", "x"])], (s) => did[s]!, (_, t) => (t === "x" ? "passed" : "failed"));
  expect(p).toMatchObject({ claims: 5, held: 2, unsaid: 1 });
  expect(p!.broke.map((b) => b.claim)).toEqual(["red", "gone"]);
});

test("hs check runs verify, the repository's own check task and the specs the map names; a red one says its promise, its test and why (NS-833)", () => {
  const good = hs("check");
  expect(good.out).toMatch(/^✓ CHECK/);
  expect(good.out).toMatch(/verify +✓[\s\S]*repo:check +✓[\s\S]*promises +✓ 3 of 3 proved[\s\S]*specs +2 run/);
  expect(good.code).toBe(0);

  write("bell.test.ts", BELL(2));
  const bad = hs("check");
  expect(bad.code).toBe(1);
  expect(bad.out).toMatch(/^✗ CHECK/);
  expect(bad.out).toMatch(/2 of 3 proved[\s\S]*bell +✗ 1 of 2 do not hold\n +the bell rings\n +bell\.test\.ts › it rings\n +error: .*Expected: 2 · Received: 1/);
  // One part alone: neither the gadgets nor another part's specs.
  const lamp = hs("check", "lamp");
  expect([lamp.code, /verify/.test(lamp.out), /1 of 1 proved/.test(lamp.out)]).toEqual([0, false, true]);
  expect(hs("check", "D-1").code).toBe(1); // an item is its capability's promises
  expect(JSON.parse(hs("check", "bell", "--json").out)).toMatchObject({ schema: 1, holds: false, specs: { run: 1, failed: ["bell.test.ts"] } });
}, 60_000);

test("a quarantined spec is not run and proves nothing, in hs check as in hs verify, with the reason given (NS-901)", () => {
  write("test/quarantine.json", JSON.stringify({ files: { "lamp.test.ts": "flaky on CI" } }));
  const [check, verify] = [hs("check", "lamp"), hs("verify")];
  const all = JSON.parse(hs("check", "lamp", "--json").out);
  rmSync(join(root, "test"), { recursive: true });
  expect([check.code, verify.code]).toEqual([1, 1]);
  expect(check.out).toContain("its spec is quarantined: flaky on CI");
  expect(all).toMatchObject({ holds: false, specs: { run: 0 } });
  expect(hs("check", "lamp").code).toBe(0);
}, 60_000);

test("a nested test is the same test however its name is joined, and one that is not there is said to be missing", () => {
  write("bell.test.ts", `import { describe, expect, test } from "bun:test";\ndescribe("it", () => { test("rings", () => { expect(1).toBe(1); }); });\n`);
  const r = hs("check", "bell"); // the map says "it rings", the run "it > rings"; "it stops" is no longer there
  write("bell.test.ts", BELL(1));
  expect(r.out).toMatch(/1 of 2 proved[\s\S]*no such test +✗ 1 promise names a test that its spec does not have\n +bell\/the-bell-stops: bell\.test\.ts › it stops\n +the spec ran, and has no test of this name, nor one like it/);
  expect(r.out).not.toContain("behind it"); // nothing failed, so there is no failure to say more of
  expect(r.code).toBe(1);
  const made = { "works on oak > now": "passed", "works on ash > now": "failed", "works on elm": "passed" } as const;
  expect([endOf(made, "works on ${tree} now"), endOf(made, "works on ${tree}"), endOf({ "works on elm": "passed" }, "works on ${tree}"), endOf({ "works on elm": "passed" }, "works (on) ${tree}")]).toEqual(["failed", "failed", "passed", undefined]);
  expect([endOf({ "a > b": "passed" }, "a b"), endOf({ "a > b": "passed" }, "a › b"), endOf({ "a > b": "passed", "a b > c": "failed", "a > b c": "passed" }, "a b c"), endOf({ "a > b": "passed" }, "a")]).toEqual(["passed", "passed", "failed", undefined]);
}, 60_000);

test("a spec red in a test no promise names is a failure too, and is named", () => {
  write("lamp.test.ts", `${LAMP}test("it hums", () => { expect(1).toBe(2); });\n`);
  const r = hs("check", "lamp");
  write("lamp.test.ts", LAMP);
  expect(r.code).toBe(1);
  expect(r.out).toMatch(/1 of 1 proved[\s\S]*specs +✗ 1 run[\s\S]*lamp\.test\.ts failed in a test no promise names\n +› it hums\n +.*Expected: 2 · Received: 1/); // which test, and why (NS-852)
}, 60_000);

test("two specs that fail in two groups each say why", () => {
  const more = Array.from({ length: 8 }, (_, i) => `more${i}.test.ts`);
  write("lamp.test.ts", LAMP.replace("toBe(1)", "toBe(3)"));
  write("bell.test.ts", BELL(2));
  for (const m of more) write(m, LAMP);
  const map = "# A\n\n## I. House\n\n- `bell` Bell\n  - pin: the bell rings → bell.test.ts › it rings\n  - pin: the lamp lights → lamp.test.ts › it lights\n";
  const was = readFileSync(join(root, "a.md"), "utf8");
  write("a.md", map + more.map((m, i) => `  - pin: more ${i} → ${m} › it lights\n`).join(""));
  const r = hs("check", "bell");
  write("a.md", was);
  write("lamp.test.ts", LAMP);
  write("bell.test.ts", BELL(1));
  expect(r.out).toContain("Expected: 2 · Received: 1");
  expect(r.out).toContain("Expected: 3 · Received: 1");
}, 60_000);

test("what hs check proves, or finds broken, is what hs pins and hs verify say of it (NS-876)", () => {
  write("bell.test.ts", BELL(1));
  const said = () => hs("pins").out.split("\n")[0]!;
  write("note.txt", "a file no spec reads\n");
  hs("check");
  expect(said()).toMatch(/3 ran and passed/);
  write("note.txt", "and changed since\n");
  expect(said()).toMatch(/3 ran and passed/); // what they read is as it was (NS-890)
  write("bell.test.ts", `${BELL(1)}// said otherwise\n`);
  expect(said()).toMatch(/1 ran and passed · 2 stale/);
  write("bell.test.ts", BELL(2));
  expect(hs("check", "bell").code).toBe(1);
  expect(hs("pins")).toMatchObject({ code: 1 });
  expect(hs("pins").out).toMatch(/the bell rings.*\n +its test failed: it rings/);
  // Proved again at the same files (a flake), it is not held against them: verify is asked after the specs.
  const flake = join(root, ".git", "flake");
  write("bell.test.ts", `import { existsSync } from "node:fs";\n${BELL(1).replace("expect(1).toBe(1)", `expect(existsSync(${JSON.stringify(flake)})).toBe(true)`)}`);
  expect(hs("check").code).toBe(1);
  writeFileSync(flake, "");
  const again = hs("check", "--all");
  expect(again.out).toMatch(/^✓ CHECK[\s\S]*verify +✓[\s\S]*3 of 3 proved/);
  expect(said()).toMatch(/3 ran and passed/);
  rmSync(join(root, "note.txt"));
  write("bell.test.ts", BELL(1));
}, 60_000);

test("--changed runs what the change reaches and nothing else, and says what that rests on (NS-834)", () => {
  write("src/tone.ts", "export const tone = 1;\n");
  write("bell.test.ts", 'import { expect, test } from "bun:test";\nimport { tone } from "./src/tone.ts";\ntest("it rings", () => { expect(tone).toBe(1); });\ntest("it stops", () => { expect(tone).toBeGreaterThan(0); });\n');
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
  git("add", "-A");
  git("commit", "-qm", "two");
  hs("check", "all"); // both are recorded
  write("src/tone.ts", "export const tone = 2;\n");
  const r = hs("check", "--changed", "--base", "main");
  expect(r.code).toBe(1);
  expect(r.out).toMatch(/1 file changed[\s\S]*1 of 2 proved[\s\S]*the bell rings[\s\S]*Expected: 1 · Received: 2[\s\S]*specs +1 run/);
  expect(r.out).toContain("Judged by what each of the 2 specs read when it last ran.");
  expect(r.out).not.toContain("verify");
  // One the change does not touch is still proved, though it imports the file that did change.
  expect(JSON.parse(hs("assess", "--base", "main", "--json").out).must_run).toEqual(["bell.test.ts"]);
  expect(hs("check", "lamp", "--changed").code).toBe(2);
  // A base that is not there is refused, never read as HEAD (which would pass over what was committed); --base alone says nothing.
  for (const [args, says] of [[["check", "--changed", "--base", "mian"], "cannot find a merge base with mian"], [["assess", "--base", "mian"], "cannot find a merge base with mian"], [["check", "--base", "main"], "--base goes with --changed"]] as const) {
    const no = hs(...args);
    expect([...args, no.code, no.err]).toEqual([...args, 2, expect.stringContaining(says)]);
  }
  write("src/tone.ts", "export const tone = 1;\n");
  expect(hs("check", "--changed", "--base", "main")).toMatchObject({ code: 0 });
}, 60_000);

test("--changed also runs the tests it reaches that no promise names, one the change adds among them, and is no pass where they did not fit (NS-1174)", () => {
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
  write("src/hue.ts", "export const hue = 1;\n");
  write("hue.test.ts", 'import { expect, test } from "bun:test";\nimport { hue } from "./src/hue.ts";\ntest("the hue is one", () => { expect(hue).toBe(1); });\n');
  write("far.test.ts", 'import { test } from "bun:test";\ntest("has nothing to do with it", () => {});\n');
  git("add", "-A");
  git("commit", "-qm", "a test no promise names");
  const base = git("rev-parse", "HEAD").stdout.toString().trim();
  write("src/hue.ts", "export const hue = 2;\n");
  write("new.test.ts", 'import { test } from "bun:test";\ntest("is new", () => {});\n');
  expect(JSON.parse(hs("assess", "--base", base, "--json").out).unnamed).toEqual(["hue.test.ts", "new.test.ts"]);
  const r = hs("check", "--changed", "--base", base);
  expect(r.code).toBe(1);
  expect(r.out).toMatch(/hue\.test\.ts failed in a test no promise names[\s\S]*the hue is one/);
  expect(r.out).toContain("2 of them named by no promise");
  expect(r.out).not.toContain("far.test.ts");
  const left = hs("check", "--changed", "--base", base, "--within", "0.001");
  expect(left.out).toMatch(/^\? +CHECK|CHECK +\?|\? /m);
  expect(left.out).toContain("did not fit, and no promise names them");
}, 60_000);

test("a promise whose test lists a folder is asked again when its package changes, though no import leads there and no run is on record (NS-1174)", () => {
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
  write("lang/package.json", "{}");
  write("lang/src/a.ts", "export const a = 1;\n");
  write("lang/test/exports.test.ts", 'import { expect, test } from "bun:test";\nimport { readdirSync } from "node:fs";\ntest("has one file", () => { expect(readdirSync(`${import.meta.dir}/../src`).length).toBe(1); });\n');
  const atlas = readFileSync(join(root, "a.md"), "utf8");
  write("a.md", `${atlas.trimEnd()}\n  - pin: the language is one file → lang/test/exports.test.ts › has one file\n`);
  git("add", "-A");
  git("commit", "-qm", "a package");
  write("lang/src/b.ts", "export const b = 1;\n");
  const r = hs("check", "--changed", "--base", "HEAD");
  write("a.md", atlas);
  expect(r.code).toBe(1);
  expect(r.out).toMatch(/the language is one file/);
}, 60_000);

test("a budget that leaves a promise out is no pass, and says so; a word that names nothing is refused", () => {
  write("bell.test.ts", BELL(1));
  hs("check", "bell");
  const some = hs("check", "--within", "0.001");
  expect(some.out).toMatch(/^\? CHECK/);
  expect(some.out).toMatch(/left +\? \d specs? did not fit, so \d promises were not looked at: hs check runs them all\n +\S+\.test\.ts/); // by name (NS-1168)
  expect(some.code).toBe(0);
  for (const words of [["check", "nosuch"], ["check", "--within", "soon"]]) expect(hs(...words)).toMatchObject({ code: 2, out: "" });
}, 60_000);

test("a budget is all the time there is: it does not wait for the machine's slot, and says beside whom it runs", () => {
  const was = readFileSync(join(root, ".haystack"), "utf8");
  // One spec, thought to take 40 s and so long enough to queue, and a neighbour that holds the only slot for as long as this test lives.
  write(".haystack", `${was}\n[machine]\ndir = "${join(root, ".git", "slots")}"\n\n[assess]\ntimings = "times.json"\n`);
  write("times.json", '{"slow.test.ts": 40}');
  write("slow.test.ts", LAMP);
  const map = readFileSync(join(root, "a.md"), "utf8");
  write("a.md", `${map}- \`slow\` Slow\n  - pin: slow lights → slow.test.ts › it lights\n`);
  write(".git/slots/slot-1.lock", JSON.stringify({ pid: process.pid, host: hostname(), task: "test", root: "/lane/next", started: Date.now() }));
  const { CI: _, ...env } = process.env; // in CI there are no slots
  const p = Bun.spawnSync([process.execPath, CLI, "check", "slow", "--within", "60"], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 15_000, env: { ...env, NO_COLOR: "1", COLUMNS: "200", HAYSTACK_OFFLINE: "1" } });
  write(".haystack", was);
  write("a.md", map);
  for (const f of ["slow.test.ts", "times.json", ".git/slots"]) rmSync(join(root, f), { recursive: true });
  expect([p.exitCode, p.stdout.toString()]).toEqual([0, expect.stringMatching(/^✓ CHECK[\s\S]*specs +1 run/)]);
  expect(p.stderr.toString()).toMatch(/test in \/lane\/next holds the machine's heavy slot: to keep to 60 s this runs beside it, on \d+ workers?/);
}, 60_000);

test("specs that must run whatever changed are counted by reason, and said where they are most of them (NS-880)", () => {
  const known = (n: number, why: string, ms: number, open = true) => Array.from({ length: n }, () => ({ why, last: { ms }, ...(open ? { open: true as const } : {}) }));
  const n = never([...known(3, "opens a database file", 10), ...known(1, "starts another process (sh -c)", 900), ...known(1, "starts a program that starts another process (sh -c)", 100), ...known(4, "changed: a.ts", 5000, false)]);
  expect(n).toEqual({ specs: 5, of: 9, reasons: [{ why: "starts another process (sh -c)", specs: 2, ms: 1000 }, { why: "opens a database file", specs: 3, ms: 30 }] });
  const page = (never: Checked["never"]) => JSON.stringify(checkFrame({ about: "x", gadgets: [], parts: [], seconds: 1, never, specs: { run: 9, failed: [], proved: 0, left: [], elsewhere: 0 } }, "hs check"));
  expect(page(n)).toContain("5 of 9 specs run every time, whatever changed, since hs cannot see all they use. The dearest reason, in 2: starts another process (sh -c). hs proofs lists them");
  expect(page({ ...n, of: 11 })).not.toContain("every time"); // under half
  expect(page({ ...n, specs: 3, of: 3 })).not.toContain("every time"); // a few
  expect(page(undefined)).not.toContain("every time");
});

test("a change leaves out only what is proved, and the report says how many specs ran for something that is no changed file, and why (NS-884)", () => {
  const claim = (id: string, ...files: string[]): Claim => ({ capability: "bell", id, claim: id, proofs: files.map((file) => ({ file, test: "x" })) });
  const claims = [claim("told", "told.test.ts"), claim("both", "sure.test.ts", "due.test.ts"), claim("odd", "src/__tests__/odd.ts")];
  // Nobody says anything of odd.ts, so it runs; the one beside a proved spec does too; a promise a provider vouches for does not.
  expect(standing(["told.test.ts", "sure.test.ts", "due.test.ts", "src/__tests__/odd.ts"], claims, new Set(["sure.test.ts"]), new Set(["told"]))).toEqual(["told.test.ts", "sure.test.ts"]);
  const why = "what git ls-files says changed";
  expect(apartIn(["a", "b", "c", "d"], [{ spec: "a", why: ".env changed" }, { spec: "b", why }, { spec: "c", why }, { spec: "not run", why }])).toEqual({ specs: 3, why });
  expect(apartIn(["a"], [])).toBeUndefined();
  const page = JSON.stringify(checkFrame({ about: "x", gadgets: [], parts: [], seconds: 1, specs: { run: 4, apart: { specs: 3, why }, failed: [], proved: 0, left: [], elsewhere: 0 } }, "hs check"));
  expect(page).toContain("3 of them for something other than these files: what git ls-files says changed");
});

test("a file a spec was seen to read is a change it must run for, though it also started a program that cannot be followed (NS-877)", () => {
  // The spec imports nothing: it starts a script by a path it makes, and that script reads page.txt.
  write("src/draw.ts", 'import { readFileSync } from "node:fs";\nconsole.log(readFileSync("page.txt", "utf8").trim());\n');
  write("page.txt", "one\n");
  write("bell.test.ts", `import { expect, test } from "bun:test";\nimport { join } from "node:path";\nconst draw = join(import.meta.dir, "src", ["dr", "aw.ts"].join(""));\ntest("it rings", () => { Bun.spawnSync(["true"]); expect(Bun.spawnSync([process.execPath, draw], { cwd: import.meta.dir }).stdout.toString()).toBe("one\\n"); });\ntest("it stops", () => {});\n`);
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
  git("add", "-A");
  git("commit", "-qm", "three");
  expect(hs("check", "bell").code).toBe(0);
  for (const [path, was] of [["page.txt", "one\n"], ["src/draw.ts", readFileSync(join(root, "src/draw.ts"), "utf8")]] as const) {
    write(path, path === "page.txt" ? "two\n" : "console.log(2);\n");
    expect([path, JSON.parse(hs("assess", "--base", "main", "--json").out).must_run]).toEqual([path, ["bell.test.ts"]]);
    expect([path, hs("check", "--changed", "--base", "main").code]).toEqual([path, 1]);
    write(path, was);
  }
  write("bell.test.ts", BELL(1));
}, 60_000);

test("a test that skipped itself neither keeps its promise nor breaks it, and is named (NS-878)", () => {
  write("bell.test.ts", BELL(1).replace('test("it rings"', 'test.skipIf(true)("it rings"'));
  const r = hs("check", "bell");
  expect(r.out).toMatch(/^\? CHECK/);
  expect(r.out).toMatch(/1 of 2 proved[\s\S]*skipped +\? 1 promise not proved: its test skipped itself here\n +the bell rings\n +bell\.test\.ts › it rings/);
  expect(r.out).not.toContain("do not hold");
  expect(r.code).toBe(1); // not a pass either
  write("bell.test.ts", BELL(1));
  // Beside a test that failed, it is the failure that is said.
  const [p] = byCapability([{ capability: "bell", id: "x", claim: "x", proofs: [{ file: "a.test.ts", test: "s" }, { file: "a.test.ts", test: "f" }] }], () => "failed", (_, t) => (t === "s" ? "skipped" : "failed"));
  expect(p).toMatchObject({ held: 0, unsaid: 0, broke: [{ test: "f", why: "it failed" }] });
}, 60_000);

test("a Python proof is run through pytest, a failed case fails its claim, and where pytest says nothing neither does hs check (NS-901)", () => {
  // A python3 that answers as pytest does, or, with no report to copy, as one that has no pytest: none is needed to test this.
  write("bin/python3", '#!/bin/sh\nfor a in "$@"; do case "$a" in --junitxml=*) out="${a#--junitxml=}";; esac; done\n[ -f pytest.xml ] || exit 1\ncp pytest.xml "$out"\n');
  chmodSync(join(root, "bin/python3"), 0o755);
  const map = readFileSync(join(root, "a.md"), "utf8");
  write("a.md", `${map}- \`price\` Price\n  - pin: a dozen is a tenth off → test_price.py › test_dozen\n  - pin: every fish has a price → test_price.py › test_each\n`);
  write("test_price.py", "def test_dozen(): pass\ndef test_each(): pass\n");
  const PATH = process.env.PATH;
  process.env.PATH = `${join(root, "bin")}:${PATH}`;
  const report = (eel: string) => write("pytest.xml", `<testsuites><testsuite name="pytest"><testcase classname="test_price" name="test_dozen"/><testcase classname="test_price" name="test_each[eel]">${eel}</testcase><testcase classname="test_price" name="test_each[cod]"></testcase></testsuite></testsuites>`);
  try {
    report("");
    const good = hs("check", "price");
    expect([good.code, /2 of 2 proved/.test(good.out)]).toEqual([0, true]);
    expect(JSON.parse(hs("db", "query", "select held_by from pin where capability = 'price'", "--json").out).rows).toEqual([{ held_by: "run" }, { held_by: "run" }]); // and kept, for hs pins and hs verify to read
    report("<failure>no price</failure>");
    const bad = hs("check", "price");
    expect(bad.out).toMatch(/1 of 2 proved[\s\S]*every fish has a price\n +test_price\.py › test_each/);
    expect(bad.code).toBe(1);
    expect(JSON.parse(hs("check", "price", "--within", "5", "--json").out)).toMatchObject({ holds: false, specs: { run: 0, left: ["test_price.py"] } });
    rmSync(join(root, "pytest.xml"));
    const none = hs("check", "price");
    expect(none.out).toContain("pytest left no report for test_price.py (exit 1): the tests did not run");
    expect([none.code, none.out.startsWith("? CHECK")]).toEqual([1, true]);
  } finally {
    process.env.PATH = PATH;
    write("a.md", map);
    for (const f of ["bin", "test_price.py", "pytest.xml"]) rmSync(join(root, f), { recursive: true, force: true });
  }
}, 60_000);

// NS-1031: on the largest adopter's clone this was 63 lines, each fault in two places.
test("a page about many parts is one page: each fault once, a wrong name with the right one, the rest counted", () => {
  const claims = Array.from({ length: 60 }, (_, k) => ({ capability: `part${k % 12}`, id: `X-${k}`, claim: `claim ${k}`, proofs: [{ file: `s${k % 6}.test.ts`, test: `a group a group t${k}` }] }));
  const end = (k: number) => (k < 20 ? "absent" : k < 40 ? "failed" : "skipped");
  const at = (t: string) => Number(t.split(" t")[1]);
  const parts = byCapability(claims, () => "passed", (_, t) => end(at(t)), () => "error: no", (_, t) => (at(t) ? `a group t${at(t)}` : undefined));
  const page = (ps: typeof parts) => draw(checkFrame({ about: "x", gadgets: [], parts: ps, seconds: 1, specs: { run: 6, failed: [], proved: 0, left: [], elsewhere: 0 } } as unknown as Checked, "hs check"));
  const out = page(parts);
  expect(out.split("\n").length).toBeLessThanOrEqual(37);
  expect(out).toMatch(/no such test +✗ 20 promises name a test that their spec does not have\n +X-0: s0\.test\.ts › a group a group t0\n +the spec ran, and has no test of this name, nor one like it\n +X-12: s0\.test\.ts › a group a group t12\n +it has: a group t12\n/);
  expect(out).toContain("… 17 more: --json lists them");
  expect(out.match(/error: no/g)).toHaveLength(3);
  expect(out).toMatch(/part\d+ +✗ 2 of 5 do not hold: hs check part\d+\n/);
  expect(out).toMatch(/skipped +\? 20 promises not proved: its test skipped itself here\n +s\d\.test\.ts · \d promises/);
  // One part alone says all of its own that a page has room for.
  const one = byCapability(claims.map((c) => ({ ...c, capability: "p" })).slice(20, 26), () => "failed", () => "failed", () => "error: no");
  expect(page(one).match(/error: no/g)).toHaveLength(6);
  // A spec that failed and has nothing like the name may not have loaded: that is a failure, not a wrong name.
  const [p] = byCapability(claims.slice(0, 1), () => "failed", () => "absent");
  expect(p!.broke[0]!.absent).toBeUndefined();
});

test("a spec that did not load is said not to have, with its error, and not to lack the test", () => {
  const lamp = LAMP;
  write("lamp.test.ts", 'import { test } from "bun:test";\nthrow new Error("no such lamp");\ntest("it lights", () => {});\n');
  const r = hs("check", "lamp");
  write("lamp.test.ts", lamp);
  expect(r.out).toMatch(/lamp\.test\.ts › it lights\n +the spec did not load: error: no such lamp/);
  expect(r.out).not.toContain("no test of this name");
  const said = "a.test.ts:\n(pass) x\n\n::group::b.test.ts:\n\n# Unhandled error between tests\n-----\nTypeError: undefined is not a lamp\nerror: second\n-----\n\n::group::c.test.ts:\nerror: in a test\n(fail) y\n";
  expect([...unloaded(said, ["a.test.ts", "b.test.ts", "c.test.ts"])]).toEqual([["b.test.ts", "the spec did not load: TypeError: undefined is not a lamp"]]);
});

test("whose the reds are is said before they are, and the change's own are named (NS-1032)", () => {
  const page = (reds: Checked["reds"]) => draw(checkFrame({ about: "x", gadgets: [], parts: [], seconds: 1, reds, specs: { run: 2, failed: ["a"], proved: 0, left: [], elsewhere: 0 } } as unknown as Checked, "hs check"));
  const red = (test: string, when: "before" | "since" | "unknown") => ({ spec: "a.test.ts", test, when });
  expect(page([red("x", "before")])).toContain("your change ✓ the one red was there before it: nothing its spec ran is changed");
  expect(page([red("x", "before"), red("y", "unknown"), red("z", "since")])).toMatch(/your change \? 2 of 3 reds may be its doing; the other was there before it: nothing its spec ran is changed\n +a\.test\.ts › z  \(not so before it\)\n +a\.test\.ts › y\n/);
  // Run at the base, it is said for certain (NS-1169); a wrong name is not counted among what the change may have broken.
  const ran = (test: string, when: "before" | "since") => ({ ...red(test, when), ran: true as const });
  const name = { ...red("n", "unknown"), name: true as const };
  expect(page([ran("x", "before"), ran("y", "before")])).toContain("your change ✓ all 2 reds were there before it: they fail the same without it");
  expect(page([ran("x", "before"), ran("z", "since")])).toMatch(/your change ✗ 1 of 2 reds is its doing; the other was there before it: it fails the same without it\n +a\.test\.ts › z  \(not red without it\)/);
  expect(page([ran("x", "before"), name])).toContain("your change ? 1 of 2 reds was there before it: it fails the same without it; 1 promise names no test there is, and whether that is new is not known");
  expect(page(undefined)).not.toContain("your change");
});

test("specs that failed on a busy machine and passed alone are named, and fail nothing (NS-1171)", () => {
  const c = { about: "x", gadgets: [], parts: [], seconds: 1, busy: { load: 1.7, specs: ["a.test.ts"] }, specs: { run: 2, failed: [], proved: 0, left: [], elsewhere: 0 } } as unknown as Checked;
  expect(draw(checkFrame(c, "hs check"))).toMatch(/busy +\? 1 spec failed while the machine had 1\.7 times the work it has cores for, and passed alone\n +a\.test\.ts/);
  expect(broken(c)).toBe(false);
});
