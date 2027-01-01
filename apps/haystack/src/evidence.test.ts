import { collecting } from "./observation.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { renderComment } from "./ci.ts";
import { judgeTrace, outcomeOf, reasons, tally, when } from "./evidence.ts";
import { verify } from "./verify.ts";
import type { RunContext } from "./run-context.ts";
import { runGate } from "./gate.ts";
import { loadHandlers } from "./handlers.ts";
import { read as readLedger } from "./ledger.ts";

loadHandlers(); // gate and verify are run by name through execute()

// NS-296: one evidence envelope. Execution (ran, reused, could not run), evidence (what was observed, from where,
// at which revision) and the verdict (holds, fails, unknown) are separate; "could not run" is never "false".

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-evidence-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  writeFileSync(join(root, "register.md"), "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | a thing | defect | open | P2 |\n");
  writeFileSync(join(root, "low.json"), JSON.stringify({ value: 1 }));
  writeFileSync(join(root, "high.json"), JSON.stringify({ value: 5 }));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const config = (ratchet: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ register: { sources: ["register.md"] }, pin: { truth: { command: "true", description: "always" } }, ratchet, ...extra }) as unknown as HaystackConfig;
const ctx = (c: HaystackConfig): RunContext => collecting<RunContext>({ root, runner: "test", revision: "abc1234", config: c });

test("verify: a ratchet that cannot run is unknown, one that regressed fails, and the failures are the verdicts' own words", async () => {
  const broken = await verify(ctx(config({ broken: { command: "exit 3", compare: "nonincreasing", baseline: "low.json" } })));
  const ratchets = broken.evidence.verdicts.find((v) => v.rule === "ratchets")!;
  expect(ratchets.outcome).toBe("unknown");
  expect(outcomeOf(broken.evidence.verdicts)).toBe("unknown");
  const seen = broken.evidence.observations.find((o) => o.id === "ratchet:broken")!;
  expect([seen.execution, when(broken.evidence, seen).revision, seen.sources]).toEqual(["error", "abc1234", ["exit 3", "low.json"]]);
  expect(broken.failures).toEqual(reasons(broken.evidence));
  expect(broken.failures[0]).toStartWith("ratchet: broken could not be measured");

  const worse = await verify(ctx(config({ worse: { command: "echo 9", compare: "nonincreasing", baseline: "low.json" } })));
  expect(worse.evidence.verdicts.find((v) => v.rule === "ratchets")!.outcome).toBe("fails");
  expect(worse.failures).toEqual(["ratchet: worse regressed 1 → 9 (nonincreasing)"]);

  const fine = await verify(ctx(config({ fine: { command: "echo 3", compare: "nonincreasing", baseline: "high.json" } })));
  expect(outcomeOf(fine.evidence.verdicts)).toBe("holds");
  expect(fine.evidence.verdicts.map((v) => v.rule)).toEqual(["register", "pins", "ratchets", "boundaries"]);
  // The pin's observation names where it came from: its command.
  expect(fine.evidence.observations.find((o) => o.id === "pin:truth")).toMatchObject({ value: true, execution: "ran", sources: ["true"] });
});

test("a gate's requirements are verdicts citing their observations; a receipt keeps the outcome, stats says unknown", async () => {
  const c = config({ broken: { command: "exit 3", compare: "nonincreasing", baseline: "low.json" } }, { gate: { ship: { requires: ["pins", "ratchets"] } } });
  const g = await runGate(ctx(c), "ship");
  expect(g.passed).toBe(false);
  expect(g.evidence.verdicts.map((v) => `${v.rule} ${v.outcome}`)).toEqual(["pins holds", "ratchets unknown"]);
  expect(g.evidence.verdicts[1]!.evidence).toEqual(["ratchet:broken"]);
  expect(g.requirements[1]!.outcome).toBe("unknown");

  const { execute } = await import("./execute.ts");
  await execute(ctx(c), { run: "e1", capability: "verify" }, () => {});
  const entry = readLedger(root).at(-1)!;
  expect(entry.digest.evidence).toMatchObject({ outcome: "unknown", unknown: 1, errors: 1 });
  const { stats, render: renderStats } = await import("./stats.ts");
  const text = renderStats(await stats(ctx(c), {}));
  expect(text).toMatch(/\? verify\s+unknown/);
});

test("the CI comment reads the envelope: an unmeasured ratchet is '?', and the tally says what was run", () => {
  const report = {
    base: "abcdef0123",
    changed: ["a.ts"],
    pins: [{ name: "p.one", capability: "p", claim: "it works", holds: true, detail: [] }],
    ratchets: [{ name: "tests", status: "error" as const, compare: "nondecreasing", detail: "exited 1" }],
    items: [],
  };
  const md = renderComment(report);
  expect(md).toContain("### ? Haystack");
  expect(md).toContain("| ? | `tests` |");
  expect(md).toContain("1 verdicts hold · 0 fail · 1 unknown — over 2 observations, 0 reused, 1 not run");
  expect(tally({ schema: 1, revision: "x", created: "", observations: [], verdicts: [] }).holds).toBe(0);
});

test("failure classes: the product, a broken check and a refusing sandbox are told apart, each with its next command (NS-324)", async () => {
  const { causeOf } = await import("./evidence.ts");
  expect(["provider specs exited 2: x", "timed out after 5s", "refused by the sandbox (operation not permitted), not a failing test", "killed by SIGTERM, not a failing test", "refused: no grant for repo:deploy"].map(causeOf)).toEqual([
    "broke",
    "broke",
    "refused",
    "cancelled",
    "unauthorized",
  ]);
  const c = {
    ...config({ broken: { command: "exit 3", compare: "nonincreasing", baseline: "low.json" }, worse: { command: "echo 9", compare: "nonincreasing", baseline: "low.json" } }),
    pin: { sandboxed: { command: "echo 'diff: Operation not permitted' >&2; exit 1" } },
  } as unknown as HaystackConfig;
  const v = await verify(ctx(c));
  const by = Object.fromEntries(v.evidence.verdicts.map((x) => [x.rule, x]));
  // One verdict, two causes: a ratchet regressed (the product) and one could not run (the check broke).
  expect(by.ratchets).toMatchObject({ outcome: "fails", causes: ["product", "broke"], next: ["hs ratchets broken --run --fresh", "hs ratchets worse --run"] });
  // The sandbox said no: no verdict on the product, and the cause says so.
  expect(by.pins).toMatchObject({ outcome: "unknown", causes: ["refused"], next: ["hs pins sandboxed --run --fresh"] });
  expect(v.next).toEqual(["hs pins sandboxed --run --fresh", "hs ratchets broken --run --fresh", "hs ratchets worse --run"]);
  expect(by.register!.next).toBeUndefined();
  // The CI comment ends with the same next commands.
  const md = renderComment({ base: "abcdef0", changed: [], pins: [], items: [], ratchets: [{ name: "tests", status: "regressed", compare: "nondecreasing", reading: 1, baseline: 2 }] });
  expect(md).toContain("**Next:** `hs ratchets tests --run`");
});

test("the CI comment names changed code no promise's proof reaches (NS-321)", () => {
  const md = renderComment({ base: "abcdef0", changed: ["src/recovery.ts"], pins: [], ratchets: [], items: [], unclaimed: ["src/recovery.ts"] });
  expect(md).toContain("**Changed, and no promise's proof imports or reads it** (1)");
  expect(md).toContain("- `src/recovery.ts`");
});

test("a failing check says why in its own stderr, not a tail buried under stdout (NS-153)", async () => {
  const c = { ...config({}), pin: { noisy: { command: "seq 1 30; echo 'diff: Operation timed out reading fixtures' >&2; exit 1" } } } as unknown as HaystackConfig;
  const v = await verify(ctx(c));
  expect(v.failures.some((f) => f.includes("noisy does not hold"))).toBe(true);
  const { checkPins } = await import("./pin-checks.ts");
  const [pin] = await checkPins(ctx(c), "noisy");
  expect(pin!.detail).toEqual(["diff: Operation timed out reading fixtures"]);
});

test("a fail-fast gate's receipt reads as hold, fail and not run in the CI tally, hs stats and attention; earlier evidence is labelled prior (NS-368)", async () => {
  const c = config({}, {
    support: { first: { command: "true" }, second: { command: `test -f ${root}/fixed` }, third: { command: "true" } },
    gate: { fast: { mode: "fail-fast", requires: ["repo:first", "repo:second", "repo:third"] } },
  });
  const { execute } = await import("./execute.ts");
  writeFileSync(join(root, "fixed"), "");
  await execute(ctx(c), { run: "g1", capability: "gate", inputs: { name: "fast" } }, () => {});
  rmSync(join(root, "fixed"));
  await new Promise((r) => setTimeout(r, 5));
  // About fail-fast receipts, not run order: before each fail-fast run, forget the times earlier runs recorded, so the
  // tasks run as declared (NS-525 reorders by them; under load, a few ms of noise between `true` and `test -f` decides).
  const forget = () => rmSync(join(root, ".git", "haystack", "durations.json"), { force: true });
  forget();
  await execute(ctx(c), { run: "g2", capability: "gate", inputs: { name: "fast" } }, () => {});

  forget();
  const g = await runGate(ctx(c), "fast");
  expect(g.evidence.verdicts.map((v) => `${v.rule} ${v.outcome}`)).toEqual(["repo:first holds", "repo:second fails", "repo:third unknown"]);
  // The CI comment's tally: not run is its own count, not folded into unknown, fail or hold.
  const { renderTally } = await import("./ci.ts");
  expect(renderTally(g.evidence)).toContain("1 verdicts hold · 1 fail · 0 unknown · 1 not run");
  expect(tally(g.evidence)).toMatchObject({ holds: 1, fails: 1, unknown: 1, notRun: 1 });
  // Collect mode's wording is unchanged: no "not run" verdicts.
  expect(renderTally({ ...g.evidence, verdicts: g.evidence.verdicts.slice(0, 2) })).toContain("1 verdicts hold · 1 fail · 0 unknown — over");

  const { stats, render: renderStats } = await import("./stats.ts");
  const s = await stats(ctx(c), {});
  const gate = s.gates.find((x) => x.capability === "gate")!;
  expect(gate.counts).toEqual({ holds: 1, fails: 1, unknown: 0, notRun: 1 });
  expect(gate.notRun).toMatchObject([{ rule: "repo:third", why: "blocked by repo:second", prior: { outcome: "holds", revision: "abc1234" } }]);
  const text = renderStats(s);
  expect(text).toContain("1 hold · 1 fail · 0 unknown · 1 not run");
  expect(text).toMatch(/not run: repo:third \(blocked by repo:second\); prior, not this run: holds at abc1234/);

  const { attention } = await import("./attention.ts");
  const says = attention({ verify: { status: "failed", outcome: "fails", revision: "abc1234", at: new Date().toISOString(), behind_head: false, detail: ["repo:second: x"], counts: gate.counts }, stopTheLine: [], decisions: [], constraints: [], now: new Date() }).needs[0]!.says;
  expect(says).toContain("[1 hold · 1 fail · 0 unknown · 1 not run]");
});

test("one outcome table maps outcome and cause to receipt status, exit code, CI word and kernel answer (NS-393)", async () => {
  const { outcomeRow } = await import("./evidence.ts");
  expect(outcomeRow("holds")).toEqual({ status: "passed", exit: 0, ci: "holds", kernel: "holds" });
  expect(outcomeRow("fails", ["product"])).toEqual({ status: "failed", exit: 1, ci: "fails", kernel: "fails" });
  expect(outcomeRow("unknown", ["broke"])).toEqual({ status: "unknown", exit: 1, ci: "unknown", kernel: "unknown" });
  expect(outcomeRow("unknown", ["config"])).toEqual({ status: "unknown", exit: 1, ci: "misconfigured", kernel: "unknown" });
  expect(outcomeRow("unknown", ["blocked"])).toEqual({ status: "unknown", exit: 1, ci: "not run", kernel: "unknown" });
});

test("a register rule cites the register it was judged over, whichever way it goes, and every id it cites is there (NS-695)", async () => {
  const rows = (...r: string[]) => writeFileSync(join(root, "register.md"), ["| id | what | kind | state | pri |", "| --- | --- | --- | --- | --- |", ...r, ""].join("\n"));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
  const cfg = config({}, { register: { sources: ["register.md", "never.md"] }, gate: { g: { requires: ["register: no open P0", "register: no open P2"] } } });
  const judged = async () => {
    const e = (await runGate(ctx(cfg), "g")).evidence!;
    const ids = new Set(e.observations.map((o) => o.id));
    expect(e.verdicts.every((v) => v.evidence.length > 0 && v.evidence.every((id) => ids.has(id)))).toBe(true);
    const seen = e.observations.filter((o) => o.id === "register");
    expect(seen).toHaveLength(1); // one read, cited by every rule over it
    return { verdicts: e.verdicts.map((v) => [v.outcome, v.witnesses]), seen: seen[0]!.value as { items: number; coverage: string; faults?: string[]; sources: { source: string; read: string }[] } };
  };
  // Holds over a register wholly read; fails with the items that show it.
  const some = await judged();
  expect(some.verdicts).toEqual([["holds", undefined], ["fails", ["X-1"]]]);
  expect(some.seen).toMatchObject({ items: 1, coverage: "whole", sources: [{ source: "register.md", items: 1, read: "whole" }, { source: "never.md", items: 0, read: "never written" }] });
  // An empty register read whole is no fault.
  rows();
  const none = await judged();
  expect([none.verdicts, none.seen.items, none.seen.coverage]).toEqual([[["holds", undefined], ["holds", undefined]], 0, "whole"]);
  // Unknown over one that could not be wholly read, and the observation says which part.
  rows("| X-1 | a thing | defect | open | P2 |");
  git("add", "register.md");
  git("commit", "-qm", "register");
  rmSync(join(root, "register.md"));
  const lost = await judged();
  expect(lost.verdicts).toEqual([["unknown", undefined], ["unknown", undefined]]);
  expect(lost.seen).toMatchObject({ coverage: "partial" });
  expect(lost.seen.sources[0]).toMatchObject({ source: "register.md", read: "not read", why: "missing" });
});

test("a support task that ran is cited, whether it passed or failed (NS-695)", async () => {
  const cfg = config({}, { support: { ok: { command: "true" }, bad: { command: "exit 3" } }, gate: { g: { requires: ["repo:ok", "repo:bad"] } } });
  const e = (await runGate(ctx(cfg), "g")).evidence!;
  expect(e.verdicts.map((v) => [v.outcome, v.evidence])).toEqual([["holds", ["repo:ok"]], ["fails", ["repo:bad"]]]);
  expect(e.observations.find((o) => o.id === "repo:bad")).toMatchObject({ execution: "ran", value: { status: "failed", exit_code: 3 }, receipt: expect.any(String) });
});

test("a fail-fast gate is judged again from its trace: refusal first is unknown, failure first is failed (NS-699)", async () => {
  // A ratchet no run has measured is unknown; the task fails. Collect sees both; fail-fast sees only the first to run.
  const cfg = (mode: string) => config({ lost: { command: "exit 3", compare: "nonincreasing", baseline: "low.json" } }, { support: { bad: { command: "exit 1" } }, gate: { g: { mode, requires: ["ratchets", "repo:bad"] } } });
  const run = async (mode: string, order: number[]) => {
    const g = await runGate(ctx(cfg(mode)), "g", { order });
    const e = JSON.parse(JSON.stringify(g.evidence!)) as NonNullable<typeof g.evidence>; // as a receipt carries it
    const again = judgeTrace(e.verdicts.length, e.trace!);
    // Nothing is run: the trace alone gives the same outcomes, the same blockers and the same answer.
    expect(again.requirements.map((r) => r.outcome)).toEqual(e.verdicts.map((v) => v.outcome));
    expect(again.requirements.map((r) => (r.blockedBy === undefined ? undefined : e.verdicts[r.blockedBy]!.rule))).toEqual(g.requirements.map((r) => r.blockedBy));
    expect(again.outcome).toBe(outcomeOf(e.verdicts));
    return [again.outcome, e.trace!.ran.map((r) => r.position)];
  };
  expect(await run("fail-fast", [0, 1])).toEqual(["unknown", [0]]);
  expect(await run("fail-fast", [1, 0])).toEqual(["fails", [1]]);
  expect(await run("collect", [0, 1])).toEqual(["fails", [0, 1]]);
  expect(await run("collect", [1, 0])).toEqual(["fails", [1, 0]]);
});

test("a trace that could not have happened is refused, not judged (NS-699)", () => {
  const step = (position: number, outcome: "holds" | "fails" | "unknown") => ({ position, outcome });
  // The same requirement written twice is two positions.
  expect(judgeTrace(2, { mode: "fail-fast", ran: [step(1, "fails")] }).requirements).toEqual([{ position: 0, outcome: "unknown", blockedBy: 1 }, { position: 1, outcome: "fails" }]);
  expect(() => judgeTrace(2, { mode: "fail-fast", ran: [step(0, "fails"), step(1, "holds")] })).toThrow("runs on after requirement 1");
  expect(() => judgeTrace(2, { mode: "collect", ran: [step(0, "holds")] })).toThrow("requirement 2 was not run");
  expect(() => judgeTrace(1, { mode: "collect", ran: [step(0, "holds"), step(0, "holds")] })).toThrow("twice");
});

test("what is unknown always says its cause, also where nothing was seen (NS-1145)", async () => {
  const { pinsVerdict } = await import("./pin-verdict.ts");
  const { ratchetsVerdict } = await import("./ratchet-verdict.ts");
  const pins = (ps: Parameters<typeof pinsVerdict>[1], ran: boolean, unread: string[] = []) => pinsVerdict("pins", ps, "r", "t", "", ran, unread).verdict;
  const held = { name: "a", holds: true, detail: [], proof: "reference" as const };
  const ratchet = (over: object) => ratchetsVerdict("ratchets", [{ name: "n", compare: "nonincreasing", status: "error", ...over } as never], {} as never, "r", "t").verdict;
  const said = [pins([], true), pins([held], false, ["docs/atlas.md:3: pin is not nested"]), pins([held], true), pins([{ ...held, stale: "other files" }], true), pins([{ ...held, holds: false, error: "timed out after 5s" }], false), ratchet({}), ratchet({ later: true })];
  expect(said.map((v) => [v.outcome, v.causes])).toEqual([["unknown", ["never run"]], ["unknown", ["config"]], ["unknown", ["never run"]], ["unknown", ["stale"]], ["unknown", ["broke"]], ["unknown", ["broke"]], ["unknown", ["never run"]]]);
});
