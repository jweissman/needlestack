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
  // The last line says what the page's own nouns mean (NS-864).
  expect(stdout.trim().split("\n").at(-1)).toStartWith("  (initiative: ");
  const lines = stdout.trim().split("\n").slice(0, -1);
  expect(lines[0]).toMatch(/^NEWS  .* · the last day$/);
  expect(lines.slice(1).map((l) => l.trim().split(" ")[0])).toEqual(["mission", "landed", "ruling", "held", "initiatives", "trunk", "more"].filter((w) => w !== "more" || lines.at(-1)!.includes("more")));
  expect(stdout).toContain("  mission     keen-otter · 1 of 4 closed\n");
  expect(stdout).toContain("  landed      1 landing · 1 item closed\n");
  expect(stdout).toContain("  ruling      1 waits; first R-3 choose a licence\n");
  expect(stdout).toContain("  held        1 urgent, set aside on purpose; first R-4 held urgent\n");
  expect(stdout).toContain("  initiatives 1 declared; no sprint is running, so none is judged (hs sprint plan --apply starts one)\n");
  expect(stdout).toContain("  trunk       green at abc1234\n");
});

test("news: a section with nothing to say is omitted", async () => {
  fixture({ missions: false, boundary: false, receipts: false, human: false });
  const { stdout } = await hs("news", "--days", "1");
  // Only what reached the trunk and the held P0 are left to say.
  expect(stdout.trim().split("\n").filter((l) => !/^ +(more |\()/.test(l)).length).toBe(3);
  expect(stdout).toContain("held     1 urgent, set aside on purpose; first R-4");
});

test("where hs landed nothing, news says what reached the trunk: commits, the items they name, and those closed (NS-807)", async () => {
  fixture({ receipts: false });
  const landed = async (...days: string[]) => /^ +landed +(.*)$/m.exec((await hs("news", ...days)).stdout)?.[1];
  expect(await landed()).toBe("1 commit · 0 items closed");
  put("docs/register.md", (await Bun.file(join(root, "docs/register.md")).text()).replace("| open | P1 |", "| closed | P1 |"));
  git("commit", "-qam", "R-1: mend the crash");
  expect(await landed()).toBe("2 commits · 1 item named · 1 item closed: R-1");
  expect(await landed("--days", "9")).toBe("2 commits · 1 item named · 1 item closed: R-1");
}, 20_000);

test("what was closed before the register's history begins is not said as none (NS-807)", async () => {
  git("init", "-q", "-b", "main");
  const env = { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - 3 * 86_400_000).toISOString() };
  Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "before there was a register"], { cwd: root, env });
  fixture({ receipts: false });
  expect((await hs("news", "--days", "9")).stdout).toContain("landed   2 commits\n");
  expect(JSON.parse((await hs("news", "--days", "9", "--json")).stdout).moved).toMatchObject({ commits: 2, closed: 0, at_least: true });
}, 20_000);

test("news: --days widens the window; --json has one key per section and the lines", async () => {
  fixture();
  const { stdout } = await hs("news", "--days", "10", "--json");
  const j = JSON.parse(stdout);
  expect(Object.keys(j).sort()).toEqual(["decision", "held", "hs", "landed", "lines", "mission", "riskiest"]);
  expect(j.landed).toMatchObject({ count: 2, closed: ["R-2", "R-8"] });
  expect(j.lines).toEqual([j.mission.line, j.riskiest.line, j.landed.line, j.decision.line]);
  expect(j.mission.view.id).toBe("m1-alpha-r1");
});

test("stats and news say the mission in counts, and it is a mission field in the json of stats, attention and readiness", async () => {
  fixture();
  for (const cmd of ["stats", "news"]) expect((await hs(cmd)).stdout.split("\n")[1]).toMatch(/^ {2}mission +keen-otter · 1 of 4 closed/);
  for (const cmd of ["stats", "attention", "readiness"]) expect(JSON.parse((await hs(cmd, "--json")).stdout).mission.line).toMatch(/^mission m1-alpha-r1 /);
});

test("without missions there is no mission line and no mission field, and nothing else changes", async () => {
  fixture({ missions: false });
  for (const cmd of ["stats", "attention", "readiness"]) {
    expect((await hs(cmd)).stdout).not.toMatch(/^ +mission /m);
    expect(JSON.parse((await hs(cmd, "--json")).stdout).mission).toBeUndefined();
  }
  // The revision and the relative ages ("1s ago" then "2s ago") may differ between the two runs; nothing else may.
  const same = (s: string) => s.replace(/@ \w+( \(\+\d+ uncommitted\))?/, "@ X").replace(/\b\d+[smhd] ago\b/g, "N ago");
  const said = async () => same((await hs("stats")).stdout).split("\n").filter((l) => !/^ +(mission|more) /.test(l));
  const bare = await said();
  put(".haystack", config());
  expect(await said()).toEqual(bare);
});

test("pure: decisions and the initiative seam", () => {
  const row = (id: string, o: Partial<Item>): Item => ({ id, what: id, kind: "feature", state: "open", pri: "P2", needs: [], section: "s", source: "r", line: 1, ...o });
  // What needs a ruling is hs decide's answer (one-answer.test.ts); urgent work on hold is said beside it.
  expect(heldUrgent([row("A-2", { owner: "human" }), row("A-3", { state: "held", pri: "P1" }), row("A-4", { state: "held", pri: "P3" })]).map((i) => i.id)).toEqual(["A-3"]);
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
