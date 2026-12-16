import { describe, expect, test } from "bun:test";
import { brief, plan, type PlanItem } from "./plan.ts";

const item = (id: string, over: Partial<PlanItem> = {}): PlanItem => ({ id, what: `${id} work`, kind: "requirement", state: "open", pri: "P2", needs: [], ...over });

const ITEMS: PlanItem[] = [
  item("I-1", { kind: "initiative", state: "active", pri: "P1", what: "Big goal" }),
  item("I-2", { kind: "initiative", pri: "P2", needs: ["I-1"], what: "Later goal" }),
  item("D", { initiative: "I-1", owner: "human", kind: "direction", pri: "P1", what: "decide the format" }),
  item("A", { initiative: "I-1", owner: "agent", needs: ["D"] }),
  item("B", { initiative: "I-1", owner: "agent", needs: ["A"] }),
  item("C", { initiative: "I-1", owner: "agent", pri: "P1" }),
  item("E", { initiative: "I-2", owner: "agent", pri: "P0" }),
  item("F", { initiative: "I-1", owner: "agent", state: "closed" }),
  item("G", { pri: "P3" }),
];

describe("plan", () => {
  test("ready items are ranked with reasons; blocked items say on what", () => {
    const p = plan(ITEMS);
    expect(p.next.map((n) => n.item.id)).toEqual(["D", "C", "G"]);
    expect(p.next[0]!.reasons).toContain("unblocks 2: A B");
    expect(p.next[0]!.reasons).toContain("decision unblocks agent work");
    expect(p.next[0]!.for).toBe("human");
    expect(p.blocked.map((b) => [b.item.id, b.on])).toEqual([
      ["A", ["D"]],
      ["B", ["A"]],
      ["E", ["I-1"]], // inherited from its initiative, even at P0
    ]);
  });

  test("held items, and items in a held initiative, are never offered but stay listed", () => {
    const p = plan([...ITEMS.filter((i) => i.id !== "C"), item("C", { initiative: "I-1", owner: "agent", pri: "P1", state: "held" }), item("I-3", { kind: "initiative", state: "held" }), item("H", { initiative: "I-3", owner: "agent", pri: "P0" })]);
    expect(p.next.map((n) => n.item.id)).toEqual(["D", "G"]);
    expect(p.held.map((i) => i.id)).toEqual(["C", "H"]);
  });

  test("items without an owner are never offered to agents", () => {
    expect(plan(ITEMS).next.find((n) => n.item.id === "G")!.for).toBe("human");
  });

  test("work in flight or awaiting review is not offered again", () => {
    const p = plan(ITEMS, new Map([["C", { job: 7, status: "done", awaitingReview: true }]]));
    expect(p.next.map((n) => n.item.id)).toEqual(["D", "G"]);
    expect(p.inProgress.map((x) => [x.item.id, x.work.job])).toEqual([["C", 7]]);
  });

  test("a failed agent attempt sends the item to a person before any retry", () => {
    const c = plan(ITEMS, new Map([["C", { job: 9, status: "failed", awaitingReview: false }]])).next.find((n) => n.item.id === "C")!;
    expect(c.for).toBe("human");
    expect(c.reasons).toContain("last agent attempt failed (job 9): review before retrying");
  });

  test("a rejected patch sends the item to a person before any retry (NS-203)", () => {
    const c = plan(ITEMS, new Map([["C", { job: 9, status: "rejected", awaitingReview: false }]])).next.find((n) => n.item.id === "C")!;
    expect(c.for).toBe("human");
    expect(c.reasons).toContain("last agent attempt rejected (job 9): review before retrying");
  });

  test("initiatives report progress and what they wait on", () => {
    const [one, two] = plan(ITEMS).initiatives;
    expect(one).toMatchObject({ id: "I-1", closed: 1, total: 5, ready: ["D", "C"], waitingOn: [] });
    expect(two).toMatchObject({ id: "I-2", waitingOn: ["I-1"] });
  });

  test("an agent's brief places the item in its initiative and dependencies", () => {
    const text = brief(ITEMS, "B");
    expect(text).toContain("Register item B (requirement, P2): B work");
    expect(text).toContain("It serves initiative I-1: Big goal.");
    expect(text).toContain("It builds on: A (A work).");
    expect(text).toContain("Do not edit docs/register.md");
  });

  test("an agent's brief carries pointers when given them", () => {
    expect(brief(ITEMS, "B", "Likely files: src/b.ts (work).")).toContain("F [closed] F work.\nLikely files: src/b.ts (work).\nContext:");
  });
});

describe("plan at scale (NS-610)", () => {
  const chain = (n: number) => Array.from({ length: n }, (_, i) => item(`T-${i}`, { owner: "agent", needs: i ? [`T-${i - 1}`] : [] }));

  test("a 30,000-item needs chain completes, and its head unblocks every other item", () => {
    const p = plan(chain(30000));
    expect(p.next.map((n) => n.item.id)).toEqual(["T-0"]);
    expect(p.next[0]!.unblocks.length).toBe(29999);
    expect(p.next[0]!.unblocks.slice(0, 3)).toEqual(["T-1", "T-2", "T-3"]);
    expect(p.blocked.length).toBe(29999);
  });

  test("a shared tail is counted once per ready item", () => {
    const items = [item("A"), item("B"), item("S", { needs: ["A", "B"] }), ...Array.from({ length: 2000 }, (_, i) => item(`X${i}`, { needs: [i ? `X${i - 1}` : "S"] }))];
    const p = plan(items);
    expect(p.next.map((n) => [n.item.id, n.unblocks.length])).toEqual([["A", 2001], ["B", 2001]]);
  });

  test("a diamond keeps distinct descendant counts and preorder", () => {
    const p = plan([item("R"), item("L", { needs: ["R"] }), item("M", { needs: ["R"] }), item("J", { needs: ["L", "M"] })]);
    expect(p.next[0]!.unblocks).toEqual(["L", "J", "M"]);
    expect(p.next[0]!.reasons).toContain("unblocks 3: L J M");
  });

  test("many initiatives each list only their own members", () => {
    const items: PlanItem[] = [];
    for (let k = 0; k < 500; k++) {
      items.push(item(`I-${k}`, { kind: "initiative" }));
      for (let j = 0; j < 20; j++) items.push(item(`T-${k}-${j}`, { initiative: `I-${k}`, owner: "agent", state: j === 0 ? "closed" : "open" }));
    }
    const p = plan(items);
    expect(p.initiatives.length).toBe(500);
    for (const v of p.initiatives) {
      expect(v.total).toBe(20);
      expect(v.closed).toBe(1);
      expect(v.ready.length).toBe(19);
    }
    expect(p.initiatives.find((v) => v.id === "I-7")!.ready[0]).toBe("T-7-1");
  });
});
