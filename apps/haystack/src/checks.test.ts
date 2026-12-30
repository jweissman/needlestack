import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isExistence } from "./ratchet-verdict.ts";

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
    expect(hs(root, "ratchets", "todos", "--command", count).out).toContain("dry run: add ratchet todos");
    expect(hs(root, "ratchets", "todos", "--command", count, "--apply").code).toBe(0);

    // show, before any reading
    let r = hs(root, "ratchets", "todos");
    expect(r.out).toContain(`command   ${count}`);
    expect(r.out).toContain("baseline  none");
    expect(r.out).toContain("never measured");

    // re-run by name, whatever the kind
    r = hs(root, "measure", "todos");
    expect(r.code).toBe(0);
    expect(r.out).toContain("ratchet todos 1 (baseline —) unbaselined");
    expect(hs(root, "measure", "files").out).toContain("· measure files 3");

    // tighten to zero: the ratchet becomes an existence test
    expect(hs(root, "ratchets", "todos", "--update").out).toContain("todos: none → 1");
    await Bun.write(join(root, "todos.txt"), "done\n");
    expect(hs(root, "ratchets", "todos", "--update").out).toContain("todos: 1 → 0 (now an existence test)");
    r = hs(root, "ratchets", "todos");
    expect(r.out).toContain("existence test: any reading above zero fails");
    expect(r.out).toMatch(/last {6}0 at /);

    // anything reappearing fails, and verify says why
    await Bun.write(join(root, "todos.txt"), "TODO again\n");
    r = hs(root, "ratchets", "todos", "--run");
    expect(r.code).toBe(1);
    expect(r.out).toContain("regressed · existence test");
    expect(hs(root, "verify").out).toContain("todos must stay at zero, found 1");

    expect(hs(root, "pins", "nope").out).toContain("no pin nope in .haystack");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a direction that is none fails the ratchet by name, where the number that rose was called better (NS-927)", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-checks-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    await Bun.write(join(root, "base.json"), '{"value": 0}');
    const x = (compare: string) => Bun.write(join(root, ".haystack"), `[ratchet.x]\ncommand = "echo 1"\ncompare = "${compare}"\nbaseline = "base.json"\n`);
    await x("nonincresing");
    for (const a of [["verify"], ["ratchets", "x", "--run"]]) {
      const r = hs(root, ...a);
      expect([a, r.code === 0, r.out]).toEqual([a, false, expect.stringContaining('"nonincresing" is no direction: it is "nonincreasing" or "nondecreasing"')]);
    }
    await x("nonincreasing");
    expect(hs(root, "verify").out).toContain("x must stay at zero, found 1");
    await x("nondecreasing");
    expect(hs(root, "ratchets", "x", "--run")).toEqual({ code: 0, out: expect.stringContaining("ratchet x 1 (baseline 0) improved") });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("measure add defines [measure.NAME]; [metric.NAME] and metric add are accepted aliases", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-measures-"));
  try {
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    await Bun.write(join(root, ".haystack"), "[metric.old]\ncommand = \"echo 2\"\n");

    let r = hs(root, "measure", "add", "lines", "--command", "echo 5", "--unit", "lines");
    expect(r.out).toContain("dry run: add measure lines");
    r = hs(root, "measure", "add", "lines", "--command", "echo 5", "--inputs", "src/**/*.ts");
    expect(r.out).toContain("dry run: add measure lines");
    expect(r.out).not.toContain("does not take");
    expect(hs(root, "measure", "add", "lines", "--command", "echo 5", "--apply").code).toBe(0);
    expect(hs(root, "measure", "add", "files", "--command", "echo 7", "--apply").code).toBe(0);
    expect(await Bun.file(join(root, ".haystack")).text()).toContain("[measure.files]");
    expect(hs(root, "measure", "add", "old", "--command", "echo 1").out).toContain("measure old already exists");

    r = hs(root, "measure");
    expect(r.out).toMatch(/· measure\s+old\s+2/);
    expect(r.out).toMatch(/· measure\s+lines\s+5/);
    expect(r.out).toMatch(/· measure\s+files\s+7/);
    expect(hs(root, "measure", "old").out).toContain("measure old");
    expect(hs(root, "stats", "all").out).toMatch(/measure\s+lines\s+5/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
