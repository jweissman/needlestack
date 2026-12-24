// NS-336: hs plan "my work", on a temp copy of examples/orchard. Tier 0: no network, no model; the advisor is a stub (cat).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
let root = "";
const git = (...a: string[]) =>
  Bun.spawnSync(["git", ...a], { cwd: root, stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
const hs = (...a: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", root, ...a], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const plan = (text: string, ...flags: string[]) => hs("plan", text, ...flags);
const planJson = (text: string, ...flags: string[]) => JSON.parse(plan(text, "--json", ...flags).out);

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-plan-")));
  cpSync(join(import.meta.dir, "..", "..", "..", "examples", "orchard"), root, { recursive: true });
  mkdirSync(join(root, "docs", "decisions"), { recursive: true });
  writeFileSync(join(root, "docs", "decisions", "2026-12-01-season-calendar.md"), "# 2026-12-01: the season calendar\n\nHigh season is June to August.\nOR-2 waits on this: prices change with the season.\n");
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "orchard");
  writeFileSync(join(root, "test", "receipt.test.ts"), `${readFileSync(join(root, "test", "receipt.test.ts"), "utf8")}\n`);
  git("commit", "-qam", "OR-6: receipt column fix");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("sizing: a defect, a story, an epic and an initiative, each with one clause why", () => {
  const defect = planJson("fix the receipt columns that drift");
  expect(defect.size.kind).toBe("defect");
  expect(defect.size.why).toContain('"fix"');
  expect(planJson("overhaul how the whole stand sells fruit").size.kind).toBe("initiative");
  expect(planJson("redesign the receipt").size.kind).toBe("epic");
  const story = planJson("gift certificates for repeat customers");
  expect(story.size.kind).toBe("story");
  expect(story.size.why).toContain("capabilit");
});

test("ranking finds the obvious row first, with its state and priority", () => {
  const p = planJson("prices change with the season");
  expect(p.rows[0]).toMatchObject({ id: "OR-2", state: "open", pri: "P1" });
  expect(p.rows.length).toBeLessThanOrEqual(8);
  expect(p.capabilities.map((c: { id: string }) => c.id)).toContain("price");
  const text = plan("prices change with the season").out;
  expect(text).toMatch(/OR-2\s+open\s+P1/);
});

test("a row that already covers the work proposes nothing", () => {
  const p = planJson("prices change with the season");
  expect(p.proposal).toBeNull();
  expect(plan("prices change with the season").out).toContain("already reads as this work");
});

test("missing work is a dry-run patch and the exact hs register add line; the register is not touched", () => {
  const before = readFileSync(join(root, "docs", "register.md"), "utf8");
  const p = planJson("gift certificates for repeat customers");
  expect(p.proposal).toMatchObject({ dryRun: true, kind: "requirement", pri: "P2", path: "docs/register.md" });
  expect(p.proposal.id).toBe("OR-11");
  expect(p.proposal.row).toContain("| OR-11 | Gift certificates for repeat customers |");
  expect(p.proposal.command).toStartWith('hs register add --what "Gift certificates for repeat customers" --kind requirement');
  const text = plan("gift certificates for repeat customers").out;
  expect(text).toContain("MISSING  (dry run: nothing is written)");
  expect(text).toContain(p.proposal.command);
  expect(readFileSync(join(root, "docs", "register.md"), "utf8")).toBe(before);
  expect(planJson("fix a bug in gift certificates").proposal.kind).toBe("defect");
  expect(planJson("an overhaul of the whole stand").proposal.id).toBe("OR-11");
});

test("designs and decisions that mention the matched ids or terms are listed with a matching line", () => {
  const p = planJson("prices change with the season");
  expect(p.docs[0].path).toBe("docs/decisions/2026-12-01-season-calendar.md");
  expect(p.docs[0].title).toBe("2026-12-01: the season calendar");
  expect(p.docs[0].line).toContain("OR-2 waits on this");
  expect(plan("prices change with the season").out).toContain("DESIGNS AND DECISIONS");
});

test("proofs: the capability's pins as a readiness bar, and recent commits touching its files", () => {
  const p = planJson("receipt columns drift");
  expect(p.pins.total).toBeGreaterThan(0);
  expect(p.pins.holding).toBeLessThanOrEqual(p.pins.total);
  const text = plan("receipt columns drift").out;
  expect(text).toMatch(/PROOFS\s+receipt/);
  expect(text).toMatch(new RegExp(`[█░]{10} ${p.pins.holding} of ${p.pins.total} pins hold`));
  expect(p.recent.commits.map((c: { subject: string }) => c.subject)).toContain("OR-6: receipt column fix");
  expect(plan("receipt columns drift", "--days", "0.0001").code).toBe(0);
});

test("no advisor declared is one dim line; a declared stub advisor sees the context and its answer is shown", () => {
  expect(plan("prices change with the season").out).toContain("# no advisor declared ([plan] advisor)");
  expect(planJson("prices change with the season").advisor).toEqual({ declared: false });
  appendFileSync(join(root, ".haystack"), '\n[plan]\nadvisor = "cat"\n');
  try {
    const out = plan("prices change with the season").out;
    expect(out).toContain("advisor (advisory)");
    expect(out).not.toContain("no advisor declared");
    // cat echoes what it was given: the gathered context, with the ranked rows in it.
    expect(out).toContain("PLAN  prices change with the season");
    const a = planJson("prices change with the season").advisor;
    expect(a.declared).toBe(true);
    expect(a.output).toContain("OR-2");
    // an advisor that fails is a line, not a failure of the plan
    writeFileSync(join(root, ".haystack"), readFileSync(join(root, ".haystack"), "utf8").replace('advisor = "cat"', 'advisor = "false"'));
    const bad = plan("prices change with the season");
    expect(bad.code).toBe(0);
    expect(bad.out).toContain("did not answer");
  } finally {
    writeFileSync(join(root, ".haystack"), readFileSync(join(root, ".haystack"), "utf8").replace(/\n\[plan\]\nadvisor = "[^"]*"\n/, ""));
  }
});

test("--json has a stable shape", () => {
  const p = planJson("gift certificates for repeat customers");
  expect(Object.keys(p)).toEqual(["hs", "schema", "text", "size", "rows", "capabilities", "proposal", "recent", "pins", "docs", "advisor", "next"]);
  expect(p.schema).toBe(1);
  expect(Object.keys(p.recent)).toEqual(["days", "files", "commits"]);
  expect(Object.keys(p.pins)).toEqual(["holding", "total", "claims"]);
});

test("it ends with one literal next step: hs commands to read and run", () => {
  const covered = plan("prices change with the season").out.trimEnd().split("\n");
  expect(covered.at(-1)).toStartWith("  next: hs register show OR-2");
  const missing = plan("gift certificates for repeat customers").out.trimEnd().split("\n");
  expect(missing.at(-1)!.trim()).toStartWith("hs register add --what");
  expect(missing.at(-1)).not.toContain("--apply");
  expect(planJson("gift certificates for repeat customers").next.at(-1)).toStartWith("hs register add");
});

test("quiet by default, more under --verbose; bare it says how to use it", () => {
  const quiet = plan("receipt columns drift").out.split("\n").length;
  const more = plan("receipt columns drift", "--verbose").out.split("\n").length;
  expect(more).toBeGreaterThanOrEqual(quiet);
  expect(quiet).toBeLessThan(40);
  const bare = hs("plan");
  expect(bare.code).toBe(0);
  expect(bare.out).toContain('hs plan "what you mean to do"');
});
