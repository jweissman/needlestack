// Each app is gated on its own tests (NS-342): every test file in the repository is counted by exactly one app's
// tests ratchet, so a new test directory is never left ungated, and none is counted twice.

import { expect, test } from "bun:test";

const config = Bun.TOML.parse(await Bun.file(".haystack").text()) as {
  ratchet: Record<string, { command?: string; from?: string }>;
  support: Record<string, { command: string }>;
};

// NS-450: a tests ratchet reads repo:test's output, and a plain `bun test` counts every file bunfig.toml does not ignore, so the
// files it counts are the files the suite runs. Any other ratchet lists the paths it counts, each starting with ./.
const countedBy = (r: { command?: string; from?: string }): string[] => {
  if (r.from) {
    // Flags only (`--timeout 20000`, NS-496), never a path: the suite it runs is every file bunfig.toml does not ignore. The times it
    // keeps only order the files; any other flag that takes a word (a name pattern, paths to ignore) could leave some out.
    // What env sets before it is what CI has set (NS-859), and the report it writes of itself changes nothing that is run (NS-841).
    expect(config.support[r.from.replace(/^repo:/, "")]!.command).toMatch(/^(?:env(?: -u \w+| \w+=\w+)+ )?bun test(?: --timings=[\w./-]+| --[\w-]+(?:[ =]\d+)?)*(?: \$\{HAYSTACK_REPORT:\+--reporter=junit --reporter-outfile="\$HAYSTACK_REPORT"\})?$/);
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
  const files = [...new Bun.Glob("**/*.test.ts").scanSync({ cwd: "." })].filter((f) => !f.includes("node_modules") && !f.includes("/fixtures/"));
  expect(files.length).toBeGreaterThan(60);
  for (const f of files) {
    const owners = sets.filter(([, paths]) => paths.some((p) => f.startsWith(p))).map(([n]) => n);
    expect({ f, owners: owners.length }).toEqual({ f, owners: 1 });
  }
});
