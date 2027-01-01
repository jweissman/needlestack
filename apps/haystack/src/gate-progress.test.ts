// NS-518: a long gate says what it runs as it runs it, on stderr, when HAYSTACK_PROGRESS is set; quiet otherwise.
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gateProgress, showGateProgress } from "./gate-times.ts";

const saved = process.env.HAYSTACK_PROGRESS;
afterEach(() => {
  if (saved === undefined) delete process.env.HAYSTACK_PROGRESS;
  else process.env.HAYSTACK_PROGRESS = saved;
});

function captured(fn: () => void): string[] {
  const lines: string[] = [];
  const error = console.error;
  console.error = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    fn();
  } finally {
    console.error = error;
  }
  return lines;
}

test("with HAYSTACK_PROGRESS, each requirement gets a start line and an end line with its verdict and time (NS-518)", () => {
  process.env.HAYSTACK_PROGRESS = "1";
  const lines = captured(() => {
    const progress = gateProgress("land")!;
    progress("repo:test")({ passed: true });
    progress("repo:parity")({ passed: false });
    progress("ratchets")({ passed: false, notRun: true });
  });
  expect(lines).toHaveLength(6);
  expect(lines[0]).toMatch(/^\d\d:\d\d:\d\d gate land · repo:test …$/);
  expect(lines[1]).toMatch(/^\d\d:\d\d:\d\d gate land · ✓ repo:test \d+\.\ds$/);
  expect(lines[3]).toContain("gate land · ✗ repo:parity");
  expect(lines[5]).toContain("gate land · – ratchets");
});

test("without it, a gate prints nothing extra (NS-518)", () => {
  delete process.env.HAYSTACK_PROGRESS;
  expect(gateProgress("land")).toBeUndefined();
});

test("the landing runner turns progress on in its own process and never hands it to what the gate runs (NS-518)", () => {
  // The land gate's test suite inherited HAYSTACK_PROGRESS=1 from the runner, and every hs --json it spawned ended in a
  // progress line: 8 tests failed in the landing and passed everywhere else.
  delete process.env.HAYSTACK_PROGRESS;
  showGateProgress();
  try {
    expect(gateProgress("land")).toBeDefined();
    expect(process.env.HAYSTACK_PROGRESS).toBeUndefined();
  } finally {
    showGateProgress(false);
  }
  expect(gateProgress("land")).toBeUndefined();
});

test("a step that was not run now says whose pass it is, and gives no time (NS-789)", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-progress-")));
  try {
    writeFileSync(join(root, ".haystack"), `[support.suite]\ncommand = "true"\ncache_inputs = ["in.txt"]\n\n[gate.g]\nrequires = ["repo:suite"]\n`);
    writeFileSync(join(root, "in.txt"), "one\n");
    for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "one"]]) Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
    const last = () => Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "gate", "g"], { cwd: root, env: { ...process.env, HAYSTACK_PROGRESS: "1" }, stdin: "ignore" }).stderr.toString().split("\n").findLast((l) => l.includes("✓ repo:suite"));
    expect(last()).toMatch(/✓ repo:suite \d+\.\ds$/);
    expect(last()).toMatch(/✓ repo:suite cached \(digest \S+, at \S+\)$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  process.env.HAYSTACK_PROGRESS = "1";
  const again = { id: "repo:test", value: "", sources: [], revision: "r", at: "", execution: "reused" as const, reused: "its run earlier in this gate" };
  expect(captured(() => gateProgress("land")!("repo:test")({ passed: true, observations: [again] }))[1]).toEndWith("✓ repo:test its run earlier in this gate");
});

test("in a landing, what is quick and passes is not said, what fails is, and what takes longer says that it began and that it ended (NS-1134)", async () => {
  delete process.env.HAYSTACK_PROGRESS;
  showGateProgress();
  const lines: string[] = [];
  const error = console.error;
  console.error = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    const progress = gateProgress("land")!;
    progress("lint")({ passed: true });
    progress("pins")({ passed: false });
    const long = progress("repo:test");
    await Bun.sleep(2_100);
    long({ passed: true });
  } finally {
    console.error = error;
    showGateProgress(false);
  }
  expect(lines.map((l) => l.slice(9).replace(/ \d+\.\ds$/, ""))).toEqual(["gate land · ✗ pins", "gate land · repo:test …", "gate land · ✓ repo:test"]);
});
