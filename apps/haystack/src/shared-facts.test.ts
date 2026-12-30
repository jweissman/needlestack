// One fact, one value (NS-861). Each row of the table is one question and the reports that answer it, each read from its --json.
// All are asked of one repository side by side, and reports that differ are named with what each said. A row is added here,
// not a test of its own, when a report begins to state a fact another already does.
//
// Left out because the two mean different things:
// - atlas "done" counts closed defects too; readiness "delivered" is of what was asked for (NS-851).
// - a state column (register --by state, kanban) has `open` beside `active`; "open" in a sentence is both (effective.ts).
// - `hs next` gives one step to each intent, so it need not say that the trunk is red, which attention does.
// - `hs proofs` calls a pin proved when its spec ran and nothing it read changed since; "holds" is what hs pins judges.
// - a gate counts a held item (docs/ontology.md), so "no open P0" is not the count of open P0 items.
// - hs ci is about a pull request and begins at origin/main; assess and at-stake begin at the trunk.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const top = mkdtempSync(join(tmpdir(), "hs-facts-"));
const root = join(top, "house");
const DAY = 86_400_000;

async function run(argv: string[], env: Record<string, string> = {}, stdin?: string) {
  const p = Bun.spawn(argv, { cwd: root, stdin: stdin === undefined ? "ignore" : new Blob([stdin]), stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1", HAYSTACK_CI_BASE: undefined, GITHUB_BASE_REF: undefined, ...env } });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  await p.exited;
  return { out, err };
}
const hs = (...words: string[]) => run([process.execPath, BIN, ...words]);

// ---- the repository

/** [how many, kind, state, priority, capability, more] */
type Batch = [number, string, string, string, string, string?];
const BATCHES: Batch[] = [
  [7, "requirement", "closed", "P2", "lamp"],
  [3, "defect", "held", "P2", "lamp"],
  [2, "requirement", "closed", "P2", "clock"],
  [5, "requirement", "open", "P2", "clock"],
  [4, "defect", "open", "P2", "clock"],
  [2, "requirement", "active", "P2", "clock"],
  [5, "defect", "active", "P2", "clock"],
  [1, "defect", "open", "P0", "bell"],
  [15, "defect", "open", "P1", "bell"],
  [6, "requirement", "open", "P3", "bell"],
  [9, "direction", "open", "P2", "bell"],
  [1, "requirement", "closed", "P2", "attic"],
  [2, "requirement", "open", "P1", "attic"],
  [8, "defect", "open", "P3", "attic"],
  [10, "requirement", "open", "P2", "stair"],
  [1, "requirement", "closed", "P2", "door"],
  [8, "defect", "closed", "P2", "door", "wontfix"],
  [2, "requirement", "open", "P2", "door", "parked"], // held by their initiative alone
  [3, "debt", "open", "P3", "yard"],
];
let n = 0;
const ITEMS = BATCHES.flatMap(([count, kind, state, pri, capability, more]) => Array.from({ length: count }, () => ({ id: `D-${++n}`, kind, state, pri, capability, more })));
const day = (ago: number) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10);
const register = (early: boolean) =>
  `# Register\n\n| id | what | kind | state | pri | capability | owner | initiative |\n|---|---|---|---|---|---|---|---|\n| I-1 | the year of the door | initiative | held | P2 | | agent | |\n${ITEMS.map((i) => {
    const state = i.state !== "closed" ? i.state : early ? "open" : `closed (${day(3)}): ${i.more ?? "delivered"}`;
    return `| ${i.id} | ${i.capability} ${i.kind} number ${i.id.slice(2)} | ${i.kind} | ${state} | ${i.pri} | ${i.capability} | ${i.kind === "direction" ? "human" : "agent"} | ${i.more === "parked" ? "I-1" : ""} |`;
  }).join("\n")}\n`;

/** Each capability's claims: a name no spec declares does not hold. */
const PINS: Record<string, string[]> = { lamp: ["a", "b", "c", "d", "e"], clock: ["a", "b", "c", "d"], bell: ["a"], attic: ["a", "gone", "lost", "dim"] };
const SPEC: Record<string, string[]> = { ...PINS, attic: ["a"] };
const CAPABILITIES = ["lamp", "clock", "bell", "attic", "stair", "door", "yard", "cellar", "porch", "shed", "barn", "loft"];
const atlas = `# Atlas\n\n## I. House\n\n${CAPABILITIES.map((c) => `- \`${c}\` The ${c}\n${(PINS[c] ?? []).map((p) => `  - pin: ${c} ${p} → test/${c}.test.ts › ${p}\n`).join("")}`).join("")}`;
const ratchet = (name: string, reads: number) => `[ratchet.${name}]\ncommand = "echo ${reads}"\nshell = true\nbaseline = "ratchets/${name}.json"\ncompare = "nonincreasing"\n`;
const HELD = ["r1", "r2", "r3", "r4", "r5", "r6"];
const SLIPPED = ["s1", "s2"];
const TARGETS = ["register: no open P0 in lamp", "register: no open P0 in clock", "register: no open P0 in attic", "register: no open P0 in stair", "register: no open P0 in bell", "pins", "ratchets"];

async function build() {
  const write = (p: string, t: string) => (mkdirSync(dirname(join(root, p)), { recursive: true }), writeFileSync(join(root, p), t));
  const git = async (words: string[], ago = 0) => {
    const at = new Date(Date.now() - ago * DAY).toISOString();
    await run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...words], { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
  };
  write(".haystack", `[register]
sources = ["docs/register.md", "docs/later.md"]
[atlas]
source = "docs/atlas.md"
[missions]
register = "docs/missions.md"
dir = "docs/missions"
[sprint]
dir = "docs/sprints"
[stream.hall]
where = "capability in (lamp, clock, bell)"
[stream.roof]
where = "capability in (attic, stair, door, yard)"
[epic.light]
where = "capability = lamp"
[support.trunk]
command = "exit 1"
shell = true
permissions = ["repository:read"]
[land]
trunk_status = "trunk"
${HELD.map((r) => ratchet(r, 3)).join("")}${SLIPPED.map((r) => ratchet(r, 7)).join("")}`);
  for (const r of HELD) write(`ratchets/${r}.json`, '{"value": 3}\n');
  for (const r of SLIPPED) write(`ratchets/${r}.json`, '{"value": 1}\n');
  write("docs/atlas.md", atlas);
  // A second register with no rows: it adds nothing to any count until the last test takes it away.
  write("docs/later.md", "| id | what | kind | state |\n|---|---|---|---|\n");
  for (const [c, names] of Object.entries(SPEC)) {
    write(`src/${c}.ts`, `export const ${c} = () => {};\n`);
    write(`test/${c}.test.ts`, `import { test } from "bun:test";\nimport { ${c} } from "../src/${c}.ts";\n${names.map((p) => `test("${p}", () => ${c}());`).join("\n")}\n`);
  }
  write("docs/missions.md", `# Missions\n\n| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n| m1-alpha-r1 | keen-otter | active | ${day(20)} | | docs/missions/1/alpha/r1/brief.md |\n`);
  write("docs/missions/1/alpha/r1/brief.md", `---\ngoal: "The house is sound"\ntargets:\n${TARGETS.map((t) => `  - "${t}"`).join("\n")}\nscope: "capability in (lamp, clock, attic)"\n---\n\nProse.\n`);
  const planned = (capability: string, state: string, count: number) => ITEMS.filter((i) => i.capability === capability && i.state === state).slice(0, count).map((i) => `- [ ] **${i.id}** one`).join("\n");
  write("docs/sprints/S-1.md", `# Sprint S-1: ${day(5)} → ${day(-8)}\n\n## hall\n\n${planned("lamp", "closed", 7)}\n${planned("clock", "open", 4)}\n${planned("lamp", "held", 1)}\n\n## roof\n\n${planned("attic", "closed", 1)}\n${planned("stair", "open", 9)}\n${planned("clock", "closed", 2)}\n`);
  await git(["init", "-q", "-b", "main"]);
  write("docs/register.md", register(true));
  await git(["add", "-A"]);
  await git(["commit", "-qm", "begin the house"], 20);
  write("docs/register.md", register(false));
  await git(["add", "-A"]);
  await git(["commit", "-qm", "D-1: mend the lamp"], 3);
  // Every spec is run and recorded, the trunk asked once, and only then is the house edited: one file committed on a branch, one not.
  await hs("check");
  await hs("support", "trunk");
  await git(["checkout", "-qb", "work"]);
  write("src/clock.ts", "export const clock = () => 1;\n");
  await git(["commit", "-qam", "edit the clock"]);
  write("src/bell.ts", "export const bell = () => 2;\n");
}

// ---- the table

type Json = any;
/** A report, and how the fact is read out of its answer. */
type Reader = [argv: string[], read: (j: Json) => unknown, as?: string];
const ask = (command: string, read: (j: Json) => unknown, as?: string): Reader => [[...command.split(" "), "--json"], read, as];
const sql = (query: string, read: (rows: Json[]) => unknown = (r) => r[0].n, as?: string): Reader => [["facts", "query", query, "--json"], (j) => read(j.rows), as ?? `facts query "${query}"`];
const kernel = (op: string, read: (result: Json) => unknown): Reader => [["kernel", op], (j) => read(j.result), `kernel ${op}`];
/** `pins --json` and `ratchets --json` are a line for each finding. */
const findings = (command: string, read: (all: Json[]) => unknown): Reader => [[command, "--json"], (lines: Json[]) => read(lines.filter((l) => l.kind === "finding").map((l) => l.data))];

const sum = (xs: Json[], n: (x: Json) => number | undefined = (x) => x) => xs.reduce((s: number, x) => s + (n(x) ?? 0), 0);
/** { name: count }, without the empty ones. */
const counted = (pairs: [string, number][]) => pairs.reduce<Record<string, number>>((m, [k, v]) => (v ? { ...m, [k]: (m[k] ?? 0) + v } : m), {});
const tally = (xs: Json[], key: (x: Json) => string) => counted(xs.map((x) => [key(x), 1]));
const counts = (j: Json, field: string) => counted(j.counts.map((c: Json) => [c.key[field], c.n]));
const cards = (j: Json, ...columns: string[]) => j.rows.filter((c: Json) => columns.includes(c.title)).flatMap((c: Json) => c.cards);
const mapped = (node: Json): Json[] => [...node.capabilities, ...node.children.flatMap(mapped)];
const perCapability = (j: Json, n: (c: Json) => number) => counted(j.nodes.flatMap(mapped).map((c: Json) => [c.id, n(c.rollup)]));
const ready = (j: Json, n: (c: Json) => number) => counted(j.capabilities.map((c: Json) => [c.id, n(c)]));

const OPEN_SQL = "from item where kind <> 'initiative' and state not in ('closed', 'held')";
const PIN_SQL = "(select id, capability, min(holds) holds from pin group by capability, id)";

const FACTS: Record<string, Reader[]> = {
  "open items": [
    ask("stats", (j) => j.register.by_state.open + j.register.by_state.active),
    ask("stats", (j) => j.pace.ages.open, "stats pace.ages"),
    ask("atlas", (j) => j.totals.open),
    ask("epics", (j) => j.totals.open + j.totals.active),
    ask("kanban", (j) => cards(j, "open", "active").length),
    [["register", "--where", "kind != initiative", "--by", "state", "--json"], (j) => counts(j, "state").open! + counts(j, "state").active!, "register --by state"],
    [["register", "--where", "kind != initiative and state in (open, active)", "--json"], (j) => j.items.length, "register --where"],
    ask("streams", (j) => sum(j.streams, (s) => s.open)),
    ask("sprint streams", (j) => sum(j.streams, (s) => s.open)),
    ask("attention", (j) => j.owners.agent + j.owners.human + j.owners.unassigned + sum(Object.values(j.owners.named))),
    ask("readiness", (j) => j.defects.open + j.features.open + j.debt.open.length),
    ask("doctor", (j) => j.readiness.defects.open + j.readiness.features.open + j.readiness.debt.open),
    kernel("summary", (r) => r.by_state.open + r.by_state.active),
    sql(`select count(*) n ${OPEN_SQL}`),
  ],
  "active items": [
    ask("stats", (j) => j.register.by_state.active),
    ask("epics", (j) => j.totals.active),
    ask("kanban", (j) => cards(j, "active").length),
    ask("register --by state", (j) => counts(j, "state").active),
    kernel("summary", (r) => r.by_state.active),
    sql("select count(*) n from item where state = 'active'"),
  ],
  "held items": [
    ask("stats", (j) => j.register.by_state.held),
    ask("atlas", (j) => j.totals.held),
    ask("epics", (j) => j.totals.held),
    ask("kanban", (j) => cards(j, "held").filter((c: Json) => !c.id.startsWith("I-")).length),
    // The listing has the initiative itself, held too.
    ask("register --state held", (j) => j.items.filter((i: Json) => i.kind !== "initiative").length),
    [["register", "--where", "kind != initiative", "--by", "state", "--json"], (j) => counts(j, "state").held, "register --by state"],
    kernel("summary", (r) => r.by_state.held),
    sql("select count(*) n from item where state = 'held' and kind <> 'initiative'"),
  ],
  "closed items": [
    ask("stats", (j) => j.register.by_state.closed),
    ask("atlas", (j) => j.totals.closed),
    ask("epics", (j) => j.totals.closed),
    ask("kanban closed", (j) => cards(j, "closed").length),
    ask("register --by state", (j) => counts(j, "state").closed),
    kernel("summary", (r) => r.by_state.closed),
    sql("select count(*) n from item where state = 'closed'"),
  ],
  "closed without delivering": [
    ask("atlas", (j) => j.totals.refused),
    ask("epics", (j) => j.totals.refused),
    sql("select count(*) n from item where state = 'closed' and coalesce(disposition, 'delivered') <> 'delivered'"),
  ],
  "open by priority": [
    ask("stats", (j) => j.register.open_by_priority),
    ask("kanban", (j) => tally(cards(j, "open", "active"), (c) => c.pri)),
    sql(`select pri, count(*) n ${OPEN_SQL} group by pri`, (r) => counted(r.map((x) => [x.pri, x.n]))),
  ],
  "open P0 and P1": [
    ask("stats", (j) => j.register.open_by_priority.P0 + j.register.open_by_priority.P1),
    ask("atlas", (j) => j.totals.urgent),
    sql(`select count(*) n ${OPEN_SQL} and pri in ('P0', 'P1')`),
  ],
  // Readiness calls a capability urgent for a defect, not for what is asked for at P1; the atlas's `urgent` is of every kind.
  "open P0 and P1 defects": [
    ask("readiness", (j) => sum(j.capabilities, (c) => c.urgent)),
    sql(`select count(*) n ${OPEN_SQL} and pri in ('P0', 'P1') and facet = 'defects'`),
  ],
  "open defects": [
    ask("stats", (j) => j.register.open_by_kind.defect),
    ask("atlas", (j) => j.totals.defects),
    ask("readiness", (j) => j.defects.open),
    ask("doctor", (j) => j.readiness.defects.open),
    ask("punchlist", (j) => j.rows.length),
    ask("readiness", (j) => sum(j.capabilities, (c) => c.urgent + c.lesser_defects), "readiness capabilities' defects"),
  ],
  "open items asked for": [
    ask("atlas", (j) => j.totals.wanted),
    ask("readiness", (j) => j.features.open),
    ask("doctor", (j) => j.readiness.features.open),
  ],
  "open items by capability": [
    ask("atlas", (j) => perCapability(j, (r) => r.open)),
    sql(`select capability, count(*) n ${OPEN_SQL} group by capability`, (r) => counted(r.map((x) => [x.capability, x.n]))),
  ],
  "open defects by capability": [
    ask("atlas", (j) => perCapability(j, (r) => r.defects)),
    ask("readiness", (j) => ready(j, (c) => c.urgent + c.lesser_defects)),
  ],
  "asked for and open, by capability": [
    ask("atlas", (j) => perCapability(j, (r) => r.wanted)),
    ask("readiness", (j) => ready(j, (c) => c.open)),
  ],
  "items in the mission's scope that are open": [
    ask("mission", (j) => j.mission.scope.open),
    ask("stats", (j) => j.mission.scope.open),
    sql(`select count(*) n ${OPEN_SQL} and capability in ('lamp', 'clock', 'attic')`),
  ],
  pins: [
    ask("atlas", (j) => j.totals.pins),
    ask("stats", (j) => j.evidence.age.pins),
    ask("proofs", (j) => j.pins.claims),
    ask("readiness", (j) => sum(j.capabilities, (c) => c.pins)),
    ask("check all", (j) => sum(j.parts, (p) => p.claims)),
    findings("pins", (all) => all.length),
    kernel("summary", (r) => r.pins),
    kernel("pins", (r) => r.total),
    sql(`select count(*) n from ${PIN_SQL}`),
  ],
  "pins that hold": [
    ask("readiness", (j) => sum(j.capabilities, (c) => c.pins - c.failing - c.unknown)),
    ask("check all", (j) => sum(j.parts, (p) => p.held)),
    findings("pins", (all) => all.filter((p) => p.holds).length),
    sql(`select count(*) n from ${PIN_SQL} where holds = 1`),
  ],
  "pins that do not hold": [
    ask("stats", (j) => j.evidence.gone.count),
    ask("readiness", (j) => sum(j.capabilities, (c) => c.failing)),
    ask("check all", (j) => sum(j.parts, (p) => p.broke.length)),
    findings("pins", (all) => all.filter((p) => !p.holds).length),
    sql(`select count(*) n from ${PIN_SQL} where holds = 0`),
  ],
  "capabilities with a pin": [
    ask("atlas", (j) => j.totals.pinned),
    ask("readiness", (j) => j.capabilities.filter((c: Json) => c.pins).length),
    sql("select count(distinct capability) n from pin"),
  ],
  capabilities: [
    ask("atlas", (j) => j.totals.capabilities),
    ask("readiness", (j) => j.capabilities.length),
    kernel("summary", (r) => r.capabilities),
    sql("select count(*) n from capability"),
  ],
  "capabilities by state": [
    ask("readiness", (j) => counted(Object.entries(j.counts) as [string, number][])),
    ask("readiness", (j) => tally(j.capabilities, (c) => c.state), "readiness capabilities' states"),
    ask("readiness capabilities", (j) => counted(Object.entries(j.counts) as [string, number][])),
    ask("doctor", (j) => counted(Object.entries(j.readiness.counts) as [string, number][])),
    ask("stats", (j) => counted(Object.entries(j.readiness.counts) as [string, number][])),
  ],
  "ratchets that hold": [
    findings("ratchets", (all) => all.filter((r) => r.status !== "regressed").map((r) => r.name).sort()),
    ask("stats", (j) => j.ratchets.filter((r: Json) => r.status !== "regressed").map((r: Json) => r.name).sort()),
    sql("select name from ratchet where status <> 'regressed' order by name", (r) => r.map((x) => x.name)),
  ],
  "ratchets that slipped": [
    findings("ratchets", (all) => all.filter((r) => r.status === "regressed").map((r) => r.name).sort()),
    ask("stats", (j) => j.ratchets.filter((r: Json) => r.status === "regressed").map((r: Json) => r.name).sort()),
    ask("readiness", (j) => [...j.debt.slipped].sort()),
    ask("doctor", (j) => [...j.readiness.debt.slipped].sort()),
    sql("select name from ratchet where status = 'regressed' order by name", (r) => r.map((x) => x.name)),
  ],
  "mission targets that hold": ["mission", "stats", "readiness", "attention", "news", "mission path"].map((c) =>
    ask(c, (j) => (c === "mission path" ? j.holding : c === "news" ? j.mission.view.holding : j.mission.holding)),
  ),
  "mission targets that do not": [
    ask("mission", (j) => j.mission.targets.filter((t: Json) => t.outcome !== "holds").map((t: Json) => t.requirement).sort()),
    ask("mission path", (j) => j.path.map((t: Json) => t.requirement).sort()),
  ],
  "sprint items done": [
    ask("sprint", (j) => sum(j.progress, (p) => p.done)),
    ask("sprint retro", (j) => j.report.plan.done.length),
    kernel("sprint", (r) => sum(r.sprint.streams, (p) => p.done)),
  ],
  "sprint items left open": [
    ask("sprint", (j) => j.progress.flatMap((p: Json) => p.open).sort()),
    ask("sprint retro", (j) => [...j.report.plan.carried].sort()),
    kernel("sprint", (r) => r.sprint.streams.flatMap((p: Json) => p.open).sort()),
  ],
  "sprint items held": [
    ask("sprint", (j) => j.progress.flatMap((p: Json) => p.held).sort()),
    ask("sprint retro", (j) => j.report.plan.left.map((x: Json) => x.id).sort()),
  ],
  "the next item": [
    ask("stats", (j) => j.next[0].id),
    ask("punchlist", (j) => j.rows[0].item.id),
    // next names each item once: the first it shows.
    ask("next", (j) => j.options.find((o: Json) => o.command.startsWith("hs register show ")).command.split(" ").at(-1)),
    ask("attention", (j) => /[A-Z]+-\d+/.exec(j.briefing.next.says)![0]),
  ],
  "questions waiting for a ruling": [
    ask("decide", (j) => j.questions.length),
    ask("stats", (j) => j.decisions.waiting),
    ask("news", (j) => j.decision.count),
    // The feed names a few and counts the rest.
    ask("attention", (j) => sum(j.needs, (x) => (x.says.startsWith("Decide ") ? 1 : Number(/^(\d+) more questions? needs? a ruling/.exec(x.says)?.[1] ?? 0)))),
    sql("select count(*) n from question"),
  ],
  "files changed since the trunk": [
    ask("assess", (j) => [...j.changed].sort()),
    ask("repo at-stake", (j) => j.changed.map((c: Json) => c.path).sort()),
    sql("select path from changed order by path", (r) => r.map((x) => x.path)),
  ],
  "specs the change needs run": [
    ask("assess", (j) => j.must_run),
    ask("repo at-stake", (j) => j.must_run),
  ],
  // Of every spec, whatever changed it: the same as above only where nothing but this change is out of date.
  "specs not proved": [
    ask("proofs", (j) => j.specs.filter((s: Json) => s.state !== "proved").map((s: Json) => s.spec).sort()),
    sql("select file from spec where state <> 'proved' order by file", (r) => r.map((x) => x.file)),
  ],
  "specs proved as the files are": [
    ask("proofs", (j) => j.specs.filter((s: Json) => s.state === "proved").map((s: Json) => s.spec).sort()),
    sql("select file from spec where state = 'proved' order by file", (r) => r.map((x) => x.file)),
  ],
  "CI on the trunk": [ask("attention", (j) => j.briefing.trunk.state), ask("stats attention", (j) => j.briefing.trunk.state)],
};

// ---- asked

const answers = new Map<string, Json>();
async function answer(argv: string[]) {
  if (argv[0] === "kernel") return JSON.parse((await run([process.execPath, BIN, "kernel"], {}, `{"id":1,"op":"${argv[1]}"}\n`)).out);
  const { out, err } = await run([process.execPath, BIN, ...argv]);
  if (argv[0] === "pins" || argv[0] === "ratchets") return out.trim().split("\n").map((l) => JSON.parse(l));
  if (!out.trim()) throw new Error(`hs ${argv.join(" ")} printed nothing: ${err}`);
  return JSON.parse(out);
}

beforeAll(async () => {
  await build();
  const [last, left] = [[] as string[][], [] as string[][]];
  for (const argv of new Map(Object.values(FACTS).flat().map(([argv]) => [argv.join("\0"), argv])).values()) (argv[0] === "check" ? last : left).push(argv);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let argv = left.shift(); argv; argv = left.shift()) answers.set(argv.join("\0"), await answer(argv));
  }));
  // It runs the specs, and so changes what the others say of them: asked when they have answered.
  for (const argv of last) answers.set(argv.join("\0"), await answer(argv));
}, 60_000);
afterAll(() => rmSync(top, { recursive: true, force: true }));

const value = ([argv, read]: Reader) => {
  try {
    return read(answers.get(argv.join("\0")));
  } catch (e) {
    return `not there: ${(e as Error).message}`;
  }
};
/** As one text, whatever order the keys came in. */
const text = (v: unknown) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
const name = ([argv, , as]: Reader) => as ?? argv.filter((w) => w !== "--json").join(" ");

test("reports that share a fact give it one value (NS-861)", () => {
  const differ = Object.entries(FACTS).flatMap(([fact, readers]) => {
    const said = readers.map((r) => [name(r), text(value(r))] as const);
    return new Set(said.map(([, v]) => v)).size === 1 && !said[0]![1]?.startsWith('"not there') ? [] : [`${fact}:\n${said.map(([who, v]) => `    ${who} = ${v}`).join("\n")}`];
  });
  expect(differ.join("\n")).toBe("");
});

test("the repository tells the facts apart: none is empty, and no two counts are alike", () => {
  const first = Object.entries(FACTS).map(([fact, readers]) => [fact, value(readers[0]!)] as const);
  expect(first.filter(([, v]) => !v || (typeof v === "object" && !Object.keys(v).length)).map(([f]) => f)).toEqual([]);
  const numbers = first.flatMap(([fact, v]) => (typeof v === "number" ? [[v, fact] as const] : Array.isArray(v) && /ratchets|sprint/.test(fact) ? [[v.length, fact] as const] : []));
  const alike = numbers.filter(([v], k) => numbers.findIndex(([w]) => w === v) !== k).map(([v, fact]) => `${fact} is ${v}, as is ${numbers.find(([w]) => w === v)![1]}`);
  expect(alike).toEqual([]);
});

// NS-867: the state a listing picks by is the state its rows show, and what writes picks by the row as written.
test("a register listing reads an item its initiative holds as held, and register set --where the row as written", async () => {
  const said = async (...words: string[]) => (await hs(...words)).out;
  const PARKED = ITEMS.flatMap((i) => (i.more === "parked" ? [i.id] : []));
  const rows = JSON.parse(await said("register", "--state", "held", "--capability", "door", "--json")).items;
  expect(rows.map((i: Json) => [i.id, i.state])).toEqual(PARKED.map((id) => [id, "held"]));
  const lines = (await said("register", "--where", "state = held and capability = door")).trim().split("\n");
  expect(lines.slice(0, -1).map((l) => l.split(/\s+/)[3])).toEqual(PARKED.map(() => "held"));
  expect(await said("register", "--state", "open", "--capability", "door")).toBe("0 items\n");
  const kernel = await run([process.execPath, BIN, "kernel"], {}, `${JSON.stringify({ id: 1, op: "items", args: { state: "held", capability: "door" } })}\n`);
  expect(JSON.parse(kernel.out).result.items.map((i: Json) => [i.id, i.state])).toEqual(PARKED.map((id) => [id, "held"]));
  const planned = JSON.parse(`[${(await said("register", "set", "--where", "state = open and capability = door", "--pri", "P1", "--json")).trim().split("\n").join(",")}]`);
  expect(planned.map((p: Json) => p.id)).toEqual(PARKED);
}, 60_000);

// How whole an answer is is a fact too: with a register file gone, each report that reads the register says which one.
const PARTIAL = ["stats", "atlas", "epics", "kanban", "streams", "sprint", "sprint streams", "sprint retro", "readiness", "readiness capabilities", "punchlist", "mission", "mission path", "news", "next", "attention", "doctor", "decide", "register", "register --by state", "tidy"];

test("a register file that is gone is named by every report that reads the register (NS-854)", async () => {
  rmSync(join(root, "docs/later.md"));
  const silent: string[] = [];
  const left = [...PARTIAL];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let command = left.shift(); command; command = left.shift()) {
      // Twice: a kept answer is not one that stops saying it.
      for (const time of ["first", "again"])
        if (!(await answer([...command.split(" "), "--json"])).hs.gaps?.join().includes("docs/later.md")) silent.push(`${command} (${time})`);
    }
  }));
  const coverage = (await answer(["facts", "query", "select count(*) n from item", "--json"])).coverage;
  if (!coverage.some((c: Json) => c.missing && c.says.includes("docs/later.md"))) silent.push("facts query");
  expect(silent).toEqual([]);
}, 60_000);
