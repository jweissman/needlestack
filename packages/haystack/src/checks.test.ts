import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isExistence } from "./execute.ts";

const BIN = join(import.meta.dir, "../../../bin/haystack");

function hs(root: string, ...args: string[]) {
  const p = Bun.spawnSync(["bun", BIN, "--root", root, ...args], { cwd: root, env: { ...process.env, HAYSTACK_TELEMETRY: "" } });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
}

test("a nonincreasing ratchet at zero is an existence test; a nondecreasing one is not", () => {
  expect(isExistence("nonincreasing", 0)).toBe(true);
  expect(isExistence("nonincreasing", 1)).toBe(false);
  expect(isExistence("nonincreasing", undefined)).toBe(false);
  expect(isExistence("nondecreasing", 0)).toBe(false);
});

test("per-name verbs define, show, re-run and tighten one ratchet", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-checks-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    await Bun.write(join(root, ".haystack"), "[metric.files]\ncommand = \"echo 3\"\n");
    await Bun.write(join(root, "todos.txt"), "TODO\n");
    const count = "grep -c TODO todos.txt || true";

    // define: a dry run, then applied
    expect(hs(root, "ratchet", "todos", "--command", count).out).toContain("dry run: add ratchet todos");
    expect(hs(root, "ratchet", "todos", "--command", count, "--apply").code).toBe(0);

    // show, before any reading
    let r = hs(root, "ratchet", "todos");
    expect(r.out).toContain(`command   ${count}`);
    expect(r.out).toContain("baseline  none");
    expect(r.out).toContain("never measured");

    // re-run by name, whatever the kind
    r = hs(root, "measure", "todos");
    expect(r.code).toBe(0);
    expect(r.out).toContain("ratchet todos 1 (baseline —) unbaselined");
    expect(hs(root, "measure", "files").out).toContain("· metric files 3");

    // tighten to zero: the ratchet becomes an existence test
    expect(hs(root, "ratchet", "todos", "--update").out).toContain("todos: none → 1");
    await Bun.write(join(root, "todos.txt"), "done\n");
    expect(hs(root, "ratchet", "todos", "--update").out).toContain("todos: 1 → 0 (now an existence test)");
    r = hs(root, "ratchet", "todos");
    expect(r.out).toContain("existence test: any reading above zero fails");
    expect(r.out).toMatch(/last {6}0 at /);

    // anything reappearing fails, and verify says why
    await Bun.write(join(root, "todos.txt"), "TODO again\n");
    r = hs(root, "ratchet", "todos", "--run");
    expect(r.code).toBe(1);
    expect(r.out).toContain("regressed · existence test");
    expect(hs(root, "verify").out).toContain("ratchet: todos must stay at zero; found 1");

    expect(hs(root, "pin", "nope").out).toContain("no pin nope in .haystack");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
