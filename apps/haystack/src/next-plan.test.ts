// NS-531: hs next knows an adopter's declared plan (a slice's live defects, queues with owners and caps) and, with none
// declared, answers as it always did.
import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parsePlan, planPicks } from "./next-plan.ts";

const CLI = join(import.meta.dir, "cli.ts");
const EXAMPLE = join(import.meta.dir, "../../../examples/plan/kyrie-plan.ts");
let root: string;

const write = (p: string, t: string) => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), t);
};
const git = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, stdout: "pipe", stderr: "pipe" });
const hs = (...args: string[]) => {
  const p = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const options = () => (JSON.parse(hs("next", "--json").out) as { options: { intent: string; command: string; why: string }[] }).options;
const commit = () => {
  git(root, "add", "-A");
  git(root, "commit", "-qm", "fixture");
};

const REGISTER = [
  "| id | what | kind | state | pri | owner |",
  "|---|---|---|---|---|---|",
  "| R-1 | choose a name | feature | open | P2 | human |",
  "| R-2 | the crash on save | defect | open | P1 | |",
  "| R-3 | the crash on load | defect | open | P0 | |",
  "| R-4 | a later wish | feature | open | P2 | |",
  "| R-5 | a defect outside the slice | defect | open | P1 | |",
  "| R-6 | topo builder | requirement | open | P2 | |",
  "| R-7 | told builder | requirement | open | P2 | |",
  "| R-8 | already done | requirement | closed | P2 | |",
].join("\n");

const PLAN = {
  slice: { name: "first hour", members: ["R-2", "R-3", "R-4", "R-8"], gate: { pri: ["P0", "P1"], kinds: ["defect"] } },
  queues: [{ name: "blockers", limit: 2, entries: [{ id: "R-8", owner: "nobody" }, { id: "R-6", owner: "Game", accept: "no page over four rows" }, { id: "R-7", owner: "Instruments", accept: "every change told" }] }],
  recent: ["R-4"],
};

const withPlan = (plan: object | string = PLAN, extra = "") => {
  write("plan.json", typeof plan === "string" ? plan : JSON.stringify(plan));
  write(".haystack", `[register]\nsources = ["docs/register.md"]\n\n[plan]\ncommand = "cat plan.json"\ninputs = ["plan.json"]\n${extra}`);
  commit();
};

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-next-plan-")));
  write(".haystack", `[register]\nsources = ["docs/register.md"]\n`);
  write("docs/register.md", REGISTER);
  git(root, "init", "-q", "-b", "main");
  commit();
});

test("a slice defect comes first, P0 before P1, saying which rule picked it; decide is after it", () => {
  withPlan();
  const o = options();
  expect(o[0]).toMatchObject({ intent: "plan", command: "hs register show R-3" });
  expect(o[0]!.why).toContain("in the slice first hour: 2 live P0/P1 defects");
  expect(o.findIndex((x) => x.intent === "plan")).toBeLessThan(o.findIndex((x) => x.intent === "decide"));
  expect(o.find((x) => x.intent === "decide")!.why).toContain("1 question needs a ruling");
  expect(o.length).toBeLessThanOrEqual(4);
  expect(hs("next").out).toMatch(/^ {2}plan {4}hs register show R-3 {2,}in the slice first hour: 2 live P0\/P1 defects/);
});

test("a defect outside the slice does not count; with the slice's defects closed, the queue's first open entry is offered with owner, acceptance and the full-queue line", () => {
  write("docs/register.md", REGISTER.replace("| R-2 | the crash on save | defect | open", "| R-2 | the crash on save | defect | closed").replace("| R-3 | the crash on load | defect | open", "| R-3 | the crash on load | defect | closed"));
  withPlan();
  const o = options();
  expect(o[0]).toMatchObject({ intent: "plan", command: "hs register show R-6" });
  expect(o[0]!.why).toContain("in queue blockers: owner Game; done when no page over four rows");
  // R-8 is closed, so two of its three entries are open: 2/2 is full.
  expect(o[0]!.why).toContain("queue blockers is full (2/2): finish one before adding");
});

test("a queue under its limit does not say it is full; recent ids come after the queues", () => {
  write("docs/register.md", REGISTER.replace("| R-2 | the crash on save | defect | open", "| R-2 | the crash on save | defect | closed").replace("| R-3 | the crash on load | defect | open", "| R-3 | the crash on load | defect | closed"));
  withPlan({ ...PLAN, queues: [{ ...PLAN.queues[0], limit: 5 }] });
  expect(options()[0]!.why).not.toContain("is full");
  withPlan({ queues: [{ name: "q", entries: [{ id: "R-8" }] }], recent: ["R-4"] });
  const o = options()[0]!;
  expect(o.command).toBe("hs register show R-4");
  expect(o.why).toContain("named by a recent ask");
});

test("no [plan]: no plan step; the open P0 is the fix (NS-831), then a decision, then the next work", () => {
  const o = options();
  expect(o.map((x) => x.intent)).toEqual(["fix", "decide", "learn"]);
  expect(o[0]).toMatchObject({ command: "hs register show R-3", why: "P0 defect, open: the crash on load" });
  expect(hs("next").out).toMatch(/\n {2}decide {2}hs decide {2,}1 question needs a ruling: choose a name\n {2}learn /);
  expect(hs("next").err).toBe("");
});

test("a plan command that fails is one line on stderr and today's ranking", () => {
  withPlan(PLAN);
  write(".haystack", `[register]\nsources = ["docs/register.md"]\n\n[plan]\ncommand = "sh -c 'echo boom >&2; exit 3'"\n`);
  commit();
  const r = hs("next");
  expect(r.code).toBe(0);
  expect(r.err.trim().split("\n")).toHaveLength(1);
  expect(r.err).toContain("hs: plan command failed (exited 3: boom): showing today's ranking");
  expect(r.out).toContain("hs decide");
  expect(options().some((x) => x.intent === "plan")).toBe(false);
});

test("output that is not a plan is the same one line", () => {
  withPlan("not json");
  const r = hs("next");
  expect(r.err).toContain("plan command failed (it did not print JSON): showing today's ranking");
  expect(r.out).toContain("hs decide");
});

test("an unchanged plan is not run again", () => {
  const log = join(root, "..", `hs-next-plan-runs-${Date.now()}.log`);
  write("plan.json", JSON.stringify(PLAN));
  write(".haystack", `[register]\nsources = ["docs/register.md"]\n\n[plan]\ncommand = "echo ran >> ${log}; cat plan.json"\ninputs = ["plan.json"]\n`);
  commit();
  hs("next");
  hs("next");
  expect(Bun.file(log).size).toBe(4);
  write("plan.json", JSON.stringify({ ...PLAN, recent: [] }));
  hs("next");
  expect(Bun.file(log).size).toBe(8);
});

test("parsePlan and planPicks: the gate defaults to P0/P1 defects, and bad shapes name the first fault", () => {
  expect(parsePlan("[]")).toContain("not a JSON object");
  expect(parsePlan('{"slice":{"name":"x"}}')).toContain("members");
  expect(parsePlan('{"queues":[{"name":"q"}]}')).toContain("entries");
  const v = parsePlan('{"slice":{"name":"s","members":["A"]}}');
  expect(typeof v).toBe("object");
  const item = (id: string, kind: string, pri: string) => ({ id, what: id, kind, state: "open", pri, needs: [] }) as never;
  expect(planPicks(v as never, [item("A", "defect", "P1"), item("B", "defect", "P1")]).map((p) => p.id)).toEqual(["A"]);
  expect(planPicks(v as never, [item("A", "feature", "P1")])).toEqual([]);
});

test("the Kyrie example maps planning.json to the plan, queues in file order with limits, and ranks by what each blocks", () => {
  write(
    "planning.json",
    JSON.stringify({
      about: "x",
      slice: { name: "the supported first hour", members: ["R-2", "R-3"], outside: { "R-5": "later" } },
      active: { limits: { blockers: 2, platform: 1 }, blockers: [{ id: "R-6", owner: "Game", accept: "a" }, { id: "R-7", owner: "Instruments", accept: "b" }], platform: [{ id: "R-4", owner: "P", accept: "c" }] },
    }),
  );
  write("kinds.json", JSON.stringify({ rows: {}, blockedBy: { "R-1": "R-7", "R-5": "R-7", "R-4": "R-6" } }));
  const run = (...a: string[]) => JSON.parse(Bun.spawnSync(["bun", EXAMPLE, ...a], { cwd: root, stdout: "pipe" }).stdout.toString());
  const plain = run("planning.json");
  expect(plain.slice).toEqual({ name: "the supported first hour", members: ["R-2", "R-3"], gate: { pri: ["P0", "P1"], kinds: ["defect"] } });
  expect(plain.queues.map((q: { name: string; limit: number; entries: { id: string }[] }) => [q.name, q.limit, q.entries.map((e) => e.id)])).toEqual([["blockers", 2, ["R-6", "R-7"]], ["platform", 1, ["R-4"]]]);
  expect(plain.queues[0].entries[0]).toEqual({ id: "R-6", owner: "Game", accept: "a" });
  expect(run("planning.json", "--kinds", "kinds.json").queues[0].entries.map((e: { id: string }) => e.id)).toEqual(["R-7", "R-6"]);
  // And hs next reads it end to end.
  write(".haystack", `[register]\nsources = ["docs/register.md"]\n\n[plan]\ncommand = "bun ${EXAMPLE} planning.json"\ninputs = ["planning.json"]\n`);
  commit();
  expect(options()[0]).toMatchObject({ intent: "plan", command: "hs register show R-3" });
  const missing = Bun.spawnSync(["bun", EXAMPLE, "nope.json"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  expect(missing.exitCode).toBe(1);
  expect(missing.stderr.toString()).toContain("cannot read nope.json");
});

// NS-571: Kyrie's lead (issue #10): urgent defects displace the queue, blockers rank by rows unblocked, asks are direction.
const row = (id: string, what: string, kind = "requirement", pri = "P2", needs: string[] = []) => ({ id, what, kind, state: "open", pri, needs }) as never;
const view = (o: object) => parsePlan(JSON.stringify(o)) as never;

test("NS-571: with no [plan] urgent, only a live P0 defect outside the slice displaces a queue entry", () => {
  const items = [row("Q-1", "queued"), row("D-1", "page shows a blank row", "defect", "P1"), row("D-2", "crash", "defect", "P0")];
  const picks = planPicks(view({ queues: [{ name: "q", entries: [{ id: "Q-1" }] }] }), items);
  expect(picks.map((p) => p.id)).toEqual(["D-2", "Q-1"]);
  expect(picks[0]!.why).toContain("displaces the queue (P0)");
});

test("NS-571: a configured phrase makes a defect urgent, matched case-insensitively and named; an unconfigured one is not", () => {
  const items = [row("Q-1", "queued"), row("D-1", "page shows a Blank Row", "defect", "P1"), row("D-2", "a softlock", "defect", "P1")];
  const picks = planPicks(view({ queues: [{ name: "q", entries: [{ id: "Q-1" }] }] }), items, ["blank row"]);
  expect(picks.map((p) => p.id)).toEqual(["D-1", "Q-1"]);
  expect(picks[0]!.why).toContain("(blank row)");
});

test("NS-571: lint rejects a [plan] urgent that is not a list of non-empty phrases", () => {
  write(".haystack", `[register]\nsources = ["docs/register.md"]\n\n[plan]\nurgent = ["ok", " "]\n`);
  expect(hs("lint", "--json").out).toContain("plan-urgent");
});

test("NS-571: a queue's blocker that unblocks the most open rows comes first, and says how many", () => {
  const items = [row("B-1", "one"), row("B-2", "two"), row("X-1", "x", "requirement", "P2", ["B-2"]), row("X-2", "y", "requirement", "P2", ["B-2"]), row("X-3", "z", "requirement", "P2", ["B-1"])];
  const picks = planPicks(view({ queues: [{ name: "q", entries: [{ id: "B-1" }, { id: "B-2" }] }] }), items);
  expect(picks.map((p) => p.id)).toEqual(["B-2", "B-1"]);
  expect(picks[0]!.why).toContain("unblocks 2 open rows");
  expect(picks[1]!.why).toContain("unblocks 1 open row");
});

test("NS-571: rows filed from recent asks follow the queues, newest ask first", () => {
  const items = [row("Q-1", "queued"), row("A-1", "from asks/2026-12-01-a.md"), row("A-2", "from asks/2026-12-10-b.md"), row("N-1", "no ask")];
  const picks = planPicks(view({ queues: [{ name: "q", entries: [{ id: "Q-1" }] }] }), items);
  expect(picks.map((p) => p.id)).toEqual(["Q-1", "A-2", "A-1"]);
  expect(picks[1]!.why).toContain("filed from the ask of 2026-12-10, current direction");
});
