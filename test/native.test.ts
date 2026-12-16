// The native front door (NS-346) answers only what parity proves: its list and the parity suite's are one list.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LISTS, NATIVE } from "../scripts/parity.ts";

test("the front door answers exactly the commands porcelain parity checks (NS-346)", () => {
  const rust = readFileSync(join(import.meta.dir, "../crates/hsr/src/front.rs"), "utf8");
  const list = /pub const NATIVE: &\[&\[&str\]\] = &\[(.*?)\];/s.exec(rust)?.[1];
  expect(list).toBeDefined();
  const commands = [...list!.matchAll(/&\[(.*?)\]/g)].map((m) => [...m[1]!.matchAll(/"([^"]*)"/g)].map((w) => w[1]));
  expect(commands).toEqual(NATIVE);
});

test("the front door's register filters are the ones parity proves (NS-350)", () => {
  const rust = readFileSync(join(import.meta.dir, "../crates/hsr/src/front.rs"), "utf8");
  const list = /pub const LIST_FLAGS: &\[&str\] = &\[(.*?)\];/s.exec(rust)?.[1];
  const flags = [...list!.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  const proven = new Set(LISTS.flatMap((c) => c.slice(1).filter((w) => w.startsWith("--") && !w.includes("="))));
  for (const flag of flags) expect(proven.has(flag!)).toBe(true);
});
