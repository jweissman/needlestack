import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { summarize } from "./test-slot.ts";

const script = join(import.meta.dir, "test-slot.ts");

// A fixture suite with one failing test: the wrapper runs `bun test` there instead of hs (NS-633).
const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), "slot-fixture-"));
  writeFileSync(join(dir, "ok.test.ts"), `import { test, expect } from "bun:test";\ntest("fine", () => expect(1).toBe(1));\n`);
  writeFileSync(join(dir, "broken.test.ts"), `import { test, expect } from "bun:test";\ntest("fine too", () => expect(1).toBe(1));\ntest("the broken one", () => expect(1).toBe(2));\n`);
  return dir;
};

test("test:slot prints each failing test's file, name and error after the counts (NS-633)", async () => {
  const proc = Bun.spawn(["bun", script, "bun", "test"], { cwd: fixture(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  const all = out + err;
  expect(code).not.toBe(0);
  expect(all).toMatch(/1 fail/);
  // The summary is the wrapper's own, on stdout; bun's report is on stderr (in CI it also lists passing tests).
  expect(out).toContain("1 failing test:");
  const summary = out.slice(out.lastIndexOf("1 failing test:"));
  expect(summary).toContain("(fail) the broken one  [broken.test.ts]");
  expect(summary).toContain("error: expect(received).toBe(expected)");
  expect(summary).not.toContain("fine too");
});

test("test:slot adds nothing when the suite passes", async () => {
  const proc = Bun.spawn(["bun", script, "bun", "test", "ok.test.ts"], { cwd: fixture(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  expect(code).toBe(0);
  expect(out + err).not.toContain("failing test");
});

test("summarize reads hs's prefixed output and lists a failure once, with a bounded excerpt", () => {
  const out = ["  │ a/b.test.ts:", "  │ error: boom", "  │ 1", "  │ 2", "  │ 3", "  │ 4", "  │ 5", "  │ 6", "  │ 7", "  │ (fail) x [1.00ms]", "  │ (fail) x [1.00ms]", "  │  1 fail"].join("\n");
  const lines = summarize(out);
  expect(lines[0]).toBe("1 failing test:");
  expect(lines[1]).toBe("  (fail) x  [a/b.test.ts]");
  expect(lines.length).toBe(2 + 6);
});

test("summarize reads bun's GitHub Actions output: ::group:: headings and ::error annotations", () => {
  const ci = [
    "::group::broken.test.ts:",
    "(pass) fine too [0.04ms]",
    "error: expect(received).toBe(expected)",
    "::error title=error: expect(received).toBe(expected)::Expected: 2%0AReceived: 1%0A",
    "(fail) the broken one [0.13ms]",
    "::endgroup::",
  ].join("\n");
  const out = summarize(ci).join("\n");
  expect(out).toContain("(fail) the broken one  [broken.test.ts]");
  expect(out).not.toContain("::");
});
