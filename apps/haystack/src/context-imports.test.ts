// NS-1132: the brief for a file names who imports it where no boundary covers it, and the tests that do come first.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "hs-imports-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const run = (...argv: string[]) => {
  const env = { ...process.env, NO_COLOR: "1", HAYSTACK_TELEMETRY: "off", HAYSTACK_STAYS: "0" };
  const r = Bun.spawnSync(argv, { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env });
  return r.stdout.toString() + r.stderr.toString();
};

test("hs context on a Python module names the test that imports it before those that only came in the same commit", () => {
  for (const d of ["shop", "tests"]) mkdirSync(join(root, d));
  const files = {
    ".haystack": '[register]\nsources = ["B.md"]\n', "B.md": "# B\n\n| id | what | state |\n|---|---|---|\n| A-1 | one | open |\n",
    "shop/pricing.py": "def price():\n    return 1\n", "shop/till.py": "from shop.pricing import price\n",
    "tests/test_accounts.py": "def test_a():\n    pass\n", "tests/test_till.py": "from shop.pricing import *\n\ndef test_t():\n    pass\n",
  };
  for (const [f, text] of Object.entries(files)) writeFileSync(join(root, f), text);
  run("git", "init", "-q", "-b", "main"), run("git", "add", "-A"), run("git", "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "all of it");
  const page = run("bun", join(import.meta.dir, "../../../bin/hs"), "context", "shop/pricing.py");
  expect(page).toMatch(/imported by +\S+/);
  expect(page).toContain("shop/till.py");
  expect(page).toMatch(/spec +tests\/test_till\.py +imports it/);
  expect(page.indexOf("tests/test_till.py  imports it")).toBeLessThan(page.indexOf("tests/test_accounts.py"));
}, 30_000);
