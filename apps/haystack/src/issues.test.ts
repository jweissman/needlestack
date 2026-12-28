import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { issueRows, itemFrom, lookAtIssues, readIssue, renderIssues, withState } from "./issues.ts";
import { issuesIn } from "./register-item.ts";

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
  const seen = { observed_at: "2026-12-01T00:00:00Z", newest: 15, whole: true, open: [{ number: 9, title: "The oil", author: "ana", opened: "2026-11-30T00:00:00Z" }] };
  const asked = withState(issues, seen);
  expect(renderIssues(asked, seen)).toContain("#14    closed on GitHub\n");
  expect(renderIssues(asked, seen)).toContain("#9     1 of 2 not closed: A-3  The oil");
  expect(renderIssues(asked, seen)).toContain("0 of 2 issues can be answered");
  // One made since GitHub was asked, or past what was read of it, is not called closed.
  expect(withState(issues, { ...seen, newest: 13 })[0]!.state).toBeUndefined();
  expect(withState(issues, { ...seen, whole: false })[0]!.state).toBeUndefined();
  expect(issueRows([])).toEqual([]);
});

/** GitHub's list: issue 21 that no item names, 9 that two do, and a pull request. */
const github = (more: object[] = []) => ({
  env: {},
  now: new Date(Date.now() - 3 * 3_600_000),
  fetch: async (url: string) => {
    const open = [
      { number: 22, title: "a pull request", pull_request: {}, user: { login: "bo" }, created_at: "2026-12-02T00:00:00Z" },
      { number: 21, title: "Show the wick\u001b[2J | see issue #14", user: { login: "ana" }, created_at: "2026-12-01T00:00:00Z" },
      { number: 9, title: "The oil", user: { login: "ana" }, created_at: "2026-11-30T00:00:00Z" },
      ...more,
    ];
    return new Response(JSON.stringify(url.includes("state=all") ? open.slice(0, 1) : open));
  },
});

test("an open GitHub issue that no item answers is said by register issues and by next, with when GitHub was asked (NS-794)", async () => {
  expect(hs("register", "issues", "--json").out).toContain('"observed_at": null');
  await lookAtIssues(root, github());
  const { out } = hs("register", "issues");
  expect(out).toStartWith("1 open on GitHub that no item answers (hs register add --from-issue N files one):\n#21    Show the wick [2J   see issue 14  (ana, 2026-12-01)\n\n#14    closed on GitHub\n");
  expect(out).toContain("(GitHub was asked 3h ago)");
  expect(hs("register", "issues", "--json").out).toContain('"number": 21');
  expect(hs("next").out).toContain("plan    hs register issues      1 open GitHub issue no item answers (asked 3h ago): #21 Show the wick");
  // An item that names it answers it.
  writeFileSync(join(root, "docs/register.md"), `${readFileSync(join(root, "docs/register.md"), "utf8")}| A-6 | show the wick (issue #21) | feature | open | P2 |\n`);
  expect(hs("register", "issues").out).not.toContain("no item answers");
  expect(hs("next").out).not.toContain("GitHub issue");
});

test("a look at GitHub that fails keeps the last one and exits 2 (NS-794)", async () => {
  await lookAtIssues(root, github());
  expect(lookAtIssues(root, answer({}, 500))).rejects.toThrow("the open issues were not read: GitHub answered 500");
  const r = hs("register", "issues", "--refresh");
  expect([r.code, r.err]).toEqual([2, expect.stringContaining("the open issues were not read (offline)")]);
  expect(hs("register", "issues").out).toContain("#21 ");
});
