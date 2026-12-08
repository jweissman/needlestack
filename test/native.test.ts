// The native front door (NS-346) answers only what parity proves: its list and the parity suite's are one list.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NATIVE } from "../scripts/parity.ts";

test("the front door answers exactly the commands porcelain parity checks (NS-346)", () => {
  const rust = readFileSync(join(import.meta.dir, "../crates/hsr/src/front.rs"), "utf8");
  const list = /pub const NATIVE: &\[&\[&str\]\] = &\[(.*?)\];/s.exec(rust)?.[1];
  expect(list).toBeDefined();
  const commands = [...list!.matchAll(/&\[(.*?)\]/g)].map((m) => [...m[1]!.matchAll(/"([^"]*)"/g)].map((w) => w[1]));
  expect(commands).toEqual(NATIVE);
});
