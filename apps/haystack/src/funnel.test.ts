// NS-449: the funnel. Work goes through the sprint: hs lane new --item, hs land (before its gate) and a delivered close by
// hs register set are checked against the running sprint ([sprint] scope), and hs sprint add is the way in. Real CLI, throwaway repos.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { addToSprint, enforceFunnel, funnel, funnelText, parseSprint, scopeOf, sizeOf, sizeText } from "./sprint.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
beforeEach(() => (root = realpathSync(mkdtempSync(join(tmpdir(), "hs-funnel-")))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const read = (path: string) => readFileSync(join(root, path), "utf8");
const git = (...args: string[]) => {
  const p = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout.toString();
};
const hs = async (...args: string[]) => {
  const p = Bun.spawn([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
  const [stdout, stderr] = [await new Response(p.stdout).text(), await new Response(p.stderr).text()];
  return { code: await p.exited, stdout, stderr };
};
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

const HEAD = "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n";
const REGISTER = `${HEAD}| F-1 | in the plan | feature | open | P2 | a |\n| F-2 | outside the plan | defect | open | P1 | a |\n| F-3 | urgent #hotfix | defect | open | P0 | a |\n| F-4 | added later | feature | open | P2 | a |\n| F-5 | another outside | feature | open | P2 | a |\n`;
const SPRINT = `# Sprint S-1: ${day(1)} → ${day(-12)}\n\n## all\n\n- [ ] **F-1** P2 feature: in the plan\n\n## Added\n\n_Unplanned work, each with the date and why._\n\n- [ ] **F-4** P2 feature: added later — added ${day(0)}: asked for\n`;
const MARKER = () => join(root, "..", `${root.split("/").at(-1)}-gate-ran`);

function repo(scope: string | undefined, sprint: string | null = SPRINT) {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t");
  git("config", "user.name", "T");
  write(".haystack", `[repository]\n[register]\nsources = ["docs/register.md"]\n[sprint]\ndir = "docs/sprints"\n${scope ? `scope = "${scope}"\n` : ""}[support.probe]\ncommand = "touch ${MARKER()}"\npermissions = ["repository:read"]\n[gate.land]\nrequires = ["repo:probe"]\n`);
  write("docs/register.md", REGISTER);
  if (sprint) write("docs/sprints/S-1.md", sprint);
  git("add", "-A");
  git("commit", "-qm", "init");
}

// ---- pure ----

test("scope: warn by default; strict, warn and off; anything else is an error", () => {
  expect(scopeOf({})).toBe("warn");
  expect(scopeOf({ sprint: { scope: "strict" } })).toBe("strict");
  expect(() => scopeOf({ sprint: { scope: "loose" as never } })).toThrow(/expected "strict", "warn" or "off"/);
});

test("funnel: listed under a stream or ## Added is in the sprint, #hotfix passes, the rest is outside; no sprint is said", async () => {
  repo("strict");
  const f = await funnel(root, { sprint: { dir: "docs/sprints", scope: "strict" }, register: { sources: ["docs/register.md"] } }, ["F-1", "F-2", "F-3", "F-4"]);
  expect(f.sprint).toBe("S-1");
  expect(f.items).toEqual([{ id: "F-1", where: "sprint" }, { id: "F-2", where: "outside" }, { id: "F-3", where: "hotfix" }, { id: "F-4", where: "sprint" }]);
  expect(funnelText(f)).toBe('F-2 is not in S-1: hs sprint add F-2 --reason "…" --apply, or tag it #hotfix');
  expect(() => enforceFunnel(f)).toThrow(/F-2 is not in S-1/);
  const said: string[] = [];
  enforceFunnel({ ...f, scope: "warn" }, (s) => said.push(s));
  enforceFunnel({ ...f, scope: "off" }, (s) => said.push(s));
  expect(said).toHaveLength(1);
  const none = await funnel(root, { sprint: { dir: "nowhere" }, register: { sources: ["docs/register.md"] } }, ["F-2"]);
  expect(funnelText(none)).toContain("hs sprint plan --apply");
});

test("## Added is read as part of the sprint; the section is made before ## Review or at the end", () => {
  const added = addToSprint(SPRINT, ["- [ ] **F-9** x"]);
  expect(added).toContain("asked for\n- [ ] **F-9** x");
  expect(parseSprint(added, "p")!.streams.find((s) => s.name === "Added")!.ids).toEqual(["F-4", "F-9"]);
  const bare = addToSprint("# Sprint S-1: 2026-01-01 → 2026-01-14\n\n## all\n\n- [ ] **F-1** a\n\n## Review\n\nr\n", ["- [ ] **F-2** b"]);
  expect(bare.indexOf("## Added")).toBeGreaterThan(bare.indexOf("F-1"));
  expect(bare.indexOf("## Added")).toBeLessThan(bare.indexOf("## Review"));
  expect(addToSprint("# Sprint S-1: 2026-01-01 → 2026-01-14\n\n## all\n\n- [ ] **F-1** a\n", ["- [ ] **F-2** b"])).toMatch(/\n\n## Added\n\n.*\n\n- \[ \] \*\*F-2\*\* b\n$/s);
});

test("a sprint says how many it planned, how many it took in, and at as many how one ends (NS-1011)", () => {
  const sprint = { streams: [{ name: "gates", ids: ["F-1", "F-2"] }, { name: "speed", ids: ["F-3"] }, { name: "Added", ids: ["F-4"] }] } as never;
  const items = [{ id: "F-1", state: "closed" }, { id: "F-2", state: "open" }, { id: "F-4", state: "closed" }] as never;
  expect(sizeOf(sprint, items, 1)).toEqual({ planned: 3, done: 1, added: 2 });
  expect(sizeText("S-1", sizeOf(sprint, items, 1))).toEqual(["S-1: 3 planned, 1 of them done; 2 added"]);
  const full = sizeText("S-1", sizeOf(sprint, items, 2));
  expect(full[0]).toBe("S-1: 3 planned, 1 of them done; 3 added");
  expect(full[1]).toContain("close it (hs sprint retro, hs release, hs sprint cycle)");
});

// ---- hs lane new ----

test("lane new --item: strict refuses an outside item, and nothing is made; in the sprint, ## Added and #hotfix pass", async () => {
  repo("strict");
  const no = await hs("lane", "new", "x2", "--item", "F-2");
  expect(no.code).not.toBe(0);
  expect(no.stderr).toContain('F-2 is not in S-1: hs sprint add F-2 --reason "…" --apply, or tag it #hotfix');
  expect((await hs("lane", "list")).stdout).toContain("no lanes"); // and not by its name: the folder it is in has one made at random
  for (const id of ["F-1", "F-3", "F-4"]) expect((await hs("lane", "new", `l-${id}`, "--item", id)).code).toBe(0);
  // A lane without --item is not checked.
  expect((await hs("lane", "new", "free")).code).toBe(0);
});

test("lane new --item: warn notes the same text on stderr and proceeds; off is silent", async () => {
  repo("warn");
  const warn = await hs("lane", "new", "x2", "--item", "F-2");
  expect(warn.code).toBe(0);
  expect(warn.stderr).toContain("F-2 is not in S-1");
  write(".haystack", read(".haystack").replace('scope = "warn"', 'scope = "off"'));
  git("commit", "-qam", "off");
  const off = await hs("lane", "new", "x5", "--item", "F-5");
  expect(off.code).toBe(0);
  expect(off.stderr).toBe("");
});

test("the default is warn, and with no sprint running warn stays quiet while strict says how to start one", async () => {
  repo(undefined, null);
  const quiet = await hs("lane", "new", "a", "--item", "F-2");
  expect(quiet.code).toBe(0);
  expect(quiet.stderr).toBe("");
  write(".haystack", read(".haystack").replace("[sprint]\n", '[sprint]\nscope = "strict"\n'));
  git("commit", "-qam", "strict");
  const strict = await hs("lane", "new", "b", "--item", "F-2");
  expect(strict.code).not.toBe(0);
  expect(strict.stderr).toContain("hs sprint plan --apply");
  expect((await hs("lane", "new", "c", "--item", "F-3")).code).toBe(0);
});

// ---- hs land ----

test("land: strict refuses before the gate runs, naming the outside ids; once added, it lands and closes them", async () => {
  repo("strict");
  expect((await hs("lane", "new", "w")).code).toBe(0);
  const lane = (JSON.parse((await hs("lane", "list", "--json")).stdout) as { rows: { id: string; path: string }[] }).rows.find((l) => l.id === "w")!;
  writeFileSync(join(lane.path, "w.txt"), "w\n");
  Bun.spawnSync(["git", "add", "-A"], { cwd: lane.path });
  Bun.spawnSync(["git", "commit", "-qm", "F-2, F-1: do both"], { cwd: lane.path });
  // A dry run lists it with whatever else would be refused, and runs no gate (NS-873).
  const dry = await hs("land", "w", "--dry-run", "--no-gate");
  expect(dry.code).toBe(1);
  expect(dry.stdout).toContain("1. F-2 is not in S-1");
  expect(existsSync(MARKER())).toBe(false);
  const refused = await hs("land", "w");
  expect(refused.code).not.toBe(0);
  expect(refused.stderr).toContain("F-2 is not in S-1");
  expect(refused.stderr).not.toContain("F-1 is not");
  expect(existsSync(MARKER())).toBe(false);
  expect(git("worktree", "list")).not.toContain("integration");
  expect((await hs("sprint", "add", "F-2", "--reason", "customer outage", "--apply")).code).toBe(0);
  git("commit", "-qam", "added");
  const landed = await hs("land", "w");
  expect(landed.code).toBe(0);
  expect(existsSync(MARKER())).toBe(true);
  rmSync(MARKER(), { force: true });
  expect(read("docs/register.md")).toMatch(/\| F-2 \|[^\n]*\| closed/);
});

test("land: an item the lane itself added to the sprint is in it (NS-693)", async () => {
  repo("strict");
  expect((await hs("lane", "new", "w")).code).toBe(0);
  const lane = (JSON.parse((await hs("lane", "list", "--json")).stdout) as { rows: { id: string; path: string }[] }).rows.find((l) => l.id === "w")!;
  const add = Bun.spawnSync(["bun", join(import.meta.dir, "../../../bin/hs"), "--root", lane.path, "sprint", "add", "F-2", "--reason", "found on the way", "--apply"], { cwd: lane.path, stderr: "pipe" });
  expect([add.exitCode, add.stderr.toString()]).toEqual([0, ""]);
  writeFileSync(join(lane.path, "w.txt"), "w\n");
  Bun.spawnSync(["git", "add", "-A"], { cwd: lane.path });
  Bun.spawnSync(["git", "commit", "-qm", "F-2: do it"], { cwd: lane.path });
  const landed = await hs("land", "w");
  expect([landed.code, landed.stderr]).toEqual([0, expect.not.stringContaining("is not in S-1")]);
  expect(read("docs/register.md")).toMatch(/\| F-2 \|[^\n]*\| closed/);
  rmSync(MARKER(), { force: true });
});

test("land: warn notes the outside item and still lands", async () => {
  repo("warn");
  expect((await hs("lane", "new", "w")).code).toBe(0);
  const lane = (JSON.parse((await hs("lane", "list", "--json")).stdout) as { rows: { id: string; path: string }[] }).rows.find((l) => l.id === "w")!;
  writeFileSync(join(lane.path, "w.txt"), "w\n");
  Bun.spawnSync(["git", "add", "-A"], { cwd: lane.path });
  Bun.spawnSync(["git", "commit", "-qm", "F-5: x"], { cwd: lane.path });
  const r = await hs("land", "w");
  expect(r.code).toBe(0);
  expect(r.stderr).toContain("F-5 is not in S-1");
  rmSync(MARKER(), { force: true });
});

// ---- hs register set ----

test("register set --state closed: strict refuses a delivered close of an outside item; grooming closes and in-sprint items pass", async () => {
  repo("strict");
  const no = await hs("register", "set", "F-2", "--state", "closed", "--apply");
  expect(no.code).not.toBe(0);
  expect(no.stderr).toContain("F-2 is not in S-1");
  expect(read("docs/register.md")).toContain("| F-2 | outside the plan | defect | open");
  expect((await hs("register", "set", "F-2", "--state", "done", "--apply")).code).not.toBe(0);
  // Not a delivered closing: a duplicate, a won't-fix.
  expect((await hs("register", "set", "F-2", "--state", "closed", "--reason", "duplicate of F-1", "--apply")).code).toBe(0);
  expect((await hs("register", "set", "F-5", "--state", "wontfix", "--apply")).code).toBe(0);
  // Not a closing at all, and an item in the sprint.
  expect((await hs("register", "set", "F-3", "--pri", "P1", "--apply")).code).toBe(0);
  expect((await hs("register", "set", "F-1", "--state", "closed", "--apply")).code).toBe(0);
  expect((await hs("register", "set", "F-3", "--state", "closed", "--apply")).code).toBe(0);
});

// ---- hs sprint add ----

test("sprint add: a dry run writes nothing; --apply writes the line under ## Added; again says it is already in; lane new then passes", async () => {
  repo("strict");
  const dry = await hs("sprint", "add", "F-5", "--reason", "the owner asked");
  expect(dry.code).toBe(0);
  expect(dry.stdout).toContain("would add");
  expect(read("docs/sprints/S-1.md")).not.toContain("F-5");
  const r = await hs("sprint", "add", "F-5", "--reason", "the owner asked", "--apply");
  expect(r.code).toBe(0);
  expect(read("docs/sprints/S-1.md")).toContain(`- [ ] **F-5** P2 feature: another outside — added ${day(0)}: the owner asked`);
  const again = await hs("sprint", "add", "F-5", "F-1", "--reason", "x", "--apply");
  expect(again.stdout).toContain("F-5 is already in S-1");
  expect(again.stdout).toContain("F-1 is already in S-1");
  expect(read("docs/sprints/S-1.md").match(/\*\*F-5\*\*/g)).toHaveLength(1);
  expect((await hs("lane", "new", "five", "--item", "F-5")).code).toBe(0);
});

test("sprint add: refuses without --reason, an unknown id, no ids, and no running sprint; nothing is written", async () => {
  repo("strict");
  const before = read("docs/sprints/S-1.md");
  expect((await hs("sprint", "add", "F-5", "--apply")).stderr).toContain("--reason");
  expect((await hs("sprint", "add", "NOPE-1", "--reason", "x", "--apply")).stderr).toContain("no such item: NOPE-1");
  expect((await hs("sprint", "add", "--reason", "x")).code).not.toBe(0);
  expect(read("docs/sprints/S-1.md")).toBe(before);
  rmSync(join(root, "docs/sprints/S-1.md"));
  expect((await hs("sprint", "add", "F-5", "--reason", "x", "--apply")).stderr).toContain("no sprint is running");
});

test("the retro shows an added item as unplanned, with its reason", async () => {
  repo("strict");
  expect((await hs("sprint", "add", "F-5", "--reason", "the owner asked", "--apply")).code).toBe(0);
  write("docs/register.md", read("docs/register.md").replace("| F-5 | another outside | feature | open", "| F-5 | another outside | feature | closed"));
  git("add", "-A");
  git("commit", "-qm", "close");
  const j = JSON.parse((await hs("sprint", "retro", "--json")).stdout);
  expect(j.report.unplanned).toEqual([{ id: "F-5", what: "another outside", how: ["added: the owner asked"] }]);
});

test("needlestack's own repository runs the funnel strict", async () => {
  const { readHaystackConfig } = await import("../../../packages/protocol/src/index.ts");
  expect(scopeOf(await readHaystackConfig(join(import.meta.dir, "../../..")))).toBe("strict");
});
