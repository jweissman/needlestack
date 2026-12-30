// NS-1013: which commit of a stack turned a test red, found by running it.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type At, endedAs, onlyThese, turned } from "./culprit.ts";

/** A stack as letters, the base first: f failed, p passed, a absent, u unknown. Says the verdict and which commits were asked. */
const over = async (line: string, suspects: number[] = []) => {
  const ENDS: Record<string, At> = { f: "failed", p: "passed", a: "absent", u: "unknown" };
  const asked = new Set<number>();
  const verdict = await turned(line.length - 1, async (k) => (asked.add(k), ENDS[line[k + 1]!]!), suspects);
  return { verdict, asked: asked.size };
};

test("the commit named is red and the one before it is not, wherever it stands, in few runs", async () => {
  for (const n of [1, 2, 3, 10, 82]) for (let k = 0; k < n; k++) {
    const r = await over(`p${"p".repeat(k)}${"f".repeat(n - k)}`);
    expect([n, k, r.verdict]).toEqual([n, k, { commit: k, after: "passed" }]);
    expect(r.asked).toBeLessThanOrEqual(2 + Math.ceil(Math.log2(n)) + 1);
  }
  expect((await over("aaaff")).verdict).toEqual({ commit: 2, after: "absent" });
});

test("a commit already found is asked first, and a wrong one costs no wrong answer", async () => {
  const line = `p${"p".repeat(40)}${"f".repeat(42)}`;
  expect(await over(line, [40])).toEqual({ verdict: { commit: 40, after: "passed" }, asked: 4 });
  for (const s of [0, 39, 41, 81]) expect((await over(line, [s])).verdict).toEqual({ commit: 40, after: "passed" });
});

test("what is not the stack's, or cannot be told, is said and no commit is named", async () => {
  expect((await over("fpf")).verdict).toBe("before");
  expect((await over("ppp")).verdict).toBe("passes");
  expect((await over("upf")).verdict).toBe("unknown");
  expect((await over("ppu")).verdict).toBe("unknown");
  // Commits at which the file does not run are passed by; where only such are left, both ends are given.
  expect((await over("ppuupff")).verdict).toEqual({ commit: 4, after: "passed" });
  expect((await over("ppuuf")).verdict).toEqual({ between: [0, 3] });
});

test("a file that did not load says nothing of a test in it; one that ran without the test has it not yet", () => {
  const run = { ok: false, there: true, tests: {} };
  expect(endedAs(run, "x")).toBe("unknown");
  expect(endedAs(run, undefined)).toBe("failed");
  expect(endedAs({ ...run, there: false }, "x")).toBe("absent");
  expect(endedAs({ ...run, late: true }, undefined)).toBe("unknown");
  expect(endedAs({ ok: true, there: true, tests: { y: "passed" } }, "x")).toBe("absent");
  expect(endedAs({ ok: false, there: true, tests: { y: "failed" } }, "x")).toBe("absent");
});

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-culprit-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (files: Record<string, string>) => { for (const [p, s] of Object.entries(files)) mkdirSync(dirname(join(root, p)), { recursive: true }), writeFileSync(join(root, p), s); };
const git = (...a: string[]) => {
  const p = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
  if (p.exitCode) throw new Error(p.stderr.toString());
  return p.stdout.toString().trim();
};
const commit = (subject: string, files: Record<string, string>) => (put(files), git("add", "-A"), git("commit", "-qm", subject), git("rev-parse", "HEAD"));
const hs = async (...a: string[]) => {
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, "proofs", "blame", ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "" } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
};
const spec = (name: string, body: string) => `import { expect, test } from "bun:test";\nimport { lamp } from "../src/lamp.ts";\ntest(${JSON.stringify(name)}, () => { ${body} });\n`;
let dimmed = "", added = "";
beforeAll(() => {
  git("init", "-q", "-b", "main");
  put({ ".haystack": '[register]\nsources = ["r.md"]\n[adopt]\nsetup = "echo 1 > made.txt"\n', "r.md": "| id | what |\n|---|---|\n| A-1 | a lamp |\n", ".gitignore": "made.txt\n" });
  commit("the house", { "src/lamp.ts": 'export const lamp = "bright";\n', "test/bright.test.ts": spec("is bright", 'expect(lamp).toBe("bright")'), "test/also.test.ts": spec("shines", 'expect(lamp).toBe("bright")'), "test/old.test.ts": spec("was red", "expect(1).toBe(2)"), "test/fine.test.ts": spec("is there", "expect(lamp).toBeDefined()") });
  git("checkout", "-qb", "stack");
  for (const n of [1, 2, 3]) commit(`lane ${n}`, { [`src/n${n}.ts`]: "export {};\n" });
  dimmed = commit("lane 4 dims the lamp", { "src/lamp.ts": 'export const lamp = "dim";\n' });
  commit("lane 5", { "src/n5.ts": "export {};\n" });
  // The setup's file is there, and git does not know it: what setup makes is made again at each commit.
  added = commit("lane 6 adds a red test", { "test/new.test.ts": spec("new", 'expect(require("node:fs").existsSync("made.txt")).toBe(true); expect(1).toBe(2)') });
  commit("lane 7", { "src/n7.ts": "export {};\n" });
});

test("a stack's red tests are laid at the commits that turned them, and what was red before is not", async () => {
  put({ "src/mine.ts": "// not committed\n" });
  const all = ["bright", "also", "old", "fine", "new"].map((n) => `test/${n}.test.ts`);
  const { out, code } = await hs(...all, "--json");
  const said = JSON.parse(out);
  expect(code).toBe(1);
  expect(said).toMatchObject({ schema: 1, commits: 7, base: git("rev-parse", "main"), tip: git("rev-parse", "stack"), passing: ["test/fine.test.ts"] });
  expect(Object.fromEntries(said.failures.map((f: any) => [`${f.spec} ${f.test}`, [f.verdict, f.commit, f.new_test]]))).toEqual({
    "test/bright.test.ts is bright": ["turned", dimmed, false],
    "test/also.test.ts shines": ["turned", dimmed, false],
    "test/old.test.ts was red": ["before", undefined, undefined],
    "test/new.test.ts new": ["turned", added, true],
  });
  // Nothing is left behind, and the checkout is as it was.
  expect(git("worktree", "list").split("\n")).toHaveLength(1);
  expect([git("rev-parse", "--abbrev-ref", "HEAD"), git("status", "--porcelain")]).toEqual(["stack", "?? src/mine.ts"]);
  rmSync(join(root, "src/mine.ts"));
  // For a person: the commit that turned most is first.
  const page = (await hs(...all)).out;
  expect(page).toStartWith("BLAME  7 commits, ");
  expect(page).toContain(`✗ ${dimmed.slice(0, 9)} lane 4 dims the lamp\n    turned 2 tests red`);
  expect(page).toContain("test/new.test.ts › new  (new there, and red from its first run)");
  expect(page).toContain("1 failure red before these commits too: not theirs\n      test/old.test.ts › was red");
}, 120_000);

test("a test that comes and goes names no commit", async () => {
  // It fails on its first run, passes at the base, and does the other thing every time it is asked again.
  const seen = join(root, ".git/seen");
  git("checkout", "-qb", "waver", "main");
  commit("lane 1 wavers", { "test/waver.test.ts": spec("wavers", `const fs = require("node:fs"); const n = fs.existsSync(${JSON.stringify(seen)}); n ? fs.rmSync(${JSON.stringify(seen)}) : fs.writeFileSync(${JSON.stringify(seen)}, ""); expect(n).toBe(true)`) });
  const { out, code } = await hs("test/waver.test.ts");
  git("checkout", "-q", "stack");
  expect(code).toBe(1);
  expect(out).toContain("1 failure that came and went: two runs of one commit differed, so no commit is named");
}, 60_000);

test("one red run at the base clears no commit: a test that ran out of time there once is asked again", async () => {
  const late = join(root, ".git/late");
  git("checkout", "-qb", "busy", "main");
  const once = (then: string) => spec("busy", `const fs = require("node:fs"); if (lamp === "bright" && !fs.existsSync(${JSON.stringify(late)})) { fs.writeFileSync(${JSON.stringify(late)}, ""); throw new Error("too late"); } ${then}`);
  const from = commit("before the stack", { "test/busy.test.ts": once('expect(lamp).toBe("bright")') });
  const did = commit("lane 1 dims it", { "src/lamp.ts": 'export const lamp = "dim";\n' });
  commit("lane 2", { "src/n.ts": "export {};\n" });
  expect(JSON.parse((await hs("test/busy.test.ts", "--base", from, "--json")).out).failures).toMatchObject([{ test: "busy", verdict: "turned", commit: did }]);
  expect(existsSync(late)).toBe(true);
  git("checkout", "-q", "stack");
}, 60_000);

test("after the first look only the tests that failed are run, by their whole names; one that fails only behind another is still found", async () => {
  expect(["a (b) c.d $x", "top", "top two", "in top"].filter((n) => new RegExp(onlyThese(["a (b) > c.d $x", "top"])).test(n))).toEqual(["a (b) c.d $x", "top"]);
  const ran = join(root, ".git/ran");
  const file = (left: string) => `import { expect, test } from "bun:test";\nlet left = 0;\ntest("slow", () => { require("node:fs").appendFileSync(${JSON.stringify(ran)}, "x"); left = ${left}; });\ntest("alone", () => expect(${left}).toBe(0));\n`;
  git("checkout", "-qb", "names", "main");
  commit("lane 0", { "test/alone.test.ts": file("0"), "test/behind.test.ts": file("0").replace('"alone", () => expect(0)', '"behind", () => expect(left)') });
  const did = commit("lane 1", { "test/alone.test.ts": file("1") });
  const left = commit("lane 2", { "test/behind.test.ts": file("1").replace('"alone", () => expect(1)', '"behind", () => expect(left)') });
  commit("lane 3", { "src/n.ts": "export {};\n" });
  const alone = JSON.parse((await hs("test/alone.test.ts", "--json")).out);
  expect(alone.failures).toMatchObject([{ test: "alone", commit: did }]);
  expect([await Bun.file(ran).text(), alone.runs > 4]).toEqual(["x", true]); // the slow one ran once, at the tip
  expect(JSON.parse((await hs("test/behind.test.ts", "--json")).out).failures).toMatchObject([{ test: "behind", commit: left }]);
  git("checkout", "-q", "stack");
}, 60_000);

test("stopped by hand, it leaves no worktree in the clone", async () => {
  git("checkout", "-qb", "slow", "main");
  const started = join(root, ".git/started");
  commit("lane 1", { "test/slow.test.ts": spec("slow", `require("node:fs").writeFileSync(${JSON.stringify(started)}, ""); await Bun.sleep(20_000)`).replace("() =>", "async () =>") });
  const tmp = mkdtempSync(join(tmpdir(), "hs-culprit-tmp-"));
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, "proofs", "blame", "test/slow.test.ts"], { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "ignore", env: { ...process.env, TMPDIR: tmp } });
  for (let i = 0; i < 200 && !existsSync(started); i++) await Bun.sleep(50);
  expect(git("worktree", "list").split("\n")).toHaveLength(2);
  p.kill("SIGINT");
  expect(await p.exited).toBe(130);
  expect(git("worktree", "list").split("\n")).toHaveLength(1);
  // The test it was running has ended too: nothing has this folder's name in its command line.
  expect(Bun.spawnSync(["pgrep", "-f", tmp]).stdout.toString()).toBe("");
  expect(readdirSync(tmp).filter((n) => n.startsWith("hs-blame-"))).toEqual([]);
  rmSync(tmp, { recursive: true, force: true });
  git("checkout", "-q", "stack");
}, 60_000);

test("what cannot be asked is refused before anything runs, each with its reason", async () => {
  const no = async (...a: string[]) => { const r = await hs(...a); expect([a, r.code, r.out]).toEqual([a, 2, ""]); return r.err; };
  expect(await no("src/lamp.md")).toContain("not a spec file under the root");
  expect(await no("../x.test.ts")).toContain("not a spec file under the root");
  expect(await no("test/none.test.ts")).toContain("no such file at HEAD: test/none.test.ts");
  expect(await no("test/old.test.ts", "--tip", "nowhere")).toContain("no commit nowhere here; git fetch");
  expect(await no("test/old.test.ts", "--tip", "main")).toContain("main has no commit that main lacks: --base REF says where the stack begins");
});
