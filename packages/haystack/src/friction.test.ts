import { expect, test } from "bun:test";
import { frictionReport, parseHandoff } from "./friction.ts";
import type { Note } from "./notes.ts";

const note = (author: string, text: string): Note => ({ line: 1, at: "2026-12-01T15:19:04Z", author, text });

const notes = [
  note("joe", "Handoff (keen-bear, agent:local, NS-88): dispatched from the register entry alone, it gave up after exploring; re-briefed with files, lines and the exact rule."),
  note("joe", "Handoff (keen-bear, NS-88): stopped after planning, with no edits; one 'continue' nudge produced a correct edit."),
  note("joe", "Handoff (keen-bear, NS-88): claimed 'I've added the check' with an empty diff; its test was a script ending in process.exit, rewritten by hand."),
  note("joe", "Handoff (earnest-butterfly, NS-104, correct): the director decided."),
  note("earnest-butterfly", "`bun bin/haystack verify` needed approval the agent could not get. (job 94)"),
  note("claude", "Handoff: I broke the ladder myself."),
];

test("handoff friction: each time a person stepped in is counted per agent, task kind and handoff kind, apart from agent friction (NS-122)", () => {
  const r = frictionReport(notes, { "NS-88": "defect", "NS-104": "requirement" });
  expect(r.handoffs.map((h) => h.kind)).toEqual(["re-brief", "nudge", "rewrite", "correct"]);
  expect(r.byAgent).toEqual({ "keen-bear": 3, "earnest-butterfly": 1 });
  expect(r.byTask).toEqual({ defect: 3, requirement: 1 });
  expect(r.byKind).toEqual({ nudge: 1, "re-brief": 1, correct: 1, rewrite: 1 });
  // An agent's own complaint, or an agent handing work back, is not a person stepping in.
  expect(r.agentFriction).toBe(2);
});

test("a handoff without a known item still counts, under task kind 'unknown'; one that names no agent does not", () => {
  expect(parseHandoff(note("joe", "Handoff (agent:codex): nudged it twice"))).toMatchObject({ agent: "agent:codex", task: "unknown", kind: "nudge" });
  expect(parseHandoff(note("joe", "Handoff (NS-9): who?"))).toBeUndefined();
});
