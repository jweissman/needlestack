// NS-370: hs assess respects the repository's test lanes (issue #10): declared lanes and recorded timings decide what runs here.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { laneAdvice } from "./assess.ts";
import { lint, readTimings } from "./lint.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
beforeEach(() => (root = realpathSync(mkdtempSync(join(tmpdir(), "hs-assess-lanes-")))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

const specs = ["test/fast.test.ts", "test/slow.test.ts", "test/push/big.test.ts", "test/new.test.ts"];
const seconds = new Map([["test/fast.test.ts", 0.4], ["test/slow.test.ts", 42], ["test/push/big.test.ts", 3]]);

test("specs split into local, deferred and untimed; a deferred spec is never in the local command", () => {
  const a = laneAdvice({ specs, config: { lanes: { "test/push/**": "ci" } }, seconds, testCommand: "bun test" });
  expect(a.local).toEqual([{ file: "test/fast.test.ts", seconds: 0.4 }]);
  expect(a.deferred.map((d) => [d.file, d.lane])).toEqual([["test/push/big.test.ts", "ci"], ["test/slow.test.ts", "ci"]]);
  expect(a.deferred[0]!.why).toContain("policy gives it to CI");
  expect(a.deferred[1]!.why).toBe("recorded 42s, over the 10s local ceiling");
  expect(a.untimed).toEqual([{ file: "test/new.test.ts" }]);
  expect(a.command).toBe("bun test ./test/fast.test.ts");
  expect(a.measure).toBe("time bun test ./<spec>");
});

test("the ceiling is the repository's, a named lane other than local is deferred, and no test command is said, not invented", () => {
  const a = laneAdvice({ specs, config: { ceiling: 60, lanes: { "test/push/**": "nightly" } }, seconds });
  expect(a.local.map((l) => l.file)).toEqual(["test/fast.test.ts", "test/slow.test.ts"]);
  expect(a.deferred[0]!.why).toContain("the nightly lane");
  expect(a.command).toBeUndefined();
  expect(a.measure).toBeUndefined();
  expect(a.measureWhy).toContain("no [support.test] command");
});

test("a timings file that is missing, malformed or the wrong shape is a problem to say, not a crash", async () => {
  expect((await readTimings(root, "test/timings.json")).problem).toContain("no such file");
  write("t.json", "{nope");
  expect((await readTimings(root, "t.json")).problem).toContain("not JSON");
  write("t.json", "[1]");
  expect((await readTimings(root, "t.json")).problem).toContain("expected a JSON map");
  write("t.json", '{"a.test.ts": 2, "./b.test.ts": "slow"}');
  const t = await readTimings(root, "t.json");
  expect(t.seconds.get("a.test.ts")).toBe(2);
  expect(t.problem).toContain("not seconds for ./b.test.ts");
});

test("hs lint validates [assess]: unknown keys, a bad ceiling, a bad lane, a missing timings file", async () => {
  write("r.md", "| id | what | state |\n|---|---|---|\n");
  const base = { register: { sources: ["r.md"] } };
  expect((await lint(root, { ...base, assess: { ceiling: 5, lanes: { "a/**": "ci" } } })).errors).toEqual([]);
  const r = await lint(root, { ...base, assess: { ceiling: 0, timings: "test/timings.json", lanes: { "a/**": "" }, wat: 1 } as never });
  expect(r.errors.map((e) => e.rule).sort()).toEqual(["assess-ceiling", "assess-key", "assess-lanes", "assess-timings"]);
  write("test/timings.json", "{}");
  expect((await lint(root, { ...base, assess: { timings: "test/timings.json" } })).errors).toEqual([]);
});

test("hs assess in a repository with lanes: proposes only fast local specs, defers the rest, names what to measure", async () => {
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root, stdout: "pipe", stderr: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t");
  git("config", "user.name", "T");
  const spec = (n: string) => `import { test } from "bun:test";\ntest("${n} holds", () => {});\n`;
  write("src/a.ts", "export const a = 1;\n");
  for (const f of ["fast", "slow", "push", "new"]) write(`test/${f}.test.ts`, `import "../src/a.ts";\n${spec(f)}`);
  write("test/timings.json", JSON.stringify({ "test/fast.test.ts": 0.5, "test/slow.test.ts": 30, "test/push.test.ts": 1 }));
  write("docs/atlas.md", ["# Atlas", "", "### A. Things", "- `a` Things", ...["fast", "slow", "push", "new"].map((f) => `  - pin: ${f} holds → test/${f}.test.ts › ${f} holds`), ""].join("\n"));
  write(".haystack", `[repository]\n[register]\nsources = ["docs/register.md"]\n[atlas]\nsource = "docs/atlas.md"\n[support.test]\ncommand = "bun test"\npermissions = ["repository:read"]\n[assess]\ntimings = "test/timings.json"\n[assess.lanes]\n"test/push*" = "ci"\n`);
  write("docs/register.md", "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  write("src/a.ts", "export const a = 2;\n");
  const p = Bun.spawn([process.execPath, CLI, "--root", root, "assess", "--json"], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_CI_BASE: "HEAD" } });
  const out = await new Response(p.stdout).text();
  await p.exited;
  const a = JSON.parse(out);
  expect(a.lanes.local).toEqual([{ file: "test/fast.test.ts", seconds: 0.5 }]);
  expect(a.lanes.deferred.map((d: { file: string }) => d.file)).toEqual(["test/push.test.ts", "test/slow.test.ts"]);
  expect(a.lanes.untimed).toEqual([{ file: "test/new.test.ts" }]);
  expect(a.lanes.command).toBe("bun test ./test/fast.test.ts");
  expect(a.lanes.command).not.toContain("slow");
  const text = Bun.spawnSync([process.execPath, CLI, "--root", root, "assess"], { cwd: root, env: { ...process.env, HAYSTACK_CI_BASE: "HEAD" } }).stdout.toString();
  expect(text).toContain("Deferred, not for here (2)");
  expect(text).toContain("measure each with: time bun test ./<spec>, then record the seconds in test/timings.json");
});
