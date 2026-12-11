// Each app is gated on its own tests (NS-342): every test file in the repository is counted by exactly one app's
// tests ratchet, so a new test directory is never left ungated, and none is counted twice. Since NS-387 needle and
// pals are frozen: bunfig.toml skips their tests, and no ratchet counts them.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const config = Bun.TOML.parse(await Bun.file(".haystack").text()) as {
  ratchet: Record<string, { command?: string; from?: string }>;
  support: Record<string, { command: string }>;
};

// NS-450: a tests ratchet reads repo:test's output, and a plain `bun test` counts every file bunfig.toml does not ignore, so the
// files it counts are the files the suite runs. Any other ratchet lists the paths it counts, each starting with ./.
const countedBy = (r: { command?: string; from?: string }): string[] => {
  if (r.from) {
    // Flags only (`--timeout 20000`, NS-496), never a path: the suite it runs is every file bunfig.toml does not ignore.
    expect(config.support[r.from.replace(/^repo:/, "")]!.command).toMatch(/^bun test(?: --[\w-]+(?:[ =]\d+)?)*$/);
    return ["."];
  }
  return /bun test (.*?) 2>&1/.exec(r.command!)![1]!.split(" ");
};

test("every test file is counted by exactly one app's tests ratchet (NS-342)", () => {
  const sets = Object.entries(config.ratchet)
    .filter(([n]) => n.startsWith("tests_"))
    .map(([n, r]) => [n, countedBy(r).map((p) => p.replace(/^\.\//, "").replace(/^\.$/, ""))] as const);
  // Bun reads a bare word as a substring of the path ("test" is every test file); a path starts with ./ .
  for (const [, r] of Object.entries(config.ratchet).filter(([n]) => n.startsWith("tests_"))) for (const p of countedBy(r)) expect(p).toStartWith(".");
  expect(sets.map(([n]) => n).sort()).toEqual(["tests_haystack"]);
  const frozen = (Bun.TOML.parse(readFileSync("bunfig.toml", "utf8")) as { test: { pathIgnorePatterns: string[] } }).test.pathIgnorePatterns.map((p) => new Bun.Glob(p));
  const files = [...new Bun.Glob("**/*.test.ts").scanSync({ cwd: "." })].filter((f) => !f.includes("node_modules") && !f.includes("/fixtures/") && !frozen.some((g) => g.match(f)));
  expect(files.length).toBeGreaterThan(60);
  for (const f of files) {
    const owners = sets.filter(([, paths]) => paths.some((p) => f.startsWith(p))).map(([n]) => n);
    expect({ f, owners: owners.length }).toEqual({ f, owners: 1 });
  }
});

test("needle and pals are frozen: bun test skips them, and test:frozen still runs them by path (NS-387)", () => {
  const ignored = (Bun.TOML.parse(readFileSync("bunfig.toml", "utf8")) as { test: { pathIgnorePatterns: string[] } }).test.pathIgnorePatterns;
  expect(ignored).toContain("apps/needle/**");
  expect(ignored).toContain("apps/pals/**");
  expect(ignored.some((p) => p.startsWith("packages/postbox"))).toBe(false);
  const frozen = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts["test:frozen"]!;
  for (const p of ignored.filter((p) => !p.includes("live"))) expect(frozen).toContain(`./${p.replace("/**", "")}`);
});
