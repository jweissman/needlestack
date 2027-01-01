// NS-942: a check that fails says what else hs knows of it, the same way under hs verify, hs check, hs land and hs landing run.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { eachOnce } from "./commands/kit.ts";
import { behind, behindLines } from "./views/behind.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
const write = (p: string, t: string) => writeFileSync(join(root, p), t);
const git = (...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root, stdin: "ignore", stderr: "pipe" });
  if (r.exitCode) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const hs = (...a: string[]) => {
  const env = { ...process.env, NO_COLOR: "1", COLUMNS: "200", HAYSTACK_OFFLINE: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  const p = Bun.spawnSync([process.execPath, CLI, ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const BELL = (n: number) => `import { describe, expect, test } from "bun:test";\ndescribe("the bell", () => {\n  test("rings", () => { expect(1).toBe(${n}); });\n  test("no one was told of this", () => { expect(1).toBe(1); });\n  for (const n of ["one", "two"]) test(\`stops after \${n}\`, () => {});\n});\n`;
/** The lines under "behind it", without their margin. */
const block = (out: string): string[] => {
  const lines = out.split("\n");
  const at = lines.findIndex((l) => l.trim().startsWith("behind it"));
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => !/^ {4,}\S/.test(l) || /^ {2,}(specs|receipt)/.test(l));
  return at < 0 ? [] : rest.slice(0, end < 0 ? undefined : end).map((l) => l.trim());
};

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-behind-")));
  write(".haystack", '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n\n[support.test]\ncommand = "bun test"\npermissions = ["repository:read"]\n\n[gate.verify]\nrequires = ["lint", "repo:test"]\n\n[gate.land]\nrequires = ["repo:test"]\n');
  write("r.md", "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| D-1 | the bell is not heard | defect | open | P2 | bell |\n");
  write("a.md", "# A\n\n## I. House\n\n- `bell` Bell\n  - pin: the bell is heard (D-1) → bell.test.ts › the bell > rings\n  - pin: the bell stops → bell.test.ts › the bell > stops after ${n}\n");
  write("bell.test.ts", BELL(1));
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "D-1: hang the bell");
  git("checkout", "-q", "-b", "louder");
  write("bell.test.ts", BELL(2));
  git("commit", "-qam", "make it louder");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("verify, check, land and the landing queue say the same of a failed test: its claim and item, the commits that touched it, and whether it failed before (NS-942)", () => {
  const sha = git("rev-parse", "HEAD").slice(0, 9);
  const first = hs("verify", "--foreground");
  expect(first.code).toBe(1);
  const said = block(first.out);
  expect(said[0]).toBe("bell.test.ts › the bell > rings");
  expect(said[1]).toBe("proves   the bell is heard (D-1)  (bell · D-1)");
  expect(said[2]).toMatch(new RegExp(`^touched  ${sha.slice(0, 7)}\\S* \\d{4}-\\d\\d-\\d\\d make it louder$`));
  expect(said[3]).toMatch(/D-1: hang the bell$/);
  // Its own run is no earlier failure.
  expect(said[4]).toBe("before   no earlier failure of it is on record");

  // The failure carries what it is about, and the ledger keeps which test it was.
  const receipt = JSON.parse(hs("verify", "--foreground", "--json").out.trim().split("\n").at(-1)!);
  const [failed] = receipt.outputs.evidence.verdicts.flatMap((v: any) => v.failed ?? []);
  expect(failed).toMatchObject({ rule: "repo:test", spec: "bell.test.ts", test: "the bell > rings", revision: receipt.revision });
  expect(failed.run).toBeString();
  expect(failed.why).toContain("Expected: 2");
  expect(readFileSync(join(root, ".git/haystack/receipts.ndjson"), "utf8")).toContain('"failed":[{"spec":"bell.test.ts","test":"the bell > rings"}]');

  const same = said.slice(0, 4);
  // hs check has said the claim above, with the test that proves it: here it is not said again (NS-1134).
  const checked = hs("check", "bell").out;
  expect(checked.slice(0, checked.indexOf("behind it"))).toContain("the bell is heard");
  const again = block(checked);
  expect(again.slice(0, 3)).toEqual([said[0]!, said[2]!, said[3]!]);
  expect(again[3]).toMatch(/^before   failed 2 times, last on \d{4}-\d\d-\d\d here$/);
  expect(JSON.parse(hs("check", "bell", "--json").out).behind[0]).toMatchObject({ spec: "bell.test.ts", claims: [{ capability: "bell", items: ["D-1"] }], before: { where: "here" } });

  git("checkout", "-q", "main");
  const land = hs("land", "louder");
  expect(land.code).toBe(1);
  expect(block(land.out).slice(0, 2)).toEqual(same.slice(0, 2));
  expect(hs("landing", "enqueue", "louder", "--apply").code).toBe(0);
  expect(block(hs("landing", "run", "--apply").out).slice(0, 2)).toEqual(same.slice(0, 2));
}, 120_000);

test("a test no claim names is said to be that, and one a template names is found; a passing check says nothing more", () => {
  const ask = (spec: string, name: string) => JSON.parse(hs("facts", "report", "behind-failures", `tests=${JSON.stringify([{ spec, test: name }])}`, "--json").out).rows;
  expect(ask("bell.test.ts", "the bell > no one was told of this").filter((r: any) => r.part === "claim")).toEqual([]);
  expect(ask("bell.test.ts", "the bell > stops after two").filter((r: any) => r.part === "claim").map((r: any) => r.says)).toEqual(["the bell stops"]);
  // Where CI saw the same test red: each branch once, the newest first, and none from a run that began later (NS-963).
  const mirror = join(root, ".git/haystack/mirror/github");
  mkdirSync(join(mirror, "tests"), { recursive: true });
  ["one", "two", "two", "late"].forEach((branch, i) => {
    const at = `2026-12-0${i + 1}T08:00:00Z`;
    writeFileSync(join(mirror, "tests", `${i + 1}-1.json.gz`), gzipSync(JSON.stringify([{ report: "j", file: "gone.test.ts", ms: 1, timed: "suite", cases: [{ name: "a › b", status: "failed", ms: 1 }] }])));
    appendFileSync(join(mirror, "runs.ndjson"), `${JSON.stringify({ id: i + 1, attempt: 1, workflow: "CI", path: ".github/workflows/ci.yml", event: "push", branch, sha: `s${i}`, conclusion: "failure", created_at: at, started_at: at, completed_at: at, observed_at: at, reports: "kept", jobs: [] })}\n`);
  });
  const seen = JSON.parse(hs("facts", "report", "behind-failures", `tests=${JSON.stringify([{ spec: "gone.test.ts", test: "a > b" }])}`, "before=2026-12-04T00:00:00Z", "--json").out).rows;
  expect(seen).toMatchObject([{ part: "before", says: "in CI", times: 3, branches: "two one" }]);
  const good = hs("verify", "--foreground"); // on main, where the bell rings
  expect([good.code, good.out.includes("behind it")]).toEqual([0, false]);
}, 60_000);

test("a test that no promise names, seen to fail by hs check, has failed before the next time; one that a pin names is counted once (NS-1036)", () => {
  write("bell.test.ts", BELL(2).replace("expect(1).toBe(1)", "expect(1).toBe(3)"));
  const seen = () => JSON.parse(hs("check", "bell", "--json").out).behind.map((b: any) => [b.test, b.before?.times ?? 0]);
  const times = (s: [string, number][], test: string) => s.find(([t]) => t.replace(/ [>›] /g, " ") === test)![1];
  const [first, second] = [seen(), seen()];
  expect([times(first, "the bell no one was told of this"), times(second, "the bell no one was told of this")]).toEqual([0, 1]);
  expect(times(second, "the bell rings") - times(first, "the bell rings")).toBe(1);
  // Of a kind of its own: it says that the test failed then, and nothing of how a promise stands.
  const kept = readFileSync(join(root, ".git/haystack/readings.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  expect(kept.filter((r) => r.name.includes("no one was told")).map((r) => [r.kind, r.holds])).toEqual([["test", false], ["test", false]]);
  git("checkout", "-q", "bell.test.ts");
}, 60_000);

test("the first three failed tests are told whole and the rest counted; without a history nothing is said", async () => {
  const failed = ["a", "b", "c", "d", "a"].map((t) => ({ spec: "x.test.ts", test: t }));
  const on = (branches: string[]) => behindLines([{ spec: "x", test: "t", claims: [], commits: [], before: { times: 5, last: "2026-12-03T08:00:00Z", where: "in CI", branches } }]).at(-1);
  expect(on(["b", "c"])).toBe("  before   failed 5 times, last on 2026-12-03 in CI; on b, c");
  expect(on(["b", "c", "d", "e", "f"])).toBe("  before   failed 5 times, last on 2026-12-03 in CI; on b, c, d and 2 more branches");
  const none = async () => ({ known: { asked: true, rows: [], coverage: [] } });
  const lines = behindLines((await behind(none as never, failed, "2026-12-28", () => []))!);
  expect(lines.filter((l) => l.startsWith("x.test.ts"))).toHaveLength(3);
  expect(lines).toContain("  proves   nothing the feature map claims");
  expect(lines.at(-1)).toBe("and 1 more failed test");
  expect(await behind((async () => undefined) as never, failed, "2026-12-28", () => [])).toBeUndefined();
});

test("a test that two rules name in two ways has failed once (NS-998)", () => {
  const said = (test: string, spec = "x.test.ts") => ({ spec, test });
  const all = [said("the bell, hung > rings"), said("the bell, hung rings"), said("the bell, hung › rings"), said("the bell, hung rings", "y.test.ts")];
  expect(eachOnce(all)).toEqual([all[0]!, all[3]!]);
  // By the pin's name where that is the end of the run's: it has the claim (NS-1115).
  expect(eachOnce([said("till > two apples"), said("two apples"), said("till > a pear")])).toEqual([said("two apples"), said("till > a pear")]);
});

test("a failed test of another runner is told of too, by the file its runner says and the name the map gives it (NS-960)", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-behind-py-")));
  try {
    const put = (p: string, t: string) => (mkdirSync(join(dir, p, ".."), { recursive: true }), writeFileSync(join(dir, p), t));
    put(".haystack", '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n\n[support.test]\ncommand = "sh run.sh"\npermissions = ["repository:read"]\n\n[gate.done]\nrequires = ["repo:test"]\n');
    put("r.md", "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| D-1 | nothing costs something | defect | open | P2 | order |\n");
    put("a.md", "# A\n\n## I. Shop\n\n- `order` Order\n  - pin: nothing costs nothing (D-1) → tests/test_order.py › OrderTest.test_zero\n");
    put("tests/test_order.py", "import unittest\n\nclass OrderTest(unittest.TestCase):\n    def test_zero(self):\n        pass\n");
    put("run.sh", "echo 'FAIL: test_zero (tests.test_order.OrderTest.test_zero)'; echo 'AssertionError: 0 != 1'; exit 1\n");
    for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "D-1: a shop"]]) Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: dir });
    const p = Bun.spawnSync([process.execPath, CLI, "gate", "done"], { cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", COLUMNS: "200", HAYSTACK_OFFLINE: "1" } });
    const said = block(p.stdout.toString());
    expect([p.exitCode, said[0], said[1]]).toEqual([1, "tests/test_order.py › OrderTest > test_zero", "proves   nothing costs nothing (D-1)  (order · D-1)"]);
    expect(said[2]).toContain("D-1: a shop");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
