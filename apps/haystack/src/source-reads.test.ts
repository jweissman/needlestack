// NS-814: what a version of a file says is kept by its content, so a file is opened once, and an edit of any kind is seen.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importGraph } from "./boundaries.ts";
import { aboutTests, isTestFile, kindOf, readSources } from "./source-reads.ts";
import { SPEC, TESTED } from "./stake-reports.ts";

const N = 420;
const files = Array.from({ length: N }, (_, i) => `src/f${i}.ts`);
let root = "";
const git = (...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root, stderr: "pipe" });
  if (r.exitCode) throw new Error(r.stderr.toString());
};
const put = (path: string, text: string) => writeFileSync(join(root, path), text);
/** What is said of each file, and how many had to be opened. */
const look = async (list = files, by = "1") => {
  let opened = 0;
  const said = await readSources(root, list, "first word", by, (text) => (opened++, text.split(" ")[0]!));
  return { said, opened };
};

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-reads-")));
  mkdirSync(join(root, "src"));
  files.forEach((f, i) => put(f, `w${i} is here\n`));
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "files");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a file is opened once, and again only when it says something new", async () => {
  expect((await look()).opened).toBe(N);
  expect((await look()).opened).toBe(0);
  put(files[3]!, "edited now\n");
  expect(await look()).toMatchObject({ opened: 1 });
  expect((await look()).said.get(files[3]!)).toBe("edited");
  git("add", files[3]!); // staged: git has a name for it, so it is opened a last time
  expect([(await look()).opened, (await look()).opened]).toEqual([1, 0]);
  put(files[3]!, "after staging\n");
  expect((await look()).said.get(files[3]!)).toBe("after");
  git("checkout", "-q", "HEAD", "--", files[3]!);
  expect(await look()).toMatchObject({ opened: 0 });
  expect((await look()).said.get(files[3]!)).toBe("w3");
});

test("an edit of the same length, a file moved over another, and one git was told not to look at are all seen", async () => {
  await look();
  put(files[4]!, "x4 is here\n");
  expect((await look()).said.get(files[4]!)).toBe("x4");
  git("checkout", "-q", "HEAD", "--", files[4]!);
  renameSync(join(root, files[5]!), join(root, files[6]!));
  expect((await look(files.filter((f) => f !== files[5]))).said.get(files[6]!)).toBe("w5");
  git("checkout", "-q", "HEAD", "--", ".");
  git("update-index", "--assume-unchanged", files[7]!);
  put(files[7]!, "hidden edit\n");
  expect((await look()).said.get(files[7]!)).toBe("hidden");
  git("update-index", "--no-assume-unchanged", files[7]!);
  git("checkout", "-q", "HEAD", "--", ".");
});

test("a reader whose code changed is asked again, and few files are simply opened", async () => {
  await look();
  expect((await look(files, "2")).opened).toBe(N);
  expect((await look(files.slice(0, 5), "2")).opened).toBe(5);
});

test("a file that is gone is left out, and hs recon counts every source file, however many (NS-815)", async () => {
  rmSync(join(root, files[8]!));
  expect((await look()).said.has(files[8]!)).toBe(false);
  git("checkout", "-q", "HEAD", "--", ".");
  put("src/zz.ts", "// TODO\n".repeat(200_000));
  for (let i = 0; i < 2700; i++) put(`src/g${i}.ts`, `g${i}\n`);
  git("add", "-A");
  const { recon } = await import("./recon.ts");
  const said = await recon({ root, config: {}, runner: "test", revision: "test" });
  expect(said.largest[0]).toEqual({ path: "src/zz.ts", lines: 200_000 });
  expect(said.markers.todo).toBe(200_000);
  git("reset", "-q", "--hard");
});

test("the import graph is the same from what is kept as from the files, and follows an edit", async () => {
  put(files[0]!, 'import "./f1";\n');
  git("commit", "-qam", "an import");
  const edges = async () => (await importGraph(root, { modules: { src: "src/**" } })).map((e) => `${e.from} -> ${e.to}`);
  expect(await edges()).toEqual(["src/f0.ts -> src/f1.ts"]);
  expect(await edges()).toEqual(["src/f0.ts -> src/f1.ts"]);
  put(files[0]!, 'import "./f2";\n');
  expect(await edges()).toEqual(["src/f0.ts -> src/f2.ts"]);
});

test("what a test file is called has one answer, in the code and in SQL: what a runner finds, and what is about tests (NS-956)", async () => {
  const found = ["a.test.ts", "src/a.spec.tsx", "src/a_test.go", "spec/a_spec.rb", "a_test.py", "src/test_a.py", "test_a.py", "x.test.d/b.test.ts"];
  const about = ["test/setup.ts", "e2e/harness.ts", "spec/limits.rb", "src/__tests__/a.ts", "crates/x/tests/warm.rs", "src/speed-test.ts", "src/a.tests.ts"];
  const code = ["src/a.ts", "src/latest.ts", "src/contest.py", "src/test_a/b.py", "x.test.d/b.ts", "src/spec.ts", "src/testing.ts"];
  const db = new Database(":memory:");
  const sql = (p: string) => (db.query(`select ${SPEC("$p")} yes`).get({ $p: p }) as { yes: number }).yes === 1;
  for (const [test, its] of [["src/a.test.ts", "src/a.ts"], ["src/a_spec.rb", "src/a.rb"], ["src/test_a.py", "src/a.py"], ["src/a_test.go", "src/a.go"]])
    expect(db.query(`select ${TESTED("$p")} its`).get({ $p: test! })).toEqual({ its });
  for (const [files, runs, tests] of [[found, true, true], [about, false, true], [code, false, false]] as const)
    for (const f of files) expect([f, isTestFile(f), sql(f), aboutTests(f), kindOf(f)]).toEqual([f, runs, runs, tests, tests ? "test" : "code"]);
});

test("two readers at once each keep what they read, and a timer has its turn meanwhile (NS-943)", async () => {
  put(files[1]!, "slow now\n");
  git("commit", "-qam", "one to open");
  const seen = { a: 0, b: 0 };
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const read = (name: "a" | "b") => readSources(root, files, name, "1", (text) => (seen[name]++, Bun.sleepSync(name === "a" ? 1 : 0), text.length));
  await Promise.all([read("a"), read("b")]);
  clearInterval(timer);
  expect(ticks).toBeGreaterThan(0);
  expect(seen).toEqual({ a: N, b: N });
  await Promise.all([read("a"), read("b")]);
  expect(seen).toEqual({ a: N, b: N });
});
