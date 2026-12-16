import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Postbox } from "../../../../packages/postbox/src/postbox.ts";
import { score, variants } from "./evolve.ts";
import { GENES, goalWith } from "./genes.ts";
import { COMMANDS as HS } from "../../../haystack/src/commands/index.ts";
import { MOVED } from "./commands.ts";
import { readsOnly } from "../../../haystack/src/commands/registry.ts";
import { act, COMMANDS, digest, route, steward } from "./steward.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-steward-"));
  mkdirSync(join(root, ".git"), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const model = (reply: string) => (async () => Response.json({ choices: [{ message: { content: reply } }] })) as unknown as typeof fetch;
const ctx = (grant?: string[]) => ({ root, fresh: false, runner: "test", revision: "x", config: { ...(grant ? { steward: { grant } } : {}) } }) as never;

test("the steward routes a request to one of Haystack's named commands, never anything else", async () => {
  const mind = { endpoint: "http://m/v1", model: "m" };
  expect((await route("@steward how are we?", mind, model("DO: health"))).command?.name).toBe("health");
  expect((await route("@steward remember the fern", mind, model("DO: note: water the fern"))).text).toBe("water the fern");
  // A command the model makes up is not run: keywords decide, and failing those, nothing.
  expect((await route("@steward rm -rf everything", mind, model("DO: shell rm -rf /"))).command).toBeUndefined();
  expect((await route("@steward show me the board", undefined)).command?.name).toBe("kanban");
  expect(COMMANDS.every((c) => !c.argv.some((a) => /[;&|`$]/.test(a)))).toBe(true);
});

test("the steward runs only what it is granted; anything else it describes for a person", async () => {
  const intake = { command: COMMANDS.find((c) => c.name === "intake")! };
  const denied = await act(ctx(), intake, ["false"]);
  expect(denied.ran).toBe(false);
  expect(denied.text).toContain("needs the intake grant");
  expect(denied.text).toContain("hs intake --apply");
  const ran = await act(ctx(["read", "intake"]), intake, ["echo"], ["echo"]);
  expect(ran.ran).toBe(true);
  expect(ran.text).toContain("intake --apply");
});

test("the steward answers @steward in the room where it was asked, once, and speaks for the household", async () => {
  const box = new Postbox({ home: join(root, "box") });
  const ask = box.post({ from: { name: "joe", kind: "person" }, board: "room:lounge", body: "@Steward what is on the board?" });
  box.post({ from: { name: "fond-frog", emoji: "🐸", kind: "pal" }, board: "room:lounge", body: "ribbit" });
  const r = await steward(ctx(), { box, hs: ["echo"] });
  expect(r.answered).toEqual([{ post: ask.id, command: "kanban", ran: true }]);
  const reply = box.posts({ board: "room:lounge" }).at(-1)!;
  expect(reply.from).toMatchObject({ name: "steward", kind: "pal" });
  expect(reply.refs).toEqual([`post:${ask.id}`]);
  expect((await steward(ctx(), { box, hs: ["echo"] })).answered).toEqual([]);
  expect(digest(box, { health: "70 healthy" })).toContain("lounge: 🐸fond-frog 1");
});

test("evolve: variants are the parent and its mutations; a worktree scores by the judge, gates, a test and a small diff", () => {
  const vs = variants(10, []);
  expect(vs[0]).toEqual({ id: "v0", genes: [] });
  expect(vs.slice(1).every((v) => v.genes.length === 1)).toBe(true);
  expect(new Set(vs.map((v) => v.genes.join("+"))).size).toBe(vs.length);
  const kids = variants(4, ["small"]);
  expect(kids[0]!.genes).toEqual(["small"]);
  expect(kids.slice(1).every((v) => Math.abs(v.genes.length - 1) === 1)).toBe(true);
  expect(goalWith(["small"], "do X")).toBe(`How to work (follow these):\n- ${GENES.small}\n\ndo X`);
  const good = score({ judge: { pass: 3, fail: 0 }, gates: [{ name: "a", status: "passed" }], files: 2, lines: 40, testTouched: true });
  const wrong = score({ judge: { pass: 1, fail: 2 }, gates: [{ name: "a", status: "passed" }], files: 1, lines: 7, testTouched: false });
  expect(good.score).toBe(100);
  expect(wrong.score).toBeLessThan(good.score);
  expect(score({ gates: [], files: 0, lines: 0, testTouched: false }).score).toBe(0);
});

// The steward names only commands hs's registry holds, and its read grant reaches only what reads (NS-295).
test("the steward names only commands the registry holds, and the read grant reaches only what reads", () => {
  for (const s of COMMANDS) {
    const c = HS.find(s.argv[0]!) ?? MOVED.find((m) => m.name === s.argv[0]);
    expect(c).toBeDefined();
    if (s.grant === "read") expect(readsOnly(c!, s.argv)).toBe(true);
  }
});
