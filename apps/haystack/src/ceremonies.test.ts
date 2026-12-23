import { expect, test } from "bun:test";
import { consult, mindOf, renderFindings, type Finding } from "./doctor.ts";
import { criticalPaths, renderPaths, sketch, type SketchClient } from "./guru.ts";
import { board, renderBoard } from "./kanban.ts";
import type { Item } from "./register.ts";
import { cycle, parseSprint, type Pick, type Stream } from "./sprint.ts";

const item = (id: string, o: Partial<Item> = {}): Item => ({ id, what: `${id} thing`, kind: "requirement", state: "open", pri: "P2", needs: [], tags: [], owner: "agent", ...o }) as unknown as Item;

test("the board: columns by state with icons, urgent first; by owner when asked", () => {
  const items = [item("A-1", { pri: "P3" }), item("A-2", { pri: "P0" }), item("A-3", { state: "closed" }), item("A-4", { state: "held", owner: "human" }), item("I-1", { kind: "initiative" })];
  const cols = board(items);
  expect(cols.map((c) => [c.title, c.cards.map((i) => i.id)])).toEqual([["open", ["A-2", "A-1"]], ["active", []], ["held", ["A-4"]], ["closed", ["A-3"]]]);
  const text = renderBoard(cols, { width: 120 });
  expect(text).toContain("○‼ A-2");
  expect(text).toContain("⏸ HELD 1");
  expect(board(items, { by: "owner" }).map((c) => c.title)).toEqual(["agent", "human"]);
});

test("the doctor answers from its findings through a local model, and only says what they say", async () => {
  const findings: Finding[] = [{ check: "P0", verdict: "fail", says: "1 open P0: X-1: stop the line", next: "hs punchlist --why" }];
  const h = { capabilities: [], counts: {}, unplaced: [], notes: [], debt: { open: [], files: [] }, share: 50 } as never;
  let sent: { messages: { role: string; content: string }[] } | undefined;
  const fake = (async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    return Response.json({ choices: [{ message: { content: "<think>hmm</think>Fix X-1 first: hs punchlist --why" } }] });
  }) as unknown as typeof fetch;
  const answer = await consult("what first?", findings, h, mindOf({} as never, {}), fake);
  expect(answer).toBe("Fix X-1 first: hs punchlist --why");
  expect(sent!.messages[0]!.content).toContain("Answer only from the findings");
  expect(sent!.messages[1]!.content).toContain("stop the line");
  expect(mindOf({ doctor: { endpoint: "http://h:1/v1", model: "m" } } as never, {})).toEqual({ endpoint: "http://h:1/v1", model: "m" });
  expect(renderFindings(findings)).toContain("1 to fix now");
});

test("the guru: the longest chain of open needs per initiative, first step first, with a person's decisions; a sketch is labelled inference", async () => {
  const items = [
    item("I-1", { kind: "initiative", what: "the season" }),
    item("A-1", { initiative: "I-1", owner: "human" }),
    item("A-2", { initiative: "I-1", needs: ["A-1"] }),
    item("A-3", { initiative: "I-1", needs: ["A-2"] }),
    item("A-4", { initiative: "I-1" }),
    item("A-5", { initiative: "I-1", needs: ["A-9"] }),
    item("A-9", { state: "closed" }),
  ];
  const [p] = criticalPaths(items);
  expect(p!.goal).toBe("I-1");
  expect(p!.chain.map((c) => c.id)).toEqual(["A-1", "A-2", "A-3"]);
  expect(p!.decisions).toEqual(["A-1"]);
  expect(renderPaths([p!])).toMatch(/▶ A-1 +P2 +person/);
  // The sketch goes through the Anthropic SDK's stream; a fake stands in, and the data travels as data.
  let body: { model?: string; thinking?: unknown; messages?: { content: string }[] } = {};
  const client: SketchClient = { messages: { stream: (b) => ((body = b as typeof body), { finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "Decide A-1 first." }] }) as never }) } };
  expect(await sketch({ project: "x", paths: [p!], readiness: {}, next: [] }, { client })).toBe("Decide A-1 first.");
  expect(body.model).toBe("claude-opus-5-5");
  expect(body.thinking).toEqual({ type: "adaptive" });
  expect(body.messages![0]!.content).toContain('"goal":"I-1"');
});

test("a cycle: what was done, what carries over first in its stream, what is left behind and why", () => {
  const streams: Stream[] = [{ name: "q", where: "kind = defect" }, { name: "p", where: "kind = requirement" }];
  const s = parseSprint("# Sprint S-3: 2026-12-01 → 2026-12-07\n\n## q — quality\n\n- [ ] **D-1** P1 defect: x\n- [ ] **D-2** P2 defect: y\n\n## p\n\n- [ ] **R-1** P2 requirement: z\n", "docs/sprints/S-3.md")!;
  const items = [item("D-1", { kind: "defect", state: "closed" }), item("D-2", { kind: "defect" }), item("R-1", { state: "held" }), item("D-3", { kind: "defect", pri: "P1" })];
  const pick = (id: string, stream: string): Pick => ({ id, what: id, pri: "P1", kind: "defect", stream, for: "agent", severity: 6, prevalence: 1, score: 6, why: ["P1 defect"] });
  const c = cycle(s, items, [pick("D-3", "q"), pick("D-2", "q")], streams, {} as never, { now: new Date("2026-12-07T12:00:00Z"), size: 2 });
  expect(c.done).toEqual(["D-1"]);
  expect(c.carried).toEqual(["D-2"]);
  expect(c.dropped).toEqual([{ id: "R-1", why: "held on purpose" }]);
  expect(c.next.id).toBe("S-4");
  expect(c.next.sprint.get("q")!.map((p) => p.id)).toEqual(["D-2", "D-3"]);
  expect(c.review).toContain("_Closed on 2026-12-07");
  // Frozen: a sprint with its review is closed, and its review is not read as a stream.
  const frozen = parseSprint(`# Sprint S-3: 2026-12-01 → 2026-12-07\n\n## q\n\n- [ ] **D-1** x\n${c.review}`, "x")!;
  expect(frozen.closed).toBe("2026-12-07");
  expect(frozen.streams.map((x) => x.name)).toEqual(["q"]);
});

test("a sprint's heading may have several words: a stream when items are under it, prose when none are", () => {
  const s = parseSprint("# Sprint S-3: 2026-12-01 → 2026-12-07\n\n## How we work\n\nprose\n\n## honest gates — said plainly\n\n- [ ] **D-1** x\n\n## empty\n", "x")!;
  expect(s.streams).toEqual([{ name: "honest gates", about: "said plainly", ids: ["D-1"] }, { name: "empty", about: undefined, ids: [] }]);
});
