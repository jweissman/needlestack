// NS-433: missions. A fixture repository with a mission register, two revisions and briefs, and a register whose
// scope items close across fake commits dated in the past, so velocity and ETA are computed from history. No network.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { forecast, judge } from "./missions.ts";
import { closedWindows } from "./sprint.ts";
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

test("pure: forecast reads observed history only, as a range; judge compares it with the target", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  const at = (ago: number) => new Date(now.getTime() - ago * DAY);
  // 14-day sprints, 3 sprints of history: 4, 3, 2 closed, latest first; 5 left.
  const closes = [at(1), at(2), at(3), at(4), at(15), at(16), at(17), at(30), at(31)];
  const f = forecast({ remaining: 5, closes, firstSeen: at(45), now, days: 14 });
  expect(f.per_sprint).toEqual([4, 3, 2]);
  expect(f.eta).toEqual({ min: 2, max: 3 });
  // Under two sprints of history, or no closes, the ETA is unknown, never invented.
  expect(forecast({ remaining: 5, closes, firstSeen: at(20), now, days: 14 }).eta).toBeNull();
  expect(forecast({ remaining: 5, closes: [], firstSeen: at(45), now, days: 14 })).toMatchObject({ eta: null, why: expect.stringContaining("zero velocity") });
  expect(forecast({ remaining: 0, closes: [], firstSeen: undefined, now, days: 14 }).eta).toEqual({ min: 0, max: 0 });
  // NS-691: closed sprints are counted as they ran, whatever `days` says; one that history begins inside is left out.
  const w = (id: string, from: number, to: number) => ({ id, from: at(from), to: at(to) });
  const sprints = [w("S-4", 2.5, 0.5), w("S-3", 3.5, 2.5), w("S-2", 5, 3.5), w("S-1", 60, 5)];
  const g = forecast({ remaining: 5, closes, firstSeen: at(6), now, days: 14, sprints });
  expect(g).toMatchObject({ per_sprint: [2, 1, 1], observed: 3, days: 1.5, sprints: ["S-4", "S-3", "S-2"], eta: { min: 3, max: 5 } });
  expect(forecast({ remaining: 5, closes, firstSeen: at(45), now, days: 14, sprints: [sprints[0]!] })).toMatchObject({ days: 14, per_sprint: [4, 3, 2] });
  const t = (n: number) => new Date(now.getTime() + n * DAY).toISOString().slice(0, 10);
  expect(judge({ min: 2, max: 3 }, t(70), now, 14).status).toBe("on track");
  expect(judge({ min: 2, max: 3 }, t(35), now, 14).status).toBe("at risk");
  expect(judge({ min: 2, max: 3 }, t(20), now, 14).status).toBe("off track");
  expect(judge({ min: 2, max: 3 }, undefined, now, 14).status).toBe("unknown");
  expect(judge(null, t(70), now, 14).status).toBe("unknown");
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
    velocity: { sprint_days: 14, observed_sprints: 3, per_sprint: [4, 3, 2] },
    eta: { min: 2, max: 3 },
    status: "on track",
  });
  expect(m.line).toBe("mission m1-alpha-r2 keen-otter · on track · ETA 2–3 sprints · 9/14 scope");
  const text = await hs("mission");
  expect(text.stdout).toContain("mission m1-alpha-r2 keen-otter · on track · ETA 2–3 sprints · 9/14 scope");
  expect(text.stdout).toContain("✓ register: no open P0 in runtime");
  // Off track and at risk follow the target date.
  write("docs/missions/1/alpha/r2/brief.md", brief({ target: day(-20) }));
  expect(JSON.parse((await hs("mission", "--json")).stdout).mission.status).toBe("off track");
  write("docs/missions/1/alpha/r2/brief.md", brief({ target: day(-35) }));
  expect(JSON.parse((await hs("mission", "--json")).stdout).mission.status).toBe("at risk");
});

test("status is unknown with little history, and with no target; the ETA is never invented", async () => {
  fixture({ history: "shallow", target: day(-70) });
  const { mission: m } = JSON.parse((await hs("mission", "--json")).stdout);
  expect(m).toMatchObject({ eta: null, status: "unknown", scope: { total: 14, closed: 9 } });
  expect(m.eta_why).toContain("fewer than 2 sprints");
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

test("the kernel op mission answers what hs mission --json prints", async () => {
  fixture({ target: day(-70) });
  const p = Bun.spawn([process.execPath, CLI, "--root", root, "kernel"], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
  p.stdin.write(`${JSON.stringify({ id: 1, op: "mission" })}\n${JSON.stringify({ id: 2, op: "hello" })}\n`);
  p.stdin.end();
  const [a, hello] = (await new Response(p.stdout).text()).trim().split("\n").map((l) => JSON.parse(l));
  expect(a.ok).toBe(true);
  expect(hello.result.ops).toContain("mission");
  expect(a.result).toEqual(JSON.parse((await hs("mission", "--json")).stdout));
  write(".haystack", CONFIG.replace(/\[missions\][\s\S]*\[sprint\]/, "[sprint]"));
  const q = Bun.spawn([process.execPath, CLI, "--root", root, "kernel"], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  q.stdin.write(`${JSON.stringify({ id: 1, op: "mission" })}\n`);
  q.stdin.end();
  expect(JSON.parse((await new Response(q.stdout).text()).trim())).toMatchObject({ ok: false, error: { code: "not_found" } });
});

test("closed sprints end at their tag, or at the end of the day they say they closed on (NS-691)", () => {
  fixture();
  const file = (n: number, start: string, closed?: string) => write(`docs/sprints/S-${n}.md`, `# Sprint S-${n}: ${start} → 2026-12-30\n${closed ? `\n_Closed on ${closed}._\n` : ""}`);
  file(1, "2026-12-01", "2026-12-03");
  file(2, "2026-12-03", "2026-12-03");
  file(3, "2026-12-03");
  git(["add", "-A"], "2026-12-03T10:00:00Z");
  git(["commit", "-q", "-m", "sprints"], "2026-12-03T10:00:00Z");
  git(["tag", "sprint/S-1"]);
  expect(closedWindows(root, {} as never).map((s) => [s.id, s.from.toISOString(), s.to.toISOString()])).toEqual([
    ["S-2", "2026-12-03T10:00:00.000Z", "2026-12-03T23:59:59.000Z"],
    ["S-1", "2026-12-01T00:00:00.000Z", "2026-12-03T10:00:00.000Z"],
  ]);
});
