// A row of the pin table is one proof of one claim, and says how that proof stands; the claim's verdict is the least of its rows (NS-1017).
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-own-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const write = (path: string, text: string) => writeFileSync(join(root, path), text);
const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root });
const hs = (...args: string[]) => Bun.spawnSync(["bun", join(import.meta.dir, "../../../bin/hs"), "--root", root, ...args], { stdout: "pipe", stderr: "pipe" }).stdout.toString();
const rows = (sql: string) => JSON.parse(hs("db", "query", sql, "--json")).rows;
const spec = (n: number) => `import { expect, test } from "bun:test";\ntest("works", () => { expect(1).toBe(${n}); });\n`;

test("one proof failed and one passed: each row is its own, and the claim does not hold", () => {
  write(".haystack", '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n');
  write("r.md", "| id | what | kind | state | capability |\n|---|---|---|---|---|\n| A-1 | light | requirement | closed | lamp |\n");
  write("a.md", "# A\n\n## I. House\n\n- `lamp` Lamp\n  - pin: it lights → a.test.ts › works; b.test.ts › works\n  - pin: it dims → b.test.ts › works; c.test.ts › never run\n");
  write("a.test.ts", spec(2));
  write("b.test.ts", spec(1));
  write("c.test.ts", spec(1).replace('"works"', '"never run"'));
  git("init", "-q", "-b", "main"), git("add", "-A"), git("commit", "-qm", "one");
  hs("proofs", "run", "a.test.ts", "b.test.ts");
  const own = rows("select claim, spec, holds, held_by, fault from pin order by claim desc, spec");
  expect(own.map((r: Record<string, unknown>) => [r.claim, r.spec, r.holds, r.held_by])).toEqual([
    ["it lights", "a.test.ts", 0, null],
    ["it lights", "b.test.ts", 1, "run"],
    ["it dims", "b.test.ts", 1, "run"],
    ["it dims", "c.test.ts", 1, "name"],
  ]);
  expect(own.map((r: { fault: string | null }) => !!r.fault)).toEqual([true, false, false, false]);
  // The capability's page: the claim that fails is not held, and one of whose proofs only the name was seen was not run.
  const page = hs("readiness", "lamp");
  expect(page).toMatch(/✗ \S+ · it lights/);
  expect(page).toMatch(/✓ \S+ · it dims · (?!.*\bran\b)/);
}, 30_000);
