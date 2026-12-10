// NS-483: colour by default, at the edge (docs/design/2026-12-11-output.md §1).
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { colourOn, paint, ROLES, styleLine, styleOutput, styleText } from "./style.ts";

const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");
const CLI = join(import.meta.dir, "cli.ts");

describe("colourOn", () => {
  test("a terminal is coloured, a pipe is not", () => {
    expect(colourOn({ isTTY: true }, {})).toBe(true);
    expect(colourOn({ isTTY: false }, {})).toBe(false);
  });
  test("NO_COLOR turns it off, even at a terminal and over FORCE_COLOR", () => {
    expect(colourOn({ isTTY: true }, { NO_COLOR: "1" })).toBe(false);
    expect(colourOn({ isTTY: true }, { NO_COLOR: "1", FORCE_COLOR: "1" })).toBe(false);
  });
  test("FORCE_COLOR turns it on in a pipe, unless it is 0", () => {
    expect(colourOn({ isTTY: false }, { FORCE_COLOR: "1" })).toBe(true);
    expect(colourOn({ isTTY: false }, { FORCE_COLOR: "0" })).toBe(false);
  });
});

describe("styleLine", () => {
  test("a verdict's mark takes its role", () => {
    expect(styleLine("✓ verify passed")).toStartWith(paint("pass", "✓"));
    expect(styleLine("✗ verify failed: 2 of 9 claims")).toStartWith(paint("fail", "✗"));
    expect(styleLine("  ? tests_haystack not observed")).toContain(paint("unknown", "?"));
  });
  test("IDs and hs commands are picked out", () => {
    const line = styleLine("  next: hs lane new fix --item NS-12");
    expect(line).toContain(ROLES.command);
    expect(line).toContain(paint("id", "NS-12"));
  });
  test("a line a command already styled is left alone", () => {
    const done = `${ROLES.fail}custom${"\x1b[0m"} NS-1`;
    expect(styleLine(done)).toBe(done);
  });
  test("marks and words stay: without colour the text is the same", () => {
    const text = [
      "✓ verify passed (12 claims) at abc1234 on local:scene",
      "✗ pins: NS-4 does not hold: its test is gone",
      "REGISTER  4 open (1 P1)",
      "  why: the product",
      "# a comment",
      "",
      "plain words, `hs verify`, and (an aside)",
    ].join("\n");
    expect(plain(styleText(text))).toBe(text);
  });
});

describe("styleOutput", () => {
  test("reads FORCE_COLOR once and does not pass it on", () => {
    const env: Record<string, string | undefined> = { FORCE_COLOR: "1" };
    const log = console.log;
    const error = console.error;
    try {
      styleOutput([], env, { isTTY: false } as never, { isTTY: false } as never);
      expect(env.FORCE_COLOR).toBeUndefined();
      expect(console.log).not.toBe(log);
    } finally {
      console.log = log;
      console.error = error;
    }
  });
  test("--json is never coloured", () => {
    const log = console.log;
    try {
      styleOutput(["--json"], { FORCE_COLOR: "1" }, { isTTY: true } as never, { isTTY: true } as never);
      expect(console.log).toBe(log);
    } finally {
      console.log = log;
    }
  });
});

describe("hs", () => {
  const run = (env: Record<string, string>) => {
    const { NO_COLOR: _n, FORCE_COLOR: _f, ...rest } = process.env;
    return Bun.spawnSync(["bun", CLI, "help"], { env: { ...rest, ...env } }).stdout.toString();
  };
  test("is coloured under FORCE_COLOR and plain in a pipe or under NO_COLOR", () => {
    const forced = run({ FORCE_COLOR: "1" });
    expect(forced).toContain("\x1b[");
    expect(run({})).not.toContain("\x1b[");
    expect(run({ NO_COLOR: "1", FORCE_COLOR: "1" })).not.toContain("\x1b[");
    expect(plain(forced)).toBe(run({}));
  });
});
