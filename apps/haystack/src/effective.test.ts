import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { stopTheLineOf } from "./attention.ts";
import { effectiveOf } from "./effective.ts";
import type { RunContext } from "./run-context.ts";
import { board } from "./kanban.ts";
import { plan } from "./plan.ts";
import { heldDefects, punchlist, renderPunchlist } from "./punchlist.ts";
import { readRegister } from "./register.ts";
import { cycle, type Sprint } from "./sprint.ts";

// NS-427 (with NS-369, NS-304): one fixture, one answer to "is this held, and what does it wait on?" in every view.

const REGISTER = `| id | what | kind | state | pri | initiative | needs |
|---|---|---|---|---|---|---|
| I-H | parked goal | initiative | held | P1 | | |
| I-A | live goal | initiative | open | P1 | | P-1 |
| P-1 | the prerequisite | defect | open | P2 | | |
| H-0 | urgent but parked | defect | open | P0 | I-H | |
| H-1 | parked too | defect | open | P1 | I-H | |
| C-1 | waits on the goal's prerequisite | defect | open | P2 | I-A | |
| D-1 | plain defect | defect | open | P3 | | |
| X-1 | done | defect | closed | P2 | | |
`;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-eff-"));
  writeFileSync(join(root, "register.md"), REGISTER);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const ctx = (): RunContext => ({ root, runner: "test", revision: "r", fresh: true, config: { register: { sources: ["register.md"] } } as unknown as HaystackConfig });

test("effective status is computed once: inherited holds and prerequisites, each with its reason", async () => {
  const { items } = await readRegister(root, { sources: ["register.md"] });
  const eff = effectiveOf(items);
  expect(eff.get("H-0")).toMatchObject({ state: "held", heldWhy: "held: initiative I-H is held" });
  expect(eff.get("I-H")!.state).toBe("held");
  expect(eff.get("C-1")!.state).toBe("open");
  expect(eff.get("C-1")!.blockers).toEqual([{ id: "P-1", from: "initiative", why: "needs P-1 (prerequisite of initiative I-A)" }]);
  expect(eff.get("D-1")!.blockers).toEqual([]);

  // plan: the held are listed, never offered; C-1 is blocked on the inherited prerequisite, which unblocks it.
  const p = plan(items);
  expect(p.held.map((i) => i.id).sort()).toEqual(["H-0", "H-1"]);
  expect(p.blocked.map((b) => [b.item.id, b.on])).toEqual([["C-1", ["P-1"]]]);
  expect(p.next.map((c) => c.item.id)).not.toContain("H-0");
  expect(p.next.find((c) => c.item.id === "P-1")!.unblocks).toEqual(["C-1"]);

  // punchlist: held work is not ranked above workable defects; it is a tail with its reason.
  const list = punchlist(items);
  expect(list.map((x) => x.item.id)).not.toContain("H-0");
  expect(list[0]!.item.id).not.toMatch(/^H-/);
  expect(list.find((x) => x.item.id === "P-1")!.impactSource).toContain("blocks 1");
  expect(heldDefects(items).map((h) => h.item.id)).toEqual(["H-0", "H-1"]);
  expect(renderPunchlist(list, { held: heldDefects(items) })).toContain("HELD, not ranked (2): H-0 (initiative I-H is held), H-1 (initiative I-H is held)");

  // attention: no stop-the-line for a P0 under a held initiative; a P0 elsewhere still stops it.
  expect(stopTheLineOf(items)).toEqual([]);
  expect(stopTheLineOf([...items, { ...items.find((i) => i.id === "D-1")!, id: "Z-0", pri: "P0" }]).map((i) => i.id)).toEqual(["Z-0"]);

  // sprint cycle: inherited-held work is left behind, not carried.
  const closing: Sprint = { id: "S-1", path: "s.md", start: "2026-12-01", end: "2026-12-14", streams: [{ name: "all", ids: ["H-0", "C-1", "P-1", "X-1"] }] };
  const c = cycle(closing, items, [], [], {} as HaystackConfig);
  expect(c.dropped).toEqual([{ id: "H-0", why: "held: initiative I-H is held" }]);
  expect(c.carried).toEqual(["C-1", "P-1"]);

  // kanban and stats agree: 3 open, 2 held (H-0 and H-1 by inheritance), 1 closed.
  const cols = board(items);
  expect(Object.fromEntries(cols.map((x) => [x.title, x.total]))).toEqual({ open: 3, active: 0, held: 2, closed: 1 });
  const { stats, render } = await import("./stats.ts");
  const s = await stats(ctx());
  expect(s.register.by_state).toEqual({ open: 3, held: 2, closed: 1 });
  expect(render(s)).toContain("3 open · 2 held");
});
