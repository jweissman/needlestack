// NS-930: `hs register` refuses a filter value nothing has, with the nearest there is; a known value no item has now is a true none.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const root = mkdtempSync(join(tmpdir(), "hs-filters-"));
writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n');
writeFileSync(
  join(root, "r.md"),
  "| id | what | state | kind | pri | capability |\n|---|---|---|---|---|---|\n| T-1 | a thing | open | defect | P2 | hall |\n| T-2 | another | closed | defect | P1 | hall |\n",
);
Bun.spawnSync(["git", "init", "-q"], { cwd: root });
afterAll(() => rmSync(root, { recursive: true, force: true }));

function register(...args: string[]) {
  const p = Bun.spawnSync([process.execPath, BIN, "register", ...args], { cwd: root, env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
  return { code: p.exitCode, all: p.stdout.toString() + p.stderr.toString() };
}

test("a value nothing has is refused by name, with the nearest there is", () => {
  for (const [args, said] of [
    [["--state", "opne"], "did you mean open?"],
    [["--pri", "P9"], "no priority P9 (P0, P1, P2, P3)"],
    [["--kind", "nonsense"], "no kind nonsense"],
    [["--kind", "defcet"], "did you mean defect?"],
    [["--capability", "nope"], "no capability nope"],
    [["--capability", "hal"], "did you mean hall?"],
  ] as const) {
    const r = register(...args);
    expect(r.code).toBe(2);
    expect(r.all).toContain(said);
  }
});

test("a known value that no item has is a true none, and another word for a state is that state", () => {
  for (const args of [["--state", "held"], ["--pri", "P0"], ["--kind", "direction"], ["--capability", "hall", "--state", "active"]]) {
    const r = register(...args);
    expect([r.code, r.all.trim()]).toEqual([0, "0 items"]);
  }
  expect(register("--state", "done").all).toContain("T-2");
});
