import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { issueRows, itemFrom, readIssue, renderIssues, withState } from "./issues.ts";
import { issuesIn } from "./register.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-issues-"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["docs/register.md"]\n');
  writeFileSync(join(root, "docs/register.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| A-1 | the lamp (issue #14) | defect | closed | P1 |\n| A-2 | the wick (issue #14) | defect | closed (2026-12-01): won't fix: no wick | P1 |\n| A-3 | the oil (issue #9) | feature | open | P2 |\n| A-4 | the shade (issue #9) | feature | closed | P2 |\n| A-5 | subissue #7, issue #x | feature | open | P2 |\n");
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  Bun.spawnSync(["git", "remote", "add", "origin", "https://github.com/owner/lamp.git"], { cwd: root });
});
const hs = (...args: string[]) => {
  const p = Bun.spawnSync(["bun", join(import.meta.dir, "cli.ts"), ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const answer = (body: object, status = 200) => ({ env: {}, fetch: async () => new Response(JSON.stringify(body), { status }) });

test("an item takes its words and kind from an issue; what the person typed wins, and the link is always kept", async () => {
  const issue = await readIssue(root, 14, answer({ title: "The lamp | flickers\u001b[31m like issue #3", state: "open", labels: [{ name: "Bug" }] }));
  expect(issue).toEqual({ number: 14, title: "The lamp   flickers [31m like issue 3", state: "open", labels: ["bug"] });
  expect(itemFrom(issue, {})).toEqual({ what: "The lamp   flickers [31m like issue 3 (issue #14)", kind: "defect" });
  expect(itemFrom({ ...issue, labels: [] }, { what: "Steady it" })).toEqual({ what: "Steady it (issue #14)", kind: "requirement" });
  expect(itemFrom(issue, { what: "Steady it, issue #14", kind: "debt" })).toEqual({ what: "Steady it, issue #14", kind: "debt" });
  expect(readIssue(root, 14, answer({}, 404))).rejects.toThrow("404 (a private repository needs");
  expect(readIssue(root, 14, answer({ title: "x", pull_request: {} }))).rejects.toThrow("a pull request, not an issue");
});

test("register add --from-issue needs a number, and offline it writes nothing", () => {
  expect(hs("register", "add", "--from-issue", "lamp").err).toContain("expected an issue's number");
  const r = hs("register", "add", "--from-issue", "14", "--apply");
  expect([r.code, r.err]).toEqual([2, expect.stringContaining("issue #14 was not read (offline)")]);
});

test("the issue field selects, and register issues puts those whose items are all closed first", async () => {
  expect(issuesIn("One (issue #14), Issue #3 and issue #14; subissue #9, issue #x")).toEqual(["14", "3"]);
  expect(hs("register", "--where", "issue = 9", "--ids").out).toBe("A-3\nA-4\n");
  const { issues } = JSON.parse(hs("register", "issues", "--json").out);
  expect(issues).toEqual([
    { issue: 14, items: ["A-1", "A-2"], open: [], answerable: true, delivered: 1 },
    { issue: 9, items: ["A-3", "A-4"], open: ["A-3"], answerable: false, delivered: 1 },
  ]);
  expect(hs("register", "issues").out).toContain("1 of 2 issues can be answered");
  const asked = await withState(root, issues, answer({ title: "The lamp", state: "closed" }));
  expect(renderIssues(asked)).toContain("#14    closed on GitHub  The lamp");
  expect(renderIssues(asked)).toContain("0 of 2 issues can be answered");
  expect(issueRows([])).toEqual([]);
});
