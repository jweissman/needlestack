import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planChange, type Runner } from "./adapters.ts";

let root: string;
const BUGS = "| id | what | status | pri |\n|---|---|---|---|\n| B-1 | Roads loop | open (2026-11-20): acceptance: one test | P1 |\n";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-adapter-"));
  writeFileSync(join(root, "bugs.md"), BUGS);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const config = { register: { sources: ["bugs.md"], adapter: "filing" }, provider: { filing: { patch: "file-it" } } };
const answering = (answer: object | ((req: Record<string, unknown>) => object)): Runner => async (_cmd, env) => ({
  exitCode: 0,
  tail: [],
  stdout: JSON.stringify({ schema: 1, ...(typeof answer === "function" ? answer(JSON.parse(env.HAYSTACK_REQUEST!)) : answer) }),
});

test("without an adapter hs edits in place; with one, the adapter files the change in normalized terms", async () => {
  const inPlace = await planChange(root, { register: { sources: ["bugs.md"] } }, { op: "set", id: "B-1", fields: { state: "closed", pri: "P2" } });
  expect(inPlace.files.map((f) => f.path)).toEqual(["bugs.md"]);
  expect(inPlace.adapter).toBeUndefined();
  let asked: Record<string, unknown> = {};
  const plan = await planChange(root, config, { op: "add", item: { what: "Ferry late", kind: "defect", capability: "sea" } }, answering((req) => {
    asked = req;
    return { files: [{ path: "bugs.md", next: `| id | what | status | pri | capability |\n|---|---|---|---|---|\n| B-1 | Roads loop | open (2026-11-20): acceptance: one test | P1 | |\n| B-2 | Ferry late | open | P2 | sea |\n` }], ids: ["B-2"] };
  }));
  // An adapter that drops a field it was asked to keep is refused, as in place (NS-424).
  await expect(planChange(root, config, { op: "add", item: { what: "Ferry late", capability: "sea" } }, answering({ files: [{ path: "bugs.md", next: `${BUGS}| B-2 | Ferry late | open | P2 |\n` }], ids: ["B-2"] }))).rejects.toThrow("no `capability` column");
  expect(asked).toEqual({ schema: 1, op: "add", item: { what: "Ferry late", kind: "defect", capability: "sea" } });
  expect([plan.ids, plan.adapter, plan.description]).toEqual([["B-2"], "filing", "add B-2 through adapter filing: bugs.md"]);
  // Closing may move a row out of the register's sources (a record of closed items).
  const moved = await planChange(root, config, { op: "set", id: "B-1", fields: { state: "closed" } }, answering({ files: [{ path: "bugs.md", next: "| id | what | status | pri |\n|---|---|---|---|\n" }, { path: "record.md", next: "| B-1 | Roads loop | fixed |" }] }));
  expect(moved.files.map((f) => f.path)).toEqual(["bugs.md", "record.md"]);
});

test("an adapter is never taken on trust: refusals, escapes and answers that do not read back stop it, and nothing is written", async () => {
  const add = { op: "add" as const, item: { what: "Ferry late", capability: "sea" } };
  const refused = (a: object) => planChange(root, config, add, answering(a));
  await expect(refused({ error: "say which capability" })).rejects.toThrow("adapter filing refused: say which capability");
  await expect(refused({ files: [{ path: "../elsewhere.md", next: "x" }], ids: ["B-2"] })).rejects.toThrow("may not write ../elsewhere.md");
  await expect(refused({ files: [{ path: ".git/config", next: "x" }], ids: ["B-2"] })).rejects.toThrow("may not write .git/config");
  await expect(refused({ files: [{ path: "bugs.md", next: BUGS }], ids: ["B-2"] })).rejects.toThrow("B-2 appears 0 times; nothing written");
  await expect(refused({ files: [{ path: "bugs.md", next: `${BUGS}| B-2 | Something else | open | P2 |\n` }], ids: ["B-2"] })).rejects.toThrow("B-2 does not say what was asked");
  await expect(refused({ files: [{ path: "bugs.md", next: "| id | what | status | pri |\n|---|---|---|---|\n| B-2 | Ferry late | open | P2 |\n" }], ids: ["B-2"] })).rejects.toThrow("B-1 went missing");
  const set = await planChange(root, config, { op: "set", id: "B-1", fields: { pri: "P0" } }, answering({ files: [{ path: "bugs.md", next: BUGS }] })).catch((e: Error) => e.message);
  expect(set).toBe("adapter filing's patch does not read back as asked: B-1 pri reads P1, not P0; nothing written");
  await expect(planChange(root, config, add, async () => ({ exitCode: 0, stdout: "ok", tail: [] }))).rejects.toThrow("printed no JSON answer");
  await expect(planChange(root, { ...config, provider: { filing: {} } }, add, answering({}))).rejects.toThrow("[provider.filing] has no patch command");
  expect(await Bun.file(join(root, "bugs.md")).text()).toBe(BUGS);
});
