// A page that says to run specs says what that takes, and what to run when there is a minute (NS-1027).
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { costOf, costSays, isLong } from "./check.ts";

const ms = (o: Record<string, number>) => new Map(Object.entries(o));

test("the time is shared among the workers, is never less than the slowest spec's, and those with none are counted", () => {
  expect(costOf(["a", "b", "c", "d"], ms({ a: 60_000, b: 60_000, c: 120_000 }), 2)).toEqual({ specs: 4, untimed: 1, seconds: 120, workers: 2 });
  expect(costOf(["a", "b"], ms({ a: 200_000, b: 1_000 }), 4).seconds).toBe(200);
  expect(costOf([], ms({}), 4)).toEqual({ specs: 0, untimed: 0, seconds: 0, workers: 4 });
});

test("what fits a minute is not remarked on; what does not is said in minutes, and what has no times as not known", () => {
  const cost = { specs: 30, untimed: 0, seconds: 60, workers: 4 };
  expect([isLong(cost), costSays(cost)]).toEqual([false, undefined]);
  expect(costSays({ ...cost, seconds: 1270, untimed: 3 })!.takes).toBe("about 21 minutes on 4 workers, by the times kept; 3 of the 30 have none");
  expect(costSays({ ...cost, seconds: 61, workers: 1 })!.takes).toBe("about 1 minute on 1 worker, by the times kept");
  expect(costSays({ ...cost, seconds: 5, untimed: 25 })!.takes).toBe("nobody knows how long: 25 of the 30 have no time kept");
  expect(costSays({ ...cost, untimed: 2, seconds: 5 })).toBeUndefined();
});

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-cost-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
const hs = (...args: string[]) => Bun.spawnSync(["bun", join(import.meta.dir, "../../../bin/hs"), "--root", root, ...args], { stdout: "pipe", stderr: "pipe" }).stdout.toString();
const times = (n: number) => put("times.json", JSON.stringify({ "a.test.ts": n, "b.test.ts": n }));

test("hs repo at-stake and hs assess say it where it is long, once, and nothing of it where it is short", () => {
  put(".haystack", '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n\n[assess]\ntimings = "times.json"\n');
  put("r.md", "| id | what | kind | state | capability |\n|---|---|---|---|---|\n| A-1 | light | requirement | closed | lamp |\n");
  put("a.md", "# A\n\n## I. House\n\n- `lamp` Lamp\n  - pin: it lights → a.test.ts › works\n  - pin: it dims → b.test.ts › works\n");
  put("lamp.ts", "export const on = 1;\n");
  for (const f of ["a", "b"]) put(`${f}.test.ts`, 'import { expect, test } from "bun:test";\nimport { on } from "./lamp.ts";\ntest("works", () => expect(on).toBeGreaterThan(0));\n');
  times(600);
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
  git("init", "-q", "-b", "main"), git("add", "-A"), git("commit", "-qm", "one");
  put("lamp.ts", "export const on = 2;\n");
  for (const page of [hs("repo", "at-stake"), hs("assess")]) {
    expect(page).toMatch(/about \d+ minutes on \d+ workers?, by the times kept/);
    expect(page.match(/hs check --changed/g)).toHaveLength(1);
    expect(page).toContain("hs check --changed --within 60");
  }
  expect(JSON.parse(hs("repo", "at-stake", "--json")).cost).toMatchObject({ specs: 2, untimed: 0 });
  expect(JSON.parse(hs("assess", "--json")).cost).toMatchObject({ specs: 2, untimed: 0 });
  // No spec has a record: that none reads the file is so of every file, and is not said of this one (NS-1028).
  expect(hs("repo", "at-stake")).toContain("2 of them reached by import");
  expect(hs("repo", "at-stake")).not.toContain("unread");
  times(1);
  for (const page of [hs("repo", "at-stake"), hs("assess")]) expect(page).not.toMatch(/by the times kept|--within 60/);
  // With one on record, a file that none reads is news again.
  hs("proofs", "run", "a.test.ts");
  put("other.ts", "export const o = 1;\n");
  expect(hs("repo", "at-stake")).toMatch(/unread +no recorded spec reads .*\n +other\.ts/);
}, 30_000);
