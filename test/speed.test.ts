// NS-616: the speed case judges a native route against its hand-over: it fails a native that hands over, and one that is slower.
// Tier 0: the "native" binaries here are shell scripts, so no hsr is needed.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { median, speed } from "../scripts/speed.ts";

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

test("a native that answers at once holds", () => {
  const [c] = speed(script("fast.sh", "echo '{}'"), shape, 3);
  expect(c!.handedOver).toBe(false);
  expect(c!.ok).toBe(true);
});

test("a native that hands over fails, however fast it is", () => {
  const [c] = speed(script("handover.sh", 'exec "$HS_FALLBACK" "$@"'), shape, 3, 100);
  expect(c!.handedOver).toBe(true);
  expect(c!.ok).toBe(false);
});

test("a native slower than its hand-over by more than the factor fails", () => {
  const [c] = speed(script("slow.sh", "sleep 2; echo '{}'"), shape, 1);
  expect(c!.handedOver).toBe(false);
  expect(c!.native).toBeGreaterThan(c!.hs * 1.2);
  expect(c!.ok).toBe(false);
});
