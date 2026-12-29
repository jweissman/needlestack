// NS-433: missions. A fixture repository with a mission register, two revisions and briefs, and a register whose
// scope items close across fake commits dated in the past, so velocity and ETA are computed from history. No network.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { etaText, judge, pace, pathTo } from "./missions.ts";
import { lint } from "./lint.ts";
import { lintMissions, parseBrief } from "./mission-register.ts";

const CLI = join(import.meta.dir, "cli.ts");
const DAY = 86_400_000;
let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-missions-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const day = (ago: number) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
const git = (args: string[], at?: string) => {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...(at ? { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : {}) } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
};
const iso = (ago: number) => new Date(Date.now() - ago * DAY).toISOString();

const CONFIG = `[repository]
[register]
sources = ["docs/register.md"]
[missions]
register = "docs/missions.md"
dir = "docs/missions"
[sprint]
days = 14
`;

const register = (closed: number) =>
  `| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n${Array.from({ length: 14 }, (_, k) => `| R-${k + 1} | item ${k + 1} | feature | ${k < closed ? "closed" : "open"} | P2 | runtime |`).join("\n")}\n`;

const brief = (o: { target?: string; targets?: string[] } = {}) =>
  `---\ngoal: "Runtime is queue-shaped"\ntargets:\n${(o.targets ?? ["register: no open P0 in runtime"]).map((t) => `  - "${t}"`).join("\n")}\nepics: []\ninitiatives: []\n${o.target ? `target: ${o.target}\n` : ""}scope: "capability = runtime"\n---\n\nProse.\n`;

/** A repository: history 45 days deep (closing 2, then 3, then 4 of 14 items, one commit per sprint), two revisions of m1. */
function fixture(o: { history?: "deep" | "shallow"; target?: string; active?: string } = {}) {
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "t@t"]);
  git(["config", "user.name", "t"]);
  write(".haystack", CONFIG);
  const commit = (ago: number, closed: number) => {
    write("docs/register.md", register(closed));
    git(["add", "-A"], iso(ago));
    git(["commit", "-q", "-m", `register ${closed} closed`], iso(ago));
  };
  if (o.history === "shallow") commit(1, 9);
  else for (const [ago, closed] of [[45, 0], [35, 2], [20, 5], [5, 9]] as const) commit(ago, closed);
  write("docs/missions.md", `# Missions\n\n| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n| m1-alpha-r1 |  | done | ${day(60)} | | docs/missions/1/alpha/r1/brief.md |\n| m1-alpha-r2 | keen-otter | ${o.active ?? "active"} | ${day(30)} | ${o.target ?? ""} | docs/missions/1/alpha/r2/brief.md |\n`);
  write("docs/missions/1/alpha/r1/brief.md", brief());
  write("docs/missions/1/alpha/r2/brief.md", brief({ target: o.target }));
  git(["add", "-A"], iso(1));
  git(["commit", "-q", "-m", "missions"], iso(1));
}

const hs = async (...args: string[]) => {
  const p = Bun.spawn([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()];
  return { code: await p.exited, stdout, stderr };
};

test("the ETA is what is left over the pace at which scope items closed, by the week, with what it is from (NS-756)", () => {
  const w = (closed: number, days = 7) => ({ closed, days });
  // Three weeks, 9 closed in 21 days, the best 4 in a week: 5 left is 9 days at the best and 12 at the pace of them all.
  expect(pace({ remaining: 5, weeks: [w(4), w(3), w(2), w(9)] })).toEqual({ velocity: { days: 21, closed: 9, per_week: [4, 3, 2] }, eta: { min: 9, max: 12 } });
  // One week of closings is enough, however few sprints were closed in it; weeks before the scope was worked on do not count against it.
  expect(pace({ remaining: 5, weeks: [w(18), w(0), w(0)] })).toMatchObject({ velocity: { days: 7, per_week: [18] }, eta: { min: 2, max: 2 } });
  // A history two days old is two days, not a week.
  expect(pace({ remaining: 4, weeks: [w(2, 2)] })).toMatchObject({ velocity: { days: 2 }, eta: { min: 4, max: 4 } });
  // Nothing closed lately: from the latest week that did. Nothing ever: unknown, with that reason.
  expect(pace({ remaining: 2, weeks: [w(0), w(0), w(0), w(0), w(2)] })).toMatchObject({ velocity: { days: 35, closed: 2 }, eta: { min: 7, max: 35 } });
  expect(pace({ remaining: 2, weeks: [w(0), w(0)] })).toMatchObject({ eta: null, why: "nothing of the scope was seen to close" });
  expect(pace({ remaining: 2, weeks: [] })).toMatchObject({ eta: null, why: expect.stringContaining("no history") });
  expect(pace({ remaining: 0, weeks: [] }).eta).toEqual({ min: 0, max: 0 });
  expect([etaText({ min: 1, max: 1 }), etaText({ min: 9, max: 12 }), etaText({ min: 30, max: 40 }), etaText(null)]).toEqual(["1 day", "9–12 days", "5–6 weeks", "unknown"]);
  const now = new Date("2026-12-09T12:00:00Z");
  const t = (n: number) => new Date(now.getTime() + n * DAY).toISOString().slice(0, 10);
  expect(judge({ min: 28, max: 42 }, t(70), now).status).toBe("on track");
  expect(judge({ min: 28, max: 42 }, t(35), now).status).toBe("at risk");
  expect(judge({ min: 28, max: 42 }, t(20), now).status).toBe("off track");
  expect(judge({ min: 28, max: 42 }, undefined, now).status).toBe("unknown");
  expect(judge(null, t(70), now).status).toBe("unknown");
});

test("the brief's front matter: goal, targets, epics, initiatives, target date, scope and a recorded force", () => {
  const b = parseBrief(`---\ngoal: "G"\ntargets:\n  - pins\n  - "measure:p95_ms <= 40"\nepics: [landing-queue]\ntarget: 2026-12-31\nscope: "tag = x"\nforced:\n  reason: "late"\n  from: m1-alpha-r1\n---\n\nHello\n`);
  expect(b).toMatchObject({ goal: "G", targets: ["pins", "measure:p95_ms <= 40"], epics: ["landing-queue"], initiatives: [], target: "2026-12-31", scope: "tag = x", forced: { reason: "late", from: "m1-alpha-r1" }, prose: "Hello\n" });
  expect(() => parseBrief("---\ngoal: [unclosed\n---\n")).toThrow(/front matter/);
});

test("lint: two active, a malformed id, an unknown phase, a missing brief are errors; no active is a warning; unconfigured is silent", async () => {
  fixture();
  const config = await readHaystackConfig(root);
  expect(await lintMissions(root, config)).toEqual([]);
  expect(await lintMissions(root, { ...config, missions: undefined })).toEqual([]);

  const head = `| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n`;
  write("docs/missions.md", `${head}| m1-alpha-r1 | | active | | | docs/missions/1/alpha/r1/brief.md |\n| m1-alpha-r2 | keen-otter | active | | | docs/missions/1/alpha/r2/brief.md |\n| m2-delta-r1 | | planned | | | docs/missions/1/alpha/r1/brief.md |\n| m3-beta | | planned | | | |\n| m4-beta-r1 | Keen_Otter | planned | | | docs/missions/4/beta/r1/brief.md |\n`);
  const issues = await lintMissions(root, config);
  expect(issues.filter((i) => i.level === "error").map((i) => `${i.rule}`)).toEqual(["mission-phase", "mission-id", "mission-name", "mission-brief", "mission-active"]);
  expect(issues.filter((i) => i.level === "error").find((i) => i.rule === "mission-brief")!.message).toContain("docs/missions/4/beta/r1/brief.md does not exist");

  write("docs/missions.md", `${head}| m1-alpha-r1 | | done | | | docs/missions/1/alpha/r1/brief.md |\n`);
  expect((await lintMissions(root, config)).map((i) => `${i.level} ${i.rule}`)).toEqual(["warning mission-none-active"]);

  // Through hs lint itself, and not at all when missions are not configured.
  const l = await lint(root, config);
  expect(l.warnings.some((w) => w.rule === "mission-none-active")).toBe(true);
  expect((await lint(root, { ...config, missions: undefined })).warnings.some((w) => w.rule.startsWith("mission"))).toBe(false);
});

test("hs mission: the active mission with targets, scope, velocity, ETA and on-track status; --json is the same facts", async () => {
  fixture({ target: day(-70) });
  const r = await hs("mission", "--json");
  expect(r.code).toBe(0);
  const { mission: m } = JSON.parse(r.stdout);
  expect(m).toMatchObject({
    id: "m1-alpha-r2",
    name: "keen-otter",
    phase: "alpha",
    revision: 2,
    goal: "Runtime is queue-shaped",
    targets: [{ requirement: "register: no open P0 in runtime", outcome: "holds" }],
    holding: { held: 1, total: 1 },
    scope: { total: 14, closed: 9, open: 5 },
    // The last three weeks closed 4, none and 3 of the scope, in 21 days: 5 left is 9 days at the best week, 15 at the pace of them all.
    velocity: { days: 21, closed: 7, per_week: [4, 0, 3] },
    eta: { min: 9, max: 15 },
    eta_from: "5 left; 7 of the scope closed in 21 days",
    status: "on track",
  });
  expect(m.line).toBe("mission m1-alpha-r2 keen-otter · on track · ETA 2–3 weeks · 9/14 scope");
  const text = await hs("mission");
  // The front page is the counts; what holds, and how it was judged, is behind its word (NS-766).
  expect(text.stdout).toMatch(/^MISSION  hs-missions-\w+ · keen-otter · m1-alpha-r2 · active/);
  expect(text.stdout).toContain("  scope    ██████░░░░ 9 of 14 closed\n");
  expect(text.stdout).toContain("  eta      2–3 weeks · on track\n");
  expect(text.stdout).not.toContain("✓ register: no open P0 in runtime");
  expect((await hs("mission", "targets")).stdout).toContain("✓ register: no open P0 in runtime");
  expect((await hs("mission", "--short")).stdout).toMatch(/^keen-otter · 9 of 14 closed · \d of \d targets hold · on track · ETA 2–3 weeks\n$/);
  // Off track and at risk follow the target date.
  write("docs/missions/1/alpha/r2/brief.md", brief({ target: day(-5) }));
  expect(JSON.parse((await hs("mission", "--json")).stdout).mission.status).toBe("off track");
  write("docs/missions/1/alpha/r2/brief.md", brief({ target: day(-12) }));
  expect(JSON.parse((await hs("mission", "--json")).stdout).mission.status).toBe("at risk");
});

test("status is unknown where nothing of the scope was seen to close, and the ETA is never invented", async () => {
  fixture({ history: "shallow", target: day(-70) });
  const { mission: m } = JSON.parse((await hs("mission", "--json")).stdout);
  expect(m).toMatchObject({ eta: null, status: "unknown", scope: { total: 14, closed: 9 } });
  expect(m.eta_why).toBe("nothing of the scope was seen to close");
  const none = await hs("mission", "list", "--json");
  expect(JSON.parse(none.stdout).missions.map((x: { id: string; state: string }) => `${x.id} ${x.state}`)).toEqual(["m1-alpha-r1 done", "m1-alpha-r2 active"]);
  expect(JSON.parse((await hs("mission", "show", "m1-alpha-r1", "--json")).stdout).mission).toMatchObject({ id: "m1-alpha-r1", state: "done" });
  expect((await hs("mission", "show", "m9-alpha-r1")).code).toBe(2);
});

test("no active mission is an error that says so; missions not configured is one that says that", async () => {
  fixture({ active: "done" });
  const r = await hs("mission");
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("no active mission");
  const g = await hs("gate", "mission");
  expect(g.code).toBe(2);
  expect(g.stderr + g.stdout).toContain("no active mission");
  write(".haystack", CONFIG.replace(/\[missions\][\s\S]*\[sprint\]/, "[sprint]"));
  // Having no mission is not an error: the overview says so, and the one config line that enables them.
  const none = await hs("mission");
  expect(none.code).toBe(0);
  expect(none.stdout).toContain("missions are not configured");
});

test("hs gate mission runs the targets as a gate; hs mission new is a dry run until --apply, and refuses an id that exists", async () => {
  fixture();
  expect((await hs("gate", "mission")).code).toBe(0);
  write("docs/missions/1/alpha/r2/brief.md", brief({ targets: ["register: no open P2 in runtime"] }));
  const failed = await hs("gate", "mission");
  expect(failed.code).toBe(1);
  expect(failed.stdout).toContain("register: no open P2 in runtime");

  const before = readFileSync(join(root, "docs/missions.md"), "utf8");
  const dry = await hs("mission", "new", "2", "--name", "calm-heron", "--goal", "Ship it", "--json");
  expect(JSON.parse(dry.stdout)).toMatchObject({ id: "m2-alpha-r1", applied: false });
  expect(readFileSync(join(root, "docs/missions.md"), "utf8")).toBe(before);
  expect(existsSync(join(root, "docs/missions/2/alpha/r1/brief.md"))).toBe(false);

  expect((await hs("mission", "new", "2", "--name", "calm-heron", "--goal", "Ship it", "--apply")).code).toBe(0);
  const after = readFileSync(join(root, "docs/missions.md"), "utf8");
  expect(after).toContain("| m2-alpha-r1 | calm-heron | planned |");
  expect(parseBrief(readFileSync(join(root, "docs/missions/2/alpha/r1/brief.md"), "utf8"))).toMatchObject({ goal: "Ship it", targets: [] });
  expect(await lintMissions(root, await readHaystackConfig(root))).toEqual([]);
  // Refused: the id exists, the phase is unknown, the name is not adjective-animal.
  expect((await hs("mission", "new", "2", "--apply")).stderr).toContain("already exists");
  expect((await hs("mission", "new", "3", "--phase", "delta")).stderr).toContain("unknown phase");
  expect((await hs("mission", "new", "3", "--name", "Keen_Otter")).stderr).toContain("adjective-animal");
});

test("hs mission new mints an adjective-animal name when --name is left out: the same each time, never one the register uses", async () => {
  fixture();
  const mint = async () => JSON.parse((await hs("mission", "new", "3", "--json")).stdout);
  const first = await mint();
  expect(first.name).toMatch(/^[a-z]+-[a-z]+$/);
  const [adj, animal] = first.name.split("-");
  expect(adj[0]).toBe(animal[0]);
  expect((await mint()).name).toBe(first.name);
  const taken = readFileSync(join(root, "docs/missions.md"), "utf8");
  expect(taken).not.toContain(`| ${first.name} |`);
  expect((await hs("mission", "new", "3", "--apply")).code).toBe(0);
  expect(readFileSync(join(root, "docs/missions.md"), "utf8")).toContain(`| m3-alpha-r1 | ${first.name} | planned |`);
  // The next mission number mints a name of its own, not the one now taken.
  expect(JSON.parse((await hs("mission", "new", "4", "--json")).stdout).name).not.toBe(first.name);
});

test("hs mission advance: dry run, then apply to the next phase; refused when the gate fails, allowed with --force --reason, recorded", async () => {
  fixture({ target: day(-70) });
  const before = readFileSync(join(root, "docs/missions.md"), "utf8");
  const dry = JSON.parse((await hs("mission", "advance", "--json")).stdout);
  expect(dry).toMatchObject({ from: "m1-alpha-r2", to: "m1-beta-r1", applied: false, gate: "holds" });
  expect(readFileSync(join(root, "docs/missions.md"), "utf8")).toBe(before);

  // A failing gate refuses, with or without --apply.
  write("docs/missions/1/alpha/r2/brief.md", brief({ target: day(-70), targets: ["register: no open P2 in runtime"] }));
  const refused = await hs("mission", "advance", "--apply");
  expect(refused.code).toBe(1);
  expect(refused.stdout).toContain("refused");
  expect(readFileSync(join(root, "docs/missions.md"), "utf8")).toBe(before);
  // --force needs a reason.
  expect((await hs("mission", "advance", "--force", "--apply")).stderr).toContain("--reason");
  expect(readFileSync(join(root, "docs/missions.md"), "utf8")).toBe(before);

  const forced = await hs("mission", "advance", "--force", "--reason", "owner decided the P2s can wait", "--apply");
  expect(forced.code).toBe(0);
  const reg = readFileSync(join(root, "docs/missions.md"), "utf8");
  expect(reg).toContain("| m1-alpha-r2 | keen-otter | done |");
  expect(reg).toContain("| m1-beta-r1 | keen-otter | active |");
  const next = parseBrief(readFileSync(join(root, "docs/missions/1/beta/r1/brief.md"), "utf8"));
  expect(next).toMatchObject({ goal: "Runtime is queue-shaped", targets: ["register: no open P2 in runtime"], scope: "capability = runtime", forced: { reason: "owner decided the P2s can wait", from: "m1-alpha-r2" } });
  expect(await lintMissions(root, await readHaystackConfig(root))).toEqual([]);

  // A holding gate advances without force, and --revision stays in the phase.
  write("docs/missions/1/beta/r1/brief.md", brief());
  const rev = JSON.parse((await hs("mission", "advance", "--revision", "--apply", "--json")).stdout);
  expect(rev).toMatchObject({ from: "m1-beta-r1", to: "m1-beta-r2", applied: true, gate: "holds" });
  expect(existsSync(join(root, "docs/missions/1/beta/r2/brief.md"))).toBe(true);
});

test("hs mission advance opens the next one where it is planned, dated, with its own brief as it was; one that is done is not opened again (NS-991)", async () => {
  fixture({ target: day(-70) });
  const reg = () => readFileSync(join(root, "docs/missions.md"), "utf8");
  const own = `${brief({ target: day(-90) })}\nWords of its own.\n`;
  const next = "docs/missions/1/alpha/r3/brief.md";
  write(next, own);
  const plan = (state: string) => write("docs/missions.md", `${reg().replace(/^\| m1-alpha-r3 .*\n/m, "").trimEnd()}\n| m1-alpha-r3 | keen-otter | ${state} | | ${day(-90)} | ${next} |\n`);
  plan("done");
  const again = await hs("mission", "advance", "--revision", "--apply");
  expect([again.code, again.stderr]).toEqual([2, expect.stringContaining("m1-alpha-r3 already exists in docs/missions.md, done")]);
  plan("planned");
  const before = reg();
  const dry = await hs("mission", "advance", "--revision");
  expect([dry.code, dry.stdout]).toEqual([0, expect.stringContaining("which is planned, active from")]);
  expect(reg()).toBe(before);
  expect((await hs("mission", "advance", "--revision", "--apply")).code).toBe(0);
  expect(reg()).toContain("| m1-alpha-r2 | keen-otter | done |");
  expect(reg()).toMatch(new RegExp(`\\| m1-alpha-r3 \\| keen-otter \\| active \\| \\d{4}-\\d\\d-\\d\\d \\| ${day(-90)} \\|`));
  expect(readFileSync(join(root, next), "utf8")).toBe(own);
  expect(await lintMissions(root, await readHaystackConfig(root))).toEqual([]);
  // Forced, the brief says so and keeps the rest.
  write("docs/missions.md", before);
  write("docs/missions/1/alpha/r2/brief.md", brief({ target: day(-70), targets: ["register: no open P2 in runtime"] }));
  expect((await hs("mission", "advance", "--revision", "--force", "--reason", "it can wait", "--apply")).code).toBe(0);
  expect(readFileSync(join(root, next), "utf8")).toContain("Words of its own.");
  expect(parseBrief(readFileSync(join(root, next), "utf8")).forced).toEqual({ reason: "it can wait", from: "m1-alpha-r2" });
});

test("the kernel op mission answers what hs mission --json prints", async () => {
  fixture({ target: day(-70) });
  const p = Bun.spawn([process.execPath, CLI, "--root", root, "kernel"], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
  p.stdin.write(`${JSON.stringify({ id: 1, op: "mission" })}\n${JSON.stringify({ id: 2, op: "hello" })}\n`);
  p.stdin.end();
  const [a, hello] = (await new Response(p.stdout).text()).trim().split("\n").map((l) => JSON.parse(l));
  expect(a.ok).toBe(true);
  expect(hello.result.ops).toContain("mission");
  // The op answers the same, without the key that says which command was typed (NS-845).
  const { hs: _, ...said } = JSON.parse((await hs("mission", "--json")).stdout);
  expect(a.result).toEqual(said);
  write(".haystack", CONFIG.replace(/\[missions\][\s\S]*\[sprint\]/, "[sprint]"));
  const q = Bun.spawn([process.execPath, CLI, "--root", root, "kernel"], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  q.stdin.write(`${JSON.stringify({ id: 1, op: "mission" })}\n`);
  q.stdin.end();
  expect(JSON.parse((await new Response(q.stdout).text()).trim())).toMatchObject({ ok: false, error: { code: "not_found" } });
});

test("a target may ask that nothing in the scope is open; a mission whose targets do not is told, and not failed (NS-756)", async () => {
  fixture({ target: day(-70) });
  // Every target holds with five of the scope open: said, and the gate still holds.
  const before = JSON.parse((await hs("mission", "--json")).stdout).mission;
  expect(before).toMatchObject({ holding: { held: 1, total: 1 }, remark: 'no target judges the scope: add "register: no open in scope"' });
  expect((await hs("mission", "targets")).stdout).toContain("no target judges the scope");
  expect((await hs("gate", "mission")).code).toBe(0);
  write("docs/missions/1/alpha/r2/brief.md", brief({ target: day(-70), targets: ["register: no open in scope"] }));
  const after = JSON.parse((await hs("mission", "--json")).stdout).mission;
  expect(after.remark).toBeUndefined();
  expect(after.targets).toMatchObject([{ requirement: "register: no open in scope", outcome: "fails" }]);
  expect(after.targets[0].detail).toHaveLength(5);
  const gate = await hs("gate", "mission");
  expect(gate.code).toBe(1);
  expect(gate.stdout).toContain("R-14");
  write("docs/register.md", register(14));
  expect((await hs("gate", "mission")).code).toBe(0);
  expect((await lint(root, await readHaystackConfig(root))).errors).toEqual([]);
});

test("a mission may ask for lint beside its scope, and a gate the config writes may still not ask of a scope (NS-990)", async () => {
  fixture({ target: day(-70) });
  write("docs/missions/1/alpha/r2/brief.md", brief({ target: day(-70), targets: ["lint", "register: no open in scope"] }));
  write("docs/register.md", register(14));
  const { mission } = JSON.parse((await hs("mission", "--json")).stdout);
  expect(mission.targets.map((t: { requirement: string; outcome: string }) => [t.requirement, t.outcome])).toEqual([["lint", "holds"], ["register: no open in scope", "holds"]]);
  expect((await hs("gate", "mission")).code).toBe(0);
  write(".haystack", `${CONFIG}\n[gate.release]\nrequires = ["register: no open in scope"]\n`);
  expect((await lint(root, await readHaystackConfig(root))).errors.map((e) => e.message).join()).toContain("judges a mission's scope");
});

test("hs mission path says which conditions of the goal do not hold, first those with nothing open for them, and what is open for the others (NS-801)", async () => {
  const holds = { outcome: "holds" as const, detail: [] };
  const items = [
    { id: "R-1", state: "open", what: "the suite is slow: ratchet suite_ms rose" },
    { id: "R-2", state: "closed", what: "suite_ms again" },
    { id: "R-3", state: "open", what: "not_suite_ms is another number" },
  ];
  const steps = pathTo(
    [
      { requirement: "lint", ...holds },
      { requirement: "ratchets", outcome: "fails", detail: ["size: 12 > 10"] },
      { requirement: "ratchet:suite_ms", outcome: "fails", detail: ["9 > 8"] },
      { requirement: "pins", outcome: "unknown", detail: ["not observed here; `hs verify` observes it"] },
      { requirement: "register: no open P0", outcome: "fails", detail: ["R-3 P0 defect open: not_suite_ms is another number"] },
      { requirement: "measure:start <= 100", outcome: "fails", detail: ["start = 140 ms"] },
    ],
    items,
  );
  // No claim that nothing is open for a check that names nothing, nor for one that is not known.
  expect(steps.map((s) => [s.requirement, s.open])).toEqual([
    ["measure:start <= 100", []],
    ["ratchet:suite_ms", ["R-1"]],
    ["register: no open P0", ["R-3"]],
    ["ratchets", undefined],
    ["pins", undefined],
  ]);

  fixture();
  write("docs/missions/1/alpha/r2/brief.md", brief({ targets: ["register: no open P0 in runtime", "register: no open in scope"] }));
  const r = await hs("mission", "path");
  expect([r.code, r.stderr]).toEqual([0, ""]);
  expect(r.stdout).toStartWith(`MISSION path  ${basename(root)} · keen-otter · m1-alpha-r2\n  1 of 2 targets hold; 1 does not\n  ✗ register: no open in scope\n`);
  expect(r.stdout).toContain("R-10  item 10");
  expect(r.stdout).not.toContain("no open P0");
  const j = JSON.parse((await hs("mission", "path", "--json")).stdout);
  expect(j).toMatchObject({ mission: "m1-alpha-r2", holding: { held: 1, total: 2 }, path: [{ requirement: "register: no open in scope", outcome: "fails", open: ["R-10", "R-11", "R-12", "R-13", "R-14"] }] });
  // A goal whose every condition holds has nothing in its way, and one with no conditions is not said to.
  write("docs/missions/1/alpha/r2/brief.md", brief({ targets: ["register: no open P0 in runtime"] }));
  expect((await hs("mission", "path")).stdout).toContain("1 of 1 target hold: nothing stands between here and the goal");
  write("docs/missions/1/alpha/r2/brief.md", brief().replace(/targets:\n.*\n/, "targets: []\n"));
  expect((await hs("mission", "path")).stdout).toContain("the brief lists no targets, so there is no condition to compare with");
});

test("every command that counts a mission's targets gives the same count, in any order, with and without the stats cache (NS-835)", async () => {
  fixture();
  const runs = join(root, ".git", "ran");
  // A register rule, a check judged by looking (lint), a task only a gate may run, and a number with nothing recorded.
  write(".haystack", `${CONFIG}\n[support.test]\ncommand = "echo ran >> .git/ran"\nshell = true\n\n[measure.size]\ncommand = "echo 1"\n`);
  write("docs/missions/1/alpha/r2/brief.md", brief({ targets: ["register: no open P0 in runtime", "lint", "repo:test", "measure:size <= 5"] }));
  const json = async (...args: string[]) => JSON.parse((await hs(...args, "--json")).stdout);
  const counts = async () => {
    const said: [string, unknown][] = [];
    // Asked twice round, so each is also asked after every other one, and stats both from its cache and afresh.
    for (let round = 0; round < 2; round++) {
      said.push(["stats", (await json("stats")).mission.holding]);
      said.push(["stats, again", (await json("stats")).mission.holding]);
      said.push(["news", (await json("news")).mission.view.holding]);
      said.push(["mission", (await json("mission")).mission.holding]);
      said.push(["attention", (await json("attention")).mission.holding]);
      said.push(["stats --fresh", JSON.parse((await hs("stats", "--json", "--fresh")).stdout).mission.holding]);
    }
    return said;
  };
  const same = (said: [string, unknown][], holding: object) => expect(said).toEqual(said.map(([who]) => [who, holding]));

  same(await counts(), { held: 2, total: 4 });
  expect((await hs("stats")).stdout).toContain("2 of 4 targets hold");
  // What nothing recorded can judge is unknown, not failing, and no read ran the task.
  expect((await json("mission")).mission.targets.map((t: { outcome: string }) => t.outcome)).toEqual(["holds", "holds", "unknown", "unknown"]);
  expect(existsSync(runs)).toBe(false);

  // A gate runs what was missing; every command then counts it.
  await hs("gate", "mission");
  same(await counts(), { held: 4, total: 4 });
});
