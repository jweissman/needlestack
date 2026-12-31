// The first thing a report on the state of things says (NS-1083).
import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Item } from "./register.ts";
import { signalRows, towardOf, verdictOf, type Signal } from "./signal.ts";

const now = new Date("2026-12-31T12:00:00Z");
const item = (id: string, o: Partial<Item> = {}): Item => ({ id, what: id, kind: "defect", state: "open", pri: "P2", needs: [], tags: [], section: "", source: "r", line: 1, ...o }) as Item;
const slice = { name: "M22", members: ["A-1", "A-2", "A-3", "A-4", "A-9", "A-1"], gate: { pri: ["P0", "P1"] } };
const said = (s: Signal) => signalRows(s, now).map((a) => `${a.name} ${a.mark} ${[a.value].flat().join(" · ")}`);

test("a milestone counts its own items and no others, and names what must be fixed first", () => {
  const items = [item("A-1", { state: "closed" }), item("A-2", { pri: "P1" }), item("A-3", { pri: "P0" }), item("A-4", { pri: "P1", kind: "requirement" }), item("B-1", { pri: "P0" }), item("B-2")];
  const t = towardOf(slice, items);
  expect(t).toEqual({ name: "M22", closed: 1, of: 4, blocking: ["A-3", "A-2"], unknown: 1 });
  expect(said({ main: { state: "unknown", why: "" }, toward: t })).toEqual(["toward ✗ M22 · 2 must be fixed first: A-3 A-2 · 1 of 4 items closed · 1 named that the register does not have"]);
  expect(verdictOf({ main: { state: "green", why: "" }, toward: t })!.word).toBe("2 IN THE WAY");
  expect(verdictOf({ main: { state: "green", why: "" }, toward: { ...t, blocking: [] } })!.word).toBe("NOTHING URGENT");
});

test("main is red, green, or not known; an answer a day old is not one about now; red is said before all else", () => {
  const main = (state: "green" | "red" | "unknown", at?: string) => ({ state, task: "trunk", why: "", ...(at ? { at, since: at } : {}) });
  expect(said({ main: main("green", "2026-12-31T11:50:00Z") })).toEqual(["main ✓ green, 10m ago"]);
  expect(said({ main: main("red", "2026-12-31T10:00:00Z") })).toEqual(["main ✗ RED since 2h ago · looked 2h ago"]);
  expect(said({ main: main("green", "2026-12-28T12:00:00Z") })).toEqual(["main ? not known now: it was green 3d ago · hs repo:trunk asks"]);
  expect(said({ main: main("unknown") })).toEqual(["main ? not known: nobody has looked yet · hs repo:trunk asks"]);
  expect(said({ main: { state: "unknown", why: "" } })).toEqual([]); // no task was ever declared: nothing to say
  expect(verdictOf({ main: main("red", "2026-12-31T10:00:00Z") })!.word).toBe("MAIN IS RED");
  expect(verdictOf({ main: main("green", "2026-12-31T10:00:00Z") })).toBeUndefined();
});

test("hs and hs readiness lead with it, also in a worktree of the clone where main was looked at", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-signal-")));
  const root = join(dir, "main");
  const run = (cwd: string, ...cmd: string[]) => Bun.spawnSync(cmd, { cwd, env: { ...process.env, NO_COLOR: "1", HAYSTACK_RUNNER: "local:scene" } }).stdout.toString();
  const hs = (cwd: string, ...words: string[]) => run(cwd, process.execPath, join(import.meta.dir, "cli.ts"), ...words);
  try {
    cpSync("examples/orchard", root, { recursive: true });
    writeFileSync(join(root, "plan.json"), '{"slice":{"name":"The first basket","members":["OR-5","OR-6"]}}');
    writeFileSync(join(root, ".haystack"), `${readFileSync(join(root, ".haystack"), "utf8")}\n[plan]\ncommand = "cat plan.json"\ninputs = ["plan.json"]\n\n[support.trunk]\ncommand = "exit 1"\nshell = true\n`);
    const text = readFileSync(join(root, ".haystack"), "utf8");
    writeFileSync(join(root, ".haystack"), /^\[land\]/m.test(text) ? text.replace(/^\[land\]/m, '[land]\ntrunk_status = "trunk"') : `${text}\n[land]\ntrunk_status = "trunk"\n`);
    run(root, "git", "init", "-q", "-b", "main");
    run(root, "git", "add", ".");
    run(root, "git", "-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-qm", "one");
    hs(root, "repo:trunk");
    run(root, "git", "worktree", "add", "-q", "--detach", join(dir, "lane"));
    for (const cwd of [root, join(dir, "lane")]) for (const report of ["stats", "readiness"]) {
      const lines = hs(cwd, report).split("\n");
      expect(lines[1]).toMatch(/main\s+✗ RED since \d+s ago/);
      expect(lines[2]).toMatch(/toward\s+✗ The first basket · 1 must be fixed first: OR-5 · 0 of 2 items closed/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
