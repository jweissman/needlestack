// NS-616: the speed case judges a native route against its hand-over: it fails a native that hands over, and one that is slower.
// Tier 0: the "native" binaries here are shell scripts, so no hsr is needed.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { median, speed, verdict } from "../scripts/speed.ts";

const dir = mkdtempSync(join(tmpdir(), "speed-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const root = join(dir, "repo");
Bun.spawnSync(["git", "init", "-q", root]);
writeFileSync(join(root, ".haystack"), '[register]\nsources = ["register.md"]\n');
writeFileSync(join(root, "register.md"), "| id | what | state |\n| --- | --- | --- |\n| A-1 | one | open |\n");
const script = (name: string, body: string) => {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
};
const shape = [{ name: "tiny", root, commands: [["register", "--json"]] }];

test("the median is the middle of the sorted runs", () => {
  expect(median([9, 1, 5, 7, 3, 8, 2])).toBe(5);
});

test("a native holds up to the factor and fails beyond it, by the medians", () => {
  const of = (native: number[]) => verdict({ hs: [100, 90, 900], native, handedOver: false }).ok;
  expect(of([5, 5, 5])).toBe(true);
  expect(of([120, 120, 120])).toBe(true);
  expect(of([121, 121, 1])).toBe(false);
  expect(of([5, 5, 5000])).toBe(true); // one stalled run does not decide
  expect(verdict({ hs: [100], native: [5], handedOver: true }).ok).toBe(false);
});

// The suite runs these beside eleven other files, so no test here says which of two real programs is the faster: a factor nothing can miss, or nothing can meet.
test("a native that answers is timed, and did not hand over", () => {
  const native = script("fast.sh", "echo '{}'");
  const [c] = speed(native, shape, 1, 1e6);
  expect(c).toMatchObject({ handedOver: false, ok: true });
  expect(c!.native).toBeGreaterThan(0);
  expect(speed(native, shape, 1, 0)[0]!.ok).toBe(false);
});

test("a native that hands over fails, however fast it is", () => {
  const [c] = speed(script("handover.sh", 'exec "$HS_FALLBACK" "$@"'), shape, 1, 1e6);
  expect(c).toMatchObject({ handedOver: true, ok: false });
});
