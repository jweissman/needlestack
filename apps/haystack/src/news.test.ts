// NS-434: hs news and the mission line at the head of other reports. A fixture repository with missions, a boundary,
// landing receipts and a human-owned item. No network.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { heldUrgent, initiativesOf } from "./news.ts";
import type { Item } from "./register.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-news-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
const hs = async (...args: string[]) => {
  const p = Bun.spawn([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: undefined, TZ: "UTC" } });
  return { code: await p.exited, stdout: await new Response(p.stdout).text(), stderr: await new Response(p.stderr).text() };
};

const MISSIONS = `[missions]\nregister = "docs/missions.md"\ndir = "docs/missions"\n`;
const config = (o: { missions?: boolean; boundary?: boolean; trunk?: boolean; initiative?: boolean } = {}) =>
  `[repository]\n[register]\nsources = ["docs/register.md"]\n${o.missions === false ? "" : MISSIONS}${o.boundary === false ? "" : `[boundary.arch]\nmodules = { app = "apps/app/**", lib = "packages/lib/**" }\nallow = { app = ["lib"], lib = [] }\n`}${o.trunk ? `[landing]\ntrunk_status = "green at abc1234"\n` : ""}${o.initiative ? `[initiative.speed]\nabout = "faster"\n` : ""}`;

function fixture(o: Parameters<typeof config>[0] & { receipts?: boolean; human?: boolean } = {}) {
  put("apps/app/main.ts", `import "../../packages/lib/index.ts";\n`);
  put("packages/lib/index.ts", `export const one = 1;\n`);
  put(".haystack", config(o));
  put(
    "docs/register.md",
    `| id | what | kind | state | pri | capability | owner |\n|---|---|---|---|---|---|---|\n| R-1 | crash in packages/lib/index.ts | defect | open | P1 | runtime | |\n| R-2 | done thing | feature | closed | P2 | runtime | |\n| R-3 | ${o.human === false ? "a plain" : "choose a licence"} | feature | open | P2 | runtime | ${o.human === false ? "" : "human"} |\n| R-4 | held urgent | defect | held | P0 | runtime | |\n`,
  );
  put("docs/missions.md", `# Missions\n\n| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n| m1-alpha-r1 | keen-otter | active | 2026-11-01 | | docs/missions/1/alpha/r1/brief.md |\n`);
  put("docs/missions/1/alpha/r1/brief.md", `---\ngoal: "Runtime"\ntargets: []\nepics: []\ninitiatives: []\nscope: "capability = runtime"\n---\n\nProse.\n`);
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "init");
  if (o.receipts !== false) {
    const dir = join(root, ".git", "haystack", "landings");
    const receipt = (id: string, status: string, ago: number, closed: string[]) =>
      put(join(".git", "haystack", "landings", `${id}.json`).replace(/^/, ""), JSON.stringify({ id, at: new Date(Date.now() - ago * 3_600_000).toISOString(), trunk: "main", strategy: "ff", from: "a".repeat(40), head: "b".repeat(40), gateRuns: 1, status, changes: [], closed, proposed: closed }));
    mkdirSync(dir, { recursive: true });
    receipt("l1", "landed", 2, ["R-2"]);
    receipt("l2", "gate-failed", 3, ["R-9"]); // proposed only: never counts
    receipt("l3", "landed", 24 * 5, ["R-8"]); // outside the default day
  }
}

test("news: the lines in order, each from evidence", async () => {
  fixture({ trunk: true, initiative: true });
  const { code, stdout } = await hs("news");
  expect(code).toBe(0);
  const lines = stdout.trim().split("\n");
  expect(lines.length).toBeLessThanOrEqual(8);
  expect(lines.map((l) => l.split(":")[0]!.split(" ")[0])).toEqual(["mission", "most", "initiatives", "landed", "needs", "trunk"]);
  expect(lines[0]).toMatch(/^mission m1-alpha-r1 keen-otter · .* · ETA unknown · 1\/4 scope$/);
  expect(lines[1]).toContain("most pressed domain: lib");
  expect(lines[2]).toBe("initiatives: 1 declared; no sprint is running, so none is judged (hs sprint plan --apply starts one)");
  expect(lines[3]).toBe("landed the last day: 1 landing, 1 item closed (R-2)");
  expect(lines[4]).toContain("needs a ruling: 1; first R-3 choose a licence (hs decide) · held P0/P1: 1; first R-4 held urgent");
  expect(lines[5]).toBe("trunk: green at abc1234");
});

test("news: a section with nothing to say is omitted", async () => {
  fixture({ missions: false, boundary: false, receipts: false, human: false });
  const { stdout } = await hs("news", "--days", "1");
  // Only the held P0 is left to say.
  expect(stdout.trim().split("\n").length).toBe(1);
  expect(stdout).toContain("held P0/P1: 1; first R-4");
});

test("news: --days widens the window; --json has one key per section and the lines", async () => {
  fixture();
  const { stdout } = await hs("news", "--days", "10", "--json");
  const j = JSON.parse(stdout);
  expect(Object.keys(j).sort()).toEqual(["decision", "landed", "lines", "mission", "riskiest"]);
  expect(j.landed).toMatchObject({ count: 2, closed: ["R-2", "R-8"] });
  expect(j.lines).toEqual([j.mission.line, j.riskiest.line, j.landed.line, j.decision.line]);
  expect(j.mission.view.id).toBe("m1-alpha-r1");
});

test("the mission line heads stats and attention in text, and is a mission field in the json of both and of readiness", async () => {
  fixture();
  // hs stats shows the mission as its readiness gate, the one bar (NS-485); attention leads with the line, and readiness, a brief report, keeps it for json (NS-764).
  expect((await hs("stats")).stdout.split("\n")[2]).toMatch(/^ {2}ready +(?:[█░]+ \d+\/\d+ targets hold · )?mission keen-otter/);
  for (const cmd of ["stats", "attention", "readiness"]) {
    const t = await hs(cmd);
    if (cmd === "attention") expect(t.stdout.split("\n")[0]).toMatch(/^mission m1-alpha-r1 keen-otter · /);
    const j = JSON.parse((await hs(cmd, "--json")).stdout);
    expect(j.mission.line).toMatch(/^mission m1-alpha-r1 /);
  }
});

test("without missions the output is unchanged: no mission line, no mission field", async () => {
  fixture({ missions: false });
  for (const cmd of ["stats", "attention", "readiness"]) {
    // Readiness says ready of capabilities; only the mission's own line may not be there.
    expect((await hs(cmd)).stdout).not.toMatch(cmd === "readiness" ? /mission/ : /mission|ready/);
    expect(JSON.parse((await hs(cmd, "--json")).stdout).mission).toBeUndefined();
  }
  // And the text equals the with-missions text minus its first line(s).
  // The revision and the relative ages ("1s ago" then "2s ago") may differ between the two runs; nothing else may.
  const same = (s: string) => s.replace(/@ \w+( \(\+\d+ uncommitted\))?/, "@ X").replace(/\b\d+[smhd] ago\b/g, "N ago");
  const bare = same((await hs("stats")).stdout);
  put(".haystack", config());
  const led = (await hs("stats")).stdout;
  // stats: the ready line is the only addition, after the title and the one-sentence opening (NS-522).
  const lines = same(led).split("\n");
  expect(lines[2]).toContain("ready");
  expect([...lines.slice(0, 2), ...lines.slice(3)].join("\n")).toBe(bare);
});

test("pure: decisions and the initiative seam", () => {
  const it = (id: string, o: Partial<Item>): Item => ({ id, what: id, kind: "feature", state: "open", pri: "P2", needs: [], section: "s", source: "r", line: 1, ...o });
  // What needs a ruling is hs decide's answer (one-answer.test.ts); urgent work on hold is said beside it.
  expect(heldUrgent([it("A-2", { owner: "human" }), it("A-3", { state: "held", pri: "P1" }), it("A-4", { state: "held", pri: "P3" })]).map((i) => i.id)).toEqual(["A-3"]);
  expect(initiativesOf({}, undefined, [])).toBeUndefined();
  const config = { initiative: { lean: { measure: "lines", per_sprint: "-2%" }, faster: { measure: "secs", per_sprint: "-1" } } } as never;
  expect(initiativesOf(config, undefined, [])).toMatchObject({ declared: 2, unknown: ["lean", "faster"] });
  expect(initiativesOf(config, undefined, [])!.line).toContain("no sprint is running");
  // Judged as sprint close judges them: lean fell 3% (met); faster has no reading after the start (unknown).
  const sprint = { id: "S-3", start: "2026-12-01", end: "2026-12-14" };
  const rs = [
    { name: "lines", kind: "measure", at: "2026-12-01T09:00:00Z", value: 1000 },
    { name: "lines", kind: "measure", at: "2026-12-08T09:00:00Z", value: 970 },
    { name: "secs", kind: "measure", at: "2026-11-30T09:00:00Z", value: 90 },
  ];
  const judged = initiativesOf(config, sprint, rs)!;
  expect(judged).toMatchObject({ met: ["lean"], missed: [], unknown: ["faster"] });
  expect(judged.line).toStartWith("initiatives in S-3 so far: 1 met, 1 unknown; faster (secs -1) is unknown");
  // Missed comes first in the words.
  const missed = initiativesOf(config, sprint, [...rs.slice(0, 1), { name: "lines", kind: "measure", at: "2026-12-08T09:00:00Z", value: 995 }, ...rs.slice(2)])!;
  expect(missed.missed).toEqual(["lean"]);
  expect(missed.line).toContain("1 missed");
  expect(missed.line).toContain("lean (lines -2%) missed");
});
