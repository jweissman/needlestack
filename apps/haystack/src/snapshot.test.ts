// NS-609: one read snapshot per report. Stats, its JSON health and the mission headline share one request-scoped view of
// the register, the atlas and its pin declarations, the readings log, the receipt ledger and git's answers; the headline
// reads recorded verdicts and judges nothing. The reads are counted, so they cannot creep back, and the output with the
// snapshot is the output without it.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-snapshot-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const git = (...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
};
const hs = (env: Record<string, string>, ...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } });
  return { out: r.stdout.toString(), err: r.stderr.toString() };
};
const countsOf = (err: string): Record<string, number> => JSON.parse(err.trim().split("\n").filter((l) => l.startsWith("{")).at(-1)!);

function fixture() {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  write(".haystack", `[repository]\n[register]\nsources = ["docs/register.md"]\n[atlas]\nsource = "docs/atlas.md"\n[missions]\nregister = "docs/missions.md"\ndir = "docs/missions"\n[measure.size]\ncommand = "echo 1"\nunit = "lines"\n`);
  const rows = Array.from({ length: 6 }, (_, k) => `| R-${k + 1} | item ${k + 1} | feature | open | P${k % 3} | runtime |`);
  write("docs/register.md", `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n${rows.join("\n")}\n`);
  write("docs/atlas.md", "## I. Things\n### A. Runtime\n- `runtime` Runtime\n  - pin: one → test/a.test.ts › one\n  - pin: two → test/a.test.ts › two\n  - pin: three → test/b.test.ts › three\n");
  write("test/a.test.ts", `import { test } from "bun:test";\ntest("one", () => {});\ntest("two", () => {});\n`);
  write("test/b.test.ts", `import { test } from "bun:test";\ntest("three", () => {});\n`);
  write("docs/missions.md", `| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n| m1-alpha-r1 | keen-otter | active | 2026-12-01 | | docs/missions/1/alpha/r1/brief.md |\n`);
  write("docs/missions/1/alpha/r1/brief.md", `---\ngoal: "G"\ntargets:\n  - "pins"\n  - "boundaries"\n  - "lint"\n  - "register: no open P0 in runtime"\nepics: []\ninitiatives: []\nscope: "capability = runtime"\n---\n\nProse.\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  // A readings log and a ledger with history in them: the passes over them are what was counted.
  const dir = join(root, ".git", "haystack");
  mkdirSync(dir, { recursive: true });
  const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString();
  writeFileSync(join(dir, "readings.ndjson"), Array.from({ length: 40 }, (_, n) => JSON.stringify({ kind: n % 2 ? "pin" : "measure", name: n % 2 ? "runtime/one" : "size", revision: `r${n}`, at: at(n), value: n, holds: true })).join("\n") + "\n");
  writeFileSync(join(dir, "receipts.ndjson"), Array.from({ length: 10 }, (_, n) => JSON.stringify({ run: `r${n}`, capability: `repo:t${n % 3}`, status: "passed", revision: "abc", runner: "local", origin: "requested", finished_at: at(n), inputs: "none", digest: {} })).join("\n") + "\n");
}

test("one read of each kind per report: the register, atlas, readings, ledger and status are read once, each proof file once", () => {
  fixture();
  const { err } = hs({ HAYSTACK_COUNT_READS: "1" }, "stats", "--json", "--fresh");
  const n = countsOf(err);
  expect(n.register).toBe(1);
  expect(n.atlas).toBe(1);
  expect(n.readings).toBe(1);
  expect(n.ledger).toBe(1);
  expect(n["register history"]).toBe(1);
  expect(n["git status"]).toBe(1);
  expect(n["kept evidence"]).toBeLessThanOrEqual(2); // verify's, and the mission gate's
  expect(n["pin declarations"]).toBe(2); // test/a.test.ts and test/b.test.ts, once each
});

test("without the snapshot the same report reads many times: the count is the thing the snapshot holds down", () => {
  fixture();
  const n = countsOf(hs({ HAYSTACK_COUNT_READS: "1", HAYSTACK_NO_SNAPSHOT: "1" }, "stats", "--json", "--fresh").err);
  expect(n.register).toBeGreaterThan(2);
  expect(n.readings).toBeGreaterThan(2);
});

test("the snapshot changes nothing in what is printed", () => {
  fixture();
  const same = (...args: string[]) => {
    const strip = (s: string) => s.replace(/"generated_at": "[^"]*"/, "").replace(/\d+[smhd] ago/g, "");
    expect(strip(hs({}, ...args).out)).toBe(strip(hs({ HAYSTACK_NO_SNAPSHOT: "1" }, ...args).out));
  };
  same("stats", "--json", "--fresh");
  same("stats", "all", "--full", "--fresh");
  same("stats", "--fresh");
  same("stats", "proof", "--fresh");
});

test("the headline reads recorded verdicts: a static rule is judged, the rest are unknown until verify records them, and nothing runs", () => {
  fixture();
  const { out } = hs({}, "stats", "--json", "--fresh");
  const m = (JSON.parse(out) as { mission: { targets: { requirement: string; outcome: string; detail: string[] }[] } }).mission;
  const by = Object.fromEntries(m.targets.map((t) => [t.requirement, t]));
  expect(by["register: no open P0 in runtime"]!.outcome).toBe("fails"); // R-1 is P0
  for (const r of ["pins", "boundaries", "lint"]) {
    expect(by[r]!.outcome).toBe("unknown");
    expect(by[r]!.detail[0]).toContain("`hs verify` observes it");
  }
  // A recorded verdict at this revision is the headline's answer.
  const head = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: root }).stdout.toString().trim();
  const dir = join(root, ".git", "haystack", "evidence");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "verify.json"), JSON.stringify({ schema: 1, revision: head, created: "2026-12-16T00:00:00Z", observations: [], verdicts: [{ rule: "pins", outcome: "holds", evidence: [], explanation: [] }, { rule: "lint", outcome: "fails", evidence: [], explanation: ["x: bad"] }] }));
  const after = (JSON.parse(hs({}, "stats", "--json", "--fresh").out) as typeof m extends never ? never : { mission: typeof m }).mission;
  const got = Object.fromEntries(after.targets.map((t) => [t.requirement, t]));
  expect(got.pins!.outcome).toBe("holds");
  expect(got.lint!.outcome).toBe("fails");
  expect(got.lint!.detail).toEqual(["x: bad"]);
  expect(got.boundaries!.outcome).toBe("unknown");
});
