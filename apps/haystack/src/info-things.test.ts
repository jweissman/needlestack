// NS-941: whatever a report names opens with hs info, by the name as it was printed. A small repository with a sprint, a decision, a lane and a real
// landing; the names are taken out of what its reports print.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const CLI = new URL("./cli.ts", import.meta.url).pathname;
const top = realpathSync(mkdtempSync(join(tmpdir(), "hs-info-things-")));
const root = join(top, "house");
const env = { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1", GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@b", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@b" };
const put = (path: string, text: string, at = root) => (mkdirSync(dirname(join(at, path)), { recursive: true }), writeFileSync(join(at, path), text));
const run = async (argv: string[], cwd = root) => {
  const p = Bun.spawn(argv, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
};
const must = async (argv: string[], cwd = root) => {
  const r = await run(argv, cwd);
  if (r.code) throw new Error(`${argv.join(" ")}: ${r.err || r.out}`);
  return r.out;
};
const hs = (...a: string[]) => run([process.execPath, CLI, "--root", root, ...a]);
const does = (...a: string[]) => must([process.execPath, CLI, "--root", root, ...a]);
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const TITLE = "Lamps are brass in every room, since tin rusts in the hall and nobody wants to polish it each spring";

beforeAll(async () => {
  put(".haystack", '[register]\nsources = ["r.md"]\n[atlas]\nsource = "map.md"\n[sprint]\ndays = 14\n[land]\ntrunk = "main"\n[gate.land]\nrequires = ["lint"]\n[boundary.rooms]\nmodules = { house = "src/**" }\nallow = { house = [] }\n[boundary.again]\nmodules = { house = "src/**" }\nallow = { house = [] }\n');
  put("map.md", "# Map\n\n## I. House\n\n### A. Rooms\n\n- `lamp` The lamp\n  - pin: it lights → src/lamp.test.ts › `lights`\n");
  put("src/lamp.ts", "export const lamp = 1;\n");
  put("src/lamp.test.ts", 'import { test } from "bun:test";\nimport { lamp } from "./lamp.ts";\ntest("lights", () => void lamp);\n');
  put("r.md", "# R\n\n| ID | What | Kind | State | Pri | Capability |\n| --- | --- | --- | --- | --- | --- |\n| A-1 | the lamp flickers | defect | open | P1 | lamp |\n| A-2 | the lamp hums | defect | open | P2 | lamp |\n");
  put("docs/sprints/S-1.md", `# Sprint S-1: ${day(-2)} → ${day(9)}\n\n## Light\n\n- [ ] **A-1** the lamp flickers\n- [ ] **A-2** the lamp hums\n`);
  put(`docs/decisions/${day(-1)}-brass.md`, `# ${TITLE}\n\n${day(-1)}. For A-2.\n`);
  await must(["git", "init", "-q", "-b", "main"]);
  await must(["git", "add", "-A"]);
  await must(["git", "commit", "-qm", "A-1: the house"]);
  const at = (await does("lane", "add", "steady", "--item", "A-1")).trim().split("\n").at(-1)!; // its worktree
  await does("lane", "add", "quiet", "--item", "A-2");
  put("src/lamp.ts", "export const lamp = 2;\n", at);
  await must(["git", "commit", "-qam", "A-1: the lamp is steady"], at);
  await does("landing", "enqueue", "steady", "--apply");
  await does("landing", "run", "--apply");
}, 120_000);
afterAll(() => rmSync(top, { recursive: true, force: true }));

const REPORTS = ["stats", "next", "register", "sprint", "decisions", "lane", "lane --all", "landing history", "landing queue --all", "repo", "atlas", "pins", "context A-1", "context src/lamp.ts", "info A-1", "info S-1", "info src/lamp.ts", "info steady"];
const NAMES = /(?<![\w./-])(?:[A-Z]-\d+|Q-[0-9a-f]{6}|land-[a-z0-9]+-[a-z0-9]{4}|lane\/[a-z]+|(?:[\w.-]+\/)*[\w.-]+\.(?:ts|md)(?::\d+)?)(?![\w-])/g;

test("every item, file, lane, landing and sprint that a report names opens with hs info by the name as printed (NS-941)", async () => {
  const said = await Promise.all(REPORTS.map(async (r) => ({ r, ...(await hs(...r.split(" "))) })));
  expect(said.filter((s) => s.code > 1 || !s.out).map((s) => [s.r, s.code, s.err])).toEqual([]);
  // A path that is not here is no name of ours: an example, or one of the lane's own.
  const isHere = (n: string) => !/\.(ts|md)/.test(n) || existsSync(join(root, n.replace(/:\d+$/, "")));
  const names = [...new Set(said.flatMap((s) => s.out.match(NAMES) ?? []))].filter(isHere);
  const kinds = ["A-1", "S-1", "Q-", "land-", "lane/", "src/lamp.test.ts", "r.md:"];
  expect(kinds.filter((k) => !names.some((n) => n.startsWith(k)))).toEqual([]);
  const opened = await Promise.all(names.map(async (n) => [n, (await hs("info", n)).code] as const));
  expect(opened.filter(([, code]) => code !== 0)).toEqual([]);
}, 60_000);

test("each kind says what it is, where it stands and what belongs to it, and the commands it offers are ones hs answers", async () => {
  const of = async (...name: string[]) => JSON.parse(await does("info", ...name, "--json")).entries[0];
  expect(await of("S-1")).toMatchObject({ kind: "sprint", what: { text: `a sprint, from ${day(-2)} to ${day(9)}`, source: "docs/sprints/S-1.md" }, stands: [{ text: "not closed yet: 1 of its 2 items are closed" }], belongs: [{ source: "hs info A-2" }, { source: "hs info A-1" }] });
  // As a list prints it, cut short; by its file; by its name.
  for (const name of [`${TITLE.slice(0, 40)}…`, `docs/decisions/${day(-1)}-brass.md`, `${day(-1)}-brass`]) expect(await of(name)).toMatchObject({ kind: "decision", what: { text: TITLE } });
  const steady = await of("steady");
  const opens = steady.lately[0].source.slice("hs info ".length); // bun's toMatchObject puts the matcher in its place
  expect(steady).toMatchObject({ kind: "lane", belongs: [{ source: "hs info A-1" }], lately: [{ source: expect.stringMatching(/^hs info land-/) }] });
  const landing = await of(opens);
  expect(landing).toMatchObject({ kind: "landing", what: { text: expect.stringContaining("landed on main") }, belongs: [{ text: expect.stringContaining("for A-1") }] });
  expect(await of("lane", "quiet")).toMatchObject({ kind: "lane", what: { text: "a lane for A-2: the lamp hums" } });
  expect(await of("src/lamp.ts:1")).toMatchObject({ kind: "file", name: "src/lamp.ts", belongs: [{ text: "1 file imports it: src/lamp.test.ts" }] });
  expect(await of("src/lamp.test.ts")).toMatchObject({ kind: "file", proof: [{ text: "proves: it lights" }] });
  const more = (await Promise.all(["S-1", `${day(-1)}-brass`, "steady", landing.name, "src/lamp.ts"].map((n) => of(n)))).flatMap((e) => e.more as string[]);
  const codes = await Promise.all([...new Set(more)].map(async (m) => [m, (await hs(...m.match(/"[^"]*"|\S+/g)!.map((w) => w.replaceAll('"', "")))).code]));
  expect(codes.filter(([, code]) => code !== 0)).toEqual([]);
}, 60_000);

test("a ruling that is a heading of a document opens too: its state, what replaced it, its items and who names it (NS-1084)", async () => {
  put("doc/RULINGS.md", [
    "# Rulings", "", "### DR-1 · Lamps are tin · 2026-01-02 · ~~superseded~~", "", "Tin is cheap,", "and light. For A-2.", "", "Superseded by: DR-12.", "",
    "### DR-12 · Lamps are brass · 2026-02-03 · active", "", "Tin rusts. Rows: A-1, Z-9.", "", "#### Why", "", "It was seen in the hall.", "", "### DR-13 · The hall is dry · 2026-02-04 · active", "", "Adds to: DR-12.", "",
  ].join("\n"));
  const of = async (...name: string[]) => JSON.parse(await does("info", ...name, "--json")).entries[0];
  expect(await of("DR-1")).toEqual({
    kind: "decision", name: "DR-1", what: { text: "Lamps are tin", source: "doc/RULINGS.md:3" },
    stands: [{ text: "2026-01-02, superseded" }, { text: "replaced by DR-12", source: "hs info DR-12" }, { text: "Tin is cheap, and light. For A-2." }],
    belongs: [{ text: expect.stringContaining("A-2 "), source: "hs info A-2" }], proof: [], lately: [], more: ["context doc/RULINGS.md"],
  });
  const brass = await of("decision", "dr-12");
  expect(brass).toMatchObject({ name: "DR-12", stands: [{ text: "2026-02-03, active" }, { text: "Tin rusts. Rows: A-1, Z-9." }] });
  expect(brass.belongs.map((b: { source: string }) => b.source)).toEqual(["hs info A-1"]); // Z-9 is no item here
  expect(brass.lately).toEqual([{ text: "named by DR-13 The hall is dry", source: "doc/RULINGS.md:18" }, { text: "named by DR-1 Lamps are tin", source: "doc/RULINGS.md:3" }]);
  expect((await hs("info", "DR-2")).code).toBe(1);
  expect((await hs("info", "lane", "DR-12")).code).toBe(1);
  rmSync(join(root, "doc/RULINGS.md"));
}, 60_000);

test("a thing that is not there is refused, and a kind before the name holds it to that kind", async () => {
  expect((await hs("info", "S-9")).err).toContain('called "S-9"');
  expect(await hs("info", "lane", "S-1")).toMatchObject({ code: 1, out: "", err: expect.stringContaining('no lane is called "S-1"') });
  expect((await hs("info", "sprint", "S-1")).code).toBe(0);
  expect((await hs("info", "%…")).code).toBe(1);
}, 60_000);
