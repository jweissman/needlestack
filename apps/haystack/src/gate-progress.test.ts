// NS-518: a long gate says what it runs as it runs it, on stderr, when HAYSTACK_PROGRESS is set; quiet otherwise.
import { afterEach, expect, test } from "bun:test";
import { gateProgress, showGateProgress } from "./gate.ts";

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
