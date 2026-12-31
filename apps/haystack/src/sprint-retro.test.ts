// NS-447, NS-448: the sprint retro and closing on it. The pure parts are unit tests; the rest runs the real CLI in a
// throwaway git repository whose history is made here (no network, no agents).

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { itemFor, dayStart, releaseFacts, describeRelease, matchRun, actionsOf, ask, DEFAULT_QUESTIONS, howCameIn, parseAnswers, retroConfig, retroState, addedOf, renderRetro, type RetroReport } from "./sprint-retro.ts";
import type { Item } from "./register.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-retro-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const Q = DEFAULT_QUESTIONS;

// ---- pure ----

test("answers: sections by question (whole or first sentence); an unknown heading is an error; a missing answer is not invented", () => {
  const a = parseAnswers(`## What went well?\n\nfast\n\n## Are we building it right?\nmostly\n- a\n\n## ${Q[4]}\n- do x\n- do y\n`, Q);
  expect(a.get(Q[0]!)).toBe("fast");
  expect(a.get(Q[2]!)).toBe("mostly\n- a");
  expect(a.has(Q[1]!)).toBe(false);
  expect(() => parseAnswers("## Something else\nx", Q)).toThrow(/not a question/);
  // NS-684: a deeper heading answers too, and text under no question is refused, not dropped.
  expect(parseAnswers("# Retro\n\n### What went well?\nfast\n#### detail\nmore\n", Q).get(Q[0]!)).toBe("fast\n#### detail\nmore");
  expect(() => parseAnswers("### Went well\nfast\n", Q)).toThrow(/under no question: "### Went well"/);
  expect(actionsOf("prose\n- do x\n  - nested\n-\n- do y")).toEqual(["do x", "do y"]);
});

test("a terminal is asked each question in turn: lines up to an empty one", async () => {
  const lines = ["good", "", "bad", "worse", "", "", "", "- act", ""];
  const said: string[] = [];
  const a = await ask(Q, async () => lines.shift() ?? null, (s) => said.push(s));
  expect(a.get(Q[0]!)).toBe("good");
  expect(a.get(Q[1]!)).toBe("bad\nworse");
  expect(a.get(Q[4]!)).toBe("- act");
  expect(said).toHaveLength(5);
});

test("retroState: a section with every question, a waiver, a partial retro and none", () => {
  const full = `# Sprint S-1: 2026-01-01 → 2026-01-14\n\n## Retro\n\n### Report\n\nx\n\n${Q.map((q) => `### ${q}\n\n(no answer)\n`).join("\n")}\n## Review\n`;
  expect(retroState(full, Q)).toMatchObject({ ok: true, present: true, waived: false });
  expect(retroState("# s\n\n## Retro\n\n_Closed without a retro: because_\n", Q)).toMatchObject({ ok: true, waived: true });
  const part = retroState(`## Retro\n\n### ${Q[0]}\n\nx\n`, Q);
  expect(part).toMatchObject({ ok: false, present: true });
  expect(part.missing).toEqual(Q.slice(1));
  expect(retroState("# s\n", Q)).toMatchObject({ ok: false, present: false });
  expect(retroState(full, ["What went well?", "Extra?"]).missing).toEqual(["Extra?"]);
});

test("how an item came in: added with its reason, #hotfix, #review, an issue number, or nothing", () => {
  const item = (what: string, tags: string[]) => ({ id: "X-1", what, tags }) as unknown as Item;
  const added = addedOf("# Sprint S-1: a → b\n\n## core\n\n- [ ] **X-9** p\n\n## Added\n\n- [ ] **X-1** P1 defect: boom — added 2026-12-10: outage\n- [ ] **X-2** P2 defect: no reason\n\n## Retro\n");
  expect([...added]).toEqual([["X-1", "outage"], ["X-2", "no reason given"]]);
  expect(howCameIn(item("boom", []), added)).toEqual(["added: outage"]);
  expect(howCameIn(item("urgent #hotfix", ["hotfix"]), new Map())).toEqual(["#hotfix"]);
  expect(howCameIn(item("from the reviewer #review (issue #12)", ["review"]), new Map())).toEqual(["#review", "issue #12"]);
  expect(howCameIn(item("plain", []), new Map())).toEqual([]);
});

test("[sprint.retro]: questions replace the defaults; a support task must be declared", () => {
  expect(retroConfig({}).questions).toEqual(Q);
  expect(retroConfig({}).required).toBe(true);
  expect(retroConfig({ sprint: { retro: { questions: ["One?", " Two? "], required: false } } }).questions).toEqual(["One?", "Two?"]);
  expect(retroConfig({ sprint: { retro: { required: false } } }).required).toBe(false);
  expect(() => retroConfig({ sprint: { retro: { support: "nope" } } })).toThrow(/not a declared/);
});

test("the record: the report, then one section per question, with the runner; never an answer made up", () => {
  const report = { sprint: "S-1" } as unknown as RetroReport;
  const text = renderRetro({ report: { ...report, window: { from: "a", to: "b" }, plan: { planned: 0, done: [], carried: [], left: [] }, unplanned: [], intake: { opened: 0, byKind: {}, notesWritten: 0, notesUntriaged: 0 }, landing: { total: 0, byStatus: {} }, evidence: { gates: [], ratchets: "x" }, foundLate: [], surface: { commands: 1, newSections: "not measured" }, decisions: { added: [], retroActionsOpen: [] } }, questions: ["A?", "B?"], answers: new Map([["A?", "yes"]]), who: "Pat", day: "2026-12-10" });
  expect(text).toContain("## Retro\n\n_Run by Pat on 2026-12-10._");
  expect(text).toContain("### A?\n\nyes");
  expect(text).toContain("### B?\n\n(no answer)");
});

// ---- the CLI, in a repository ----

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const read = (path: string) => readFileSync(join(root, path), "utf8");
const git = (args: string[], env: Record<string, string> = {}) => {
  const p = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout.toString();
};
const hs = async (...args: string[]) => {
  const p = Bun.spawn([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: undefined, TZ: "UTC" } });
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()];
  return { code: await p.exited, stdout, stderr };
};
// bun test runs in UTC; the hs it spawns gets TZ=UTC too, or "today" differs between them after 7 p.m. in New York.
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

const HEAD = "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n";
const CONFIG = (extra = "") => `[repository]
[register]
sources = ["docs/register.md"]
[sprint]
dir = "docs/sprints"
${extra}
[stream.all]
where = "kind = feature or kind = defect"
[gate.verify]
requires = ["lint"]
`;

/** A sprint that began three days ago: a history with planned work closed, work that came in, a note and a decision. */
function fixture(config = CONFIG()) {
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "t@t"]);
  git(["config", "user.name", "Pat Tester"]);
  write(".haystack", config);
  write("docs/register.md", `${HEAD}| P-1 | planned one | feature | open | P2 | a |\n| P-2 | planned two | feature | open | P2 | a |\n| P-3 | planned three | feature | open | P2 | a |\n| U-1 | prod is down #hotfix | defect | open | P0 | a |\n`);
  write("docs/sprints/S-1.md", `# Sprint S-1: ${day(3)} → ${day(-10)}\n\n## all\n\n- [ ] **P-1** P2 feature: planned one\n- [ ] **P-2** P2 feature: planned two\n- [ ] **P-3** P2 feature: planned three\n\n## Added\n\n- [ ] **U-2** P1 defect: customer outage — added ${day(2)}: a customer was blocked\n`);
  git(["add", "-A"]);
  const old = `${day(10)}T12:00:00`;
  git(["commit", "-qm", "before the sprint"], { GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old });
  // In the window: planned work closes; work comes in; a note; a decision; a new .haystack section.
  write(".haystack", `${config}[epic.core]\nwhere = "kind = feature"\n`);
  write("docs/register.md", `${HEAD}| P-1 | planned one | feature | closed | P2 | a |\n| P-2 | planned two | feature | closed | P2 | a |\n| P-3 | planned three | feature | open | P2 | a |\n| U-1 | prod is down #hotfix | defect | closed | P0 | a |\n| U-2 | customer outage | defect | open | P1 | a |\n| U-3 | the reviewer found it #review (issue #9) | defect | closed | P1 | a |\n`);
  write("docs/notes.md", `# Notes\n\n- ${day(0)} pat: something felt wrong\n`);
  write("docs/decisions/2026-12-10-a-choice.md", "# A choice\n");
  git(["add", "-A"]);
  git(["commit", "-qm", "work"]);
  write("docs/register.md", read("docs/register.md").replace("| U-2 | customer outage | defect | open", "| U-2 | customer outage | defect | closed"));
  git(["add", "-A"]);
  git(["commit", "-qm", "more work"]);
}

const answersText = `## What went well?\n\nthe gate held\n\n## What went badly?\n\nlanding was slow\n\n## What do we change?\n\n- make landing cheaper\n- file repros with defects\n`;

test("the report is computed: plan, unplanned and how each came in, intake, landing, found late, surface, decisions", async () => {
  fixture();
  const r = await hs("sprint", "retro", "--json");
  expect(r.code).toBe(0);
  const j = JSON.parse(r.stdout);
  expect(j.report.sprint).toBe("S-1");
  expect(j.report.plan).toMatchObject({ planned: 3, done: ["P-1", "P-2"], carried: ["P-3"] });
  const how = Object.fromEntries(j.report.unplanned.map((u: { id: string; how: string[] }) => [u.id, u.how]));
  expect(how).toEqual({ "U-1": ["#hotfix"], "U-2": ["added: a customer was blocked"], "U-3": ["#review", "issue #9"] });
  expect(j.report.intake.opened).toBe(2);
  expect(j.report.intake.byKind).toEqual({ defect: 2 });
  expect(j.report.intake).toMatchObject({ notesWritten: 1, notesUntriaged: 1 });
  expect(j.report.landing).toEqual({ total: 0, byStatus: {} });
  expect(j.report.foundLate.map((f: { id: string }) => f.id)).toEqual(["U-3"]);
  expect(j.report.surface.newSections).toEqual(["epic"]);
  expect(j.report.surface.commands).toBeGreaterThan(50);
  expect(j.report.decisions.added).toEqual(["docs/decisions/2026-12-10-a-choice.md"]);
  expect(j.questions.map((q: { question: string; answer: string }) => q.answer)).toEqual(Array(5).fill("(no answer)"));
});

test("a dry run prints the report and the answers, and writes nothing", async () => {
  fixture();
  write("answers.md", answersText);
  git(["add", "-A"]);
  git(["commit", "-qm", "answers"]);
  const r = await hs("sprint", "retro", "--answers", "answers.md");
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("RETRO S-1");
  expect(r.stdout).toMatch(/\| plan \| 2 of 3 done \(P-1, P-2\) · carried P-3/);
  expect(r.stdout).toContain("U-1 (#hotfix)");
  expect(r.stdout).toContain("U-2 (added: a customer was blocked)");
  expect(r.stdout).toContain("U-3 (#review; issue #9)");
  expect(r.stdout).toContain("1 untriaged");
  expect(r.stdout).toContain("the gate held");
  expect(r.stdout).toContain("(no answer)");
  expect(r.stdout).toContain("would plan");
  expect(r.stdout).toContain("dry run");
  expect(git(["status", "--porcelain"])).toBe("");
});

test("--apply records the report and every answer in the sprint file, runs by git's user, and files the actions as #retro items", async () => {
  fixture();
  write("answers.md", answersText);
  const r = await hs("sprint", "retro", "--answers", "answers.md", "--apply");
  expect(r.code).toBe(0);
  const sprint = read("docs/sprints/S-1.md");
  expect(sprint).toContain(`## Retro\n\n_Run by Pat Tester on ${day(0)}._`);
  expect(sprint).toContain("### Report");
  for (const q of Q) expect(sprint).toContain(`### ${q}`);
  expect(sprint).toContain("### What went well?\n\nthe gate held");
  expect(sprint).toContain("### Are we building it right? (What did our gates miss that someone else found?)\n\n(no answer)");
  const register = read("docs/register.md");
  expect(register).toMatch(/\| [A-Z]+-\d+ \| make landing cheaper #retro \| requirement \|/);
  expect(register).toMatch(/\| [A-Z]+-\d+ \| file repros with defects #retro \| requirement \|/);
  // The record is written once.
  const again = await hs("sprint", "retro", "--answers", "answers.md", "--apply");
  expect(again.code).not.toBe(0);
  expect(again.stderr).toContain("already has a ## Retro");
  // The retro is not a stream: the sprint still reads as it did.
  const status = await hs("sprint", "--json");
  expect(JSON.parse(status.stdout).streams.map((s: { name: string }) => s.name)).toEqual(["all", "Added"]);
});

test("NS-527: actions written one per line without dashes are filed too, the landing says which ids, and an action that already has an item is linked", async () => {
  fixture();
  write("answers.md", `## What do we change?\n\nmake landing cheaper\nfile repros with defects\nrename the thing (P-1)\n`);
  expect(actionsOf("one\n\n2. two\n")).toEqual(["one", "two"]);
  const r = await hs("sprint", "retro", "--answers", "answers.md", "--apply");
  expect(r.code).toBe(0);
  const register = read("docs/register.md");
  expect(register).toMatch(/make landing cheaper #retro/);
  expect(register).toMatch(/file repros with defects #retro/);
  expect(register).not.toContain("rename the thing");
  expect(r.stdout).toMatch(/filed 2 of 3 actions as #retro items: [A-Z]+-\d+, [A-Z]+-\d+; linked P-1/);
});

test("[sprint.retro] questions replace the defaults, and the answers file follows them", async () => {
  fixture(CONFIG('[sprint.retro]\nquestions = ["Did it ship?", "What next?"]'));
  write("answers.md", "## Did it ship?\n\nyes\n\n## What next?\n\n- one thing\n");
  const r = await hs("sprint", "retro", "--answers", "answers.md", "--apply");
  expect(r.code).toBe(0);
  const sprint = read("docs/sprints/S-1.md");
  expect(sprint).toContain("### Did it ship?\n\nyes");
  expect(sprint).not.toContain("What went well?");
  expect(read("docs/register.md")).toContain("one thing #retro");
  // An answer to a question nobody asks is refused, not dropped.
  write("old.md", answersText);
  const bad = await hs("sprint", "retro", "--answers", "old.md");
  expect(bad.code).not.toBe(0);
});

test("[sprint.retro] support runs a declared support task and appends its output under Also", async () => {
  fixture(CONFIG('[sprint.retro]\nsupport = "mine"') + '[support.mine]\ncommand = "echo repo-own-report"\n');
  const dry = await hs("sprint", "retro");
  expect(dry.stdout).toContain("support task mine runs with --apply");
  expect(read("docs/sprints/S-1.md")).not.toContain("Also");
  const r = await hs("sprint", "retro", "--apply");
  expect(r.code).toBe(0);
  expect(read("docs/sprints/S-1.md")).toMatch(/### Also\n\n[\s\S]*repo-own-report/);
});

test("sprint cycle refuses without a retro, passes after one; --no-retro --reason records why; required = false skips the check", async () => {
  fixture();
  const dry = await hs("sprint", "cycle");
  expect(dry.stdout).toContain("retro      ✗ missing: hs sprint retro --apply");
  const refused = await hs("sprint", "cycle", "--apply");
  expect(refused.code).not.toBe(0);
  expect(refused.stderr).toContain("hs sprint retro --apply");
  expect(read("docs/sprints/S-1.md")).not.toContain("## Review");
  // A half retro is not a retro: the missing questions are named.
  write("docs/sprints/S-1.md", `${read("docs/sprints/S-1.md")}\n## Retro\n\n### ${Q[0]}\n\nx\n`);
  const half = await hs("sprint", "cycle", "--apply");
  expect(half.code).not.toBe(0);
  expect(half.stderr).toContain("4 of its 5 questions");
  // --force keeps its meaning (verify, initiatives); it does not waive the retro.
  expect((await hs("sprint", "cycle", "--apply", "--force", "--reason", "x")).code).not.toBe(0);
  // --no-retro needs a reason.
  const noReason = await hs("sprint", "cycle", "--apply", "--no-retro");
  expect(noReason.code).not.toBe(0);
  expect(noReason.stderr).toContain("--no-retro needs --reason");
  expect((await hs("sprint", "cycle", "--apply", "--no-retro", "--reason", "the director closed it early")).code).toBe(0);
  const frozen = read("docs/sprints/S-1.md");
  expect(frozen).toContain("_Closed without a retro: the director closed it early_");
  expect(frozen).toMatch(/_Closed without a retro:[\s\S]*## Review/);
});

test("sprint cycle passes once the retro is applied; a closed sprint's retro stays above its review", async () => {
  fixture();
  expect((await hs("sprint", "retro", "--apply")).code).toBe(0);
  const dry = await hs("sprint", "cycle");
  expect(dry.stdout).toContain("retro      ✓ answered");
  expect((await hs("sprint", "cycle", "--json")).stdout).toContain('"retro": "answered"');
  const done = await hs("sprint", "cycle", "--apply");
  expect(done.code).toBe(0);
  const frozen = read("docs/sprints/S-1.md");
  expect(frozen.indexOf("## Retro")).toBeLessThan(frozen.indexOf("## Review"));
  // The frozen sprint can be reviewed by name (its window ends when it closed).
  const old = await hs("sprint", "retro", "S-1", "--json");
  expect(old.code).toBe(0);
  expect(JSON.parse(old.stdout).report.sprint).toBe("S-1");
});

test("[sprint.retro] required = false: closing needs no retro", async () => {
  fixture(CONFIG("[sprint.retro]\nrequired = false"));
  expect((await hs("sprint", "cycle")).stdout).toContain("not required");
  const r = await hs("sprint", "cycle", "--apply");
  expect(r.code).toBe(0);
  expect(read("docs/sprints/S-1.md")).not.toContain("## Retro");
});

test("NS-462: a sprint opened by a cycle counts from that cycle, not from midnight: the predecessor's same-day closures are not its unplanned work", async () => {
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "t@t"]);
  git(["config", "user.name", "Pat Tester"]);
  write(".haystack", CONFIG());
  write("docs/register.md", `${HEAD}| P-1 | planned one | feature | open | P2 | a |\n| P-2 | planned two | feature | open | P2 | a |\n| P-3 | later work | feature | open | P2 | a |\n`);
  write("docs/sprints/S-1.md", `# Sprint S-1: ${day(0)} → ${day(-13)}\n\n## all\n\n- [ ] **P-1** P2 feature: planned one\n- [ ] **P-2** P2 feature: planned two\n`);
  const at = (secondsAgo: number) => { const d = new Date(Date.now() - secondsAgo * 1000).toISOString(); return { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d }; };
  git(["add", "-A"]);
  git(["commit", "-qm", "plan"], at(600));
  write("docs/register.md", read("docs/register.md").replace("| P-1 | planned one | feature | open", "| P-1 | planned one | feature | closed"));
  git(["add", "-A"]);
  git(["commit", "-qm", "close P-1"], at(300));
  const cycled = await hs("sprint", "cycle", "--apply", "--force", "--no-retro", "--reason", "test");
  expect(cycled.code).toBe(0);
  expect(git(["tag"])).toContain("sprint/S-1");
  git(["add", "-A"]);
  git(["commit", "-qm", "S-2 opens"], at(200));
  write("docs/register.md", read("docs/register.md").replace("| P-3 | later work | feature | open", "| P-3 | later work | feature | closed"));
  git(["add", "-A"]);
  git(["commit", "-qm", "close P-3"], at(100));
  const r = await hs("sprint", "retro", "S-2", "--json");
  expect(r.code).toBe(0);
  const ids = JSON.parse(r.stdout).report.unplanned.map((u: { id: string }) => u.id);
  expect(ids).not.toContain("P-1");
  // The closed predecessor's window ends at its own tag, so the same closure is still its own.
  const s1 = JSON.parse((await hs("sprint", "retro", "S-1", "--json")).stdout).report;
  expect(s1.plan.done).toContain("P-1");
});

// ---- NS-475: a sprint closes on a release ----

test("release: [sprint.retro] release is optional by default; anything but required/optional is an error", () => {
  expect(retroConfig({}).release).toBe("optional");
  expect(retroConfig({ sprint: { retro: { release: "required" } } }).release).toBe("required");
  expect(() => retroConfig({ sprint: { retro: { release: "always" as never } } })).toThrow(/expected "required" or "optional"/);
});

test("release: a run is matched by its tag, its commit or the dispatch span that holds the tag commit; success wins", () => {
  const at = new Date("2026-12-10T12:00:00Z");
  const run = (o: object) => ({ url: "u", conclusion: "failure", ...o });
  expect(matchRun([run({ headBranch: "main", createdAt: "2026-12-10T11:50:00Z", updatedAt: "2026-12-10T12:10:00Z" })], "v1.0.1", "abc", at)?.conclusion).toBe("failure");
  expect(matchRun([run({ headBranch: "main", createdAt: "2026-12-09T11:50:00Z", updatedAt: "2026-12-09T12:10:00Z" })], "v1.0.1", "abc", at)).toBeUndefined();
  expect(matchRun([run({ headBranch: "v1.0.1" }), run({ headSha: "abc", conclusion: "success", url: "ok" })], "v1.0.1", "abc", at)).toEqual({ conclusion: "success", url: "ok" });
});

/** A repository with a sprint whose last landing is a "Land" commit; optionally tags after it. */
function releaseRepo() {
  fixture();
  write("a.txt", "x");
  git(["add", "-A"]);
  git(["commit", "-qm", "Land P-3: close its register item"]);
  return git(["rev-parse", "HEAD"]).trim();
}

test("release facts: no tag holding the landing says so and names the release command, never a pushed tag", () => {
  const landing = releaseRepo();
  git(["tag", "v0.2.2"]); // holds it, so first make an older one
  git(["tag", "-d", "v0.2.2"]);
  git(["tag", "v0.2.2", "HEAD~1"]);
  const f = releaseFacts(root, { from: new Date(`${day(3)}T00:00:00`) }, () => undefined);
  expect(f).toMatchObject({ lastLanding: landing, contains: false, proven: false, latest: "v0.2.2", command: "hs release --apply" });
  expect(describeRelease(f)).toContain("hs release --apply");
  expect(describeRelease(f)).not.toMatch(/git (tag|push)/);
});

test("release facts: a tag that holds the landing is proven by a succeeded run, not by an unknown or failed one", () => {
  const landing = releaseRepo();
  git(["tag", "v0.2.3"]);
  const from = { from: new Date(`${day(3)}T00:00:00`) };
  const ok = releaseFacts(root, from, () => ({ conclusion: "success", url: "https://x/run/1" }));
  expect(ok).toMatchObject({ tag: "v0.2.3", commit: landing, contains: true, run: "success", url: "https://x/run/1", proven: true });
  expect(describeRelease(ok)).toContain("https://x/run/1");
  expect(releaseFacts(root, from, () => ({ conclusion: "failure", url: "u" })).proven).toBe(false);
  const unknown = releaseFacts(root, from, () => undefined);
  expect(unknown).toMatchObject({ run: "unknown", proven: false });
  expect(describeRelease(unknown)).toContain("release run: unknown (gh unavailable)");
});

test("a sprint's day begins here or in UTC, whichever is first: an evening's landing is in the sprint its plan dates, whoever wrote the date (NS-711, NS-933)", () => {
  releaseRepo();
  const today = new Date().toISOString().slice(0, 10);
  git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "later"]);
  // The landing is a minute into the UTC day the plan starts on, which is still the evening before in New York.
  const at = `${today}T00:01:00Z`;
  const r = Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "Land P-3: close its register item"], { cwd: root, env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  expect(r.exitCode).toBe(0);
  const landing = git(["rev-parse", "HEAD"]).trim();
  const code = `import { dayStart, releaseFacts } from ${JSON.stringify(join(import.meta.dir, "sprint-retro.ts"))}; console.log(releaseFacts(${JSON.stringify(root)}, { from: dayStart(${JSON.stringify(today)}) }, () => undefined).lastLanding);`;
  // Written in UTC, as plans were: held wherever it is read.
  for (const TZ of ["America/New_York", "UTC", "Asia/Tokyo"]) expect(Bun.spawnSync([process.execPath, "-e", code], { env: { ...process.env, TZ } }).stdout.toString().trim()).toBe(landing);
});

test("a day written where it began before UTC's holds that evening too", () => {
  const was = process.env.TZ;
  process.env.TZ = "Asia/Tokyo";
  try {
    expect(dayStart("2026-12-25").toISOString()).toBe("2026-12-24T15:00:00.000Z");
    process.env.TZ = "America/New_York";
    expect(dayStart("2026-12-25").toISOString()).toBe("2026-12-25T00:00:00.000Z");
  } finally {
    process.env.TZ = was;
  }
});

test("lint rejects an unknown [sprint.retro] release", async () => {
  fixture(CONFIG('[sprint.retro]\nrelease = "sometimes"'));
  const l = await hs("lint");
  expect(l.stdout + l.stderr).toContain("sprint-retro-release");
});

test("sprint cycle: with release = required it refuses without a release, --no-release --reason records why, optional never asks", async () => {
  fixture(CONFIG());
  write(".haystack", read(".haystack").replace('dir = "docs/sprints"\n', 'dir = "docs/sprints"\n[sprint.retro]\nrelease = "required"\n'));
  git(["add", "-A"]);
  git(["commit", "-qm", "required"]);
  const report = JSON.parse((await hs("sprint", "retro", "--json")).stdout).report;
  expect(report.release).toMatchObject({ contains: false, proven: false, command: "hs release --apply" });
  expect((await hs("sprint", "retro")).stdout).toContain("| release |");
  expect((await hs("sprint", "retro", "--apply", "--answers", (() => { write("ans.md", answersText); return join(root, "ans.md"); })())).code).toBe(0);
  const refused = await hs("sprint", "cycle", "--apply", "--force");
  expect(refused.code).not.toBe(0);
  expect(refused.stderr).toContain("no proven release");
  expect(refused.stderr).toContain("hs release --apply");
  expect((await hs("sprint", "cycle", "--apply", "--force", "--no-release")).stderr).toContain("--no-release needs --reason");
  const done = await hs("sprint", "cycle", "--apply", "--force", "--no-release", "--reason", "owner cut none this week");
  expect(done.code).toBe(0);
  expect(read("docs/sprints/S-1.md")).toContain("Closed without a release:** owner cut none this week");
});

test("an action that names its item last has it already, with a full stop after or without", () => {
  const items = [{ id: "NS-7", what: "a red CI says why" }];
  for (const end of ["(NS-7)", "(NS-7).", "(ns-7); #retro"]) expect(itemFor(`CI says what failed ${end}`, items)).toBe("NS-7");
  for (const action of ["CI says what (NS-7) asked", "CI says what failed (NS-8)."]) expect(itemFor(action, items)).toBeUndefined();
});
