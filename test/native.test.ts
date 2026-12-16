// The native front door (NS-346) answers only what parity proves: its list and the parity suite's are one file (NS-613).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import spec from "../crates/hsr/native.json";
import { LISTS, NATIVE } from "../scripts/parity.ts";

// The name is a pin's (docs/atlas.md): one list, crates/hsr/native.json, is what the front door answers and the parity suite checks (NS-613).
test("the front door answers exactly the commands porcelain parity checks (NS-346)", () => {
  const rust = readFileSync(join(import.meta.dir, "../crates/hsr/src/front.rs"), "utf8");
  expect(rust).toContain('include_str!("../native.json")');
  expect(rust).not.toMatch(/pub const (NATIVE|LIST_FLAGS)/);
  expect(NATIVE).toEqual(spec.commands);
});

test("the front door's register filters are the ones parity proves (NS-350)", () => {
  const proven = new Set(LISTS.flatMap((c) => c.slice(1).filter((w) => w.startsWith("--") && !w.includes("="))));
  for (const flag of spec.filters) expect(proven.has(flag)).toBe(true);
});
