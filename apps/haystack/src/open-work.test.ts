// One rule says what is open (NS-823): neither closed nor held, by its own state or its initiative's, and never an initiative.
// Each command that counts or lists open work is asked here over one register, and a source line that judges it by hand is found.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openWork } from "./effective.ts";

const BIN = join(import.meta.dir, "../../../bin/hs");
const root = mkdtempSync(join(tmpdir(), "hs-open-work-"));
const hs = (...words: string[]) => {
  const p = Bun.spawnSync([process.execPath, BIN, ...words], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", HAYSTACK_OFFLINE: "1" } });
  return p.stdout.toString().trimEnd();
};

const REGISTER = `# Register

| ID | What | Kind | State | Pri | Capability | Initiative |
| --- | --- | --- | --- | --- | --- | --- |
| I-1 | the parked year | initiative | held | P1 | lamp |  |
| D-1 | the lamp flickers | defect | open | P1 | lamp |  |
| D-2 | the shade is loose | defect | held | P0 | lamp |  |
| D-3 | the cord is short | defect | open | P0 | lamp | I-1 |
| D-4 | the bulb was dim | defect | closed | P1 | lamp |  |
`;

beforeAll(() => {
  const write = (p: string, t: string) => (mkdirSync(join(root, p, ".."), { recursive: true }), writeFileSync(join(root, p), t));
  write(".haystack", '[register]\nsources = ["register.md"]\n\n[stream.light]\nwhere = "capability = lamp"\n\n[epic.light]\nwhere = "capability = lamp"\n\n[gate.calm]\nrequires = ["register: no open P0"]\n');
  write("register.md", REGISTER);
  for (const c of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "one"]]) Bun.spawnSync(["git", ...c], { cwd: root });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("the rule: an initiative, a closed item and one held either way are not open work", () => {
  const row = (id: string, state: string, more = {}) => ({ id, kind: "defect", state, ...more });
  const items = [{ id: "I-1", kind: "initiative", state: "held" }, { id: "I-2", kind: "initiative", state: "active" }, row("a", "open"), row("b", "active"), row("c", "held"), row("d", "closed"), row("e", "open", { initiative: "I-1" }), row("f", "open", { initiative: "I-2" })];
  expect(openWork(items).map((i) => i.id)).toEqual(["a", "b", "f"]);
});

test("every command counts the one open item, and none of them the two that are held", () => {
  const streams = JSON.parse(hs("streams", "--json")) as { streams: { open: number }[] };
  expect(streams.streams[0]!.open).toBe(1);
  expect(hs("streams", "light")).not.toMatch(/D-[234]/);
  expect(hs("epics", "light")).toContain("D-1");
  expect(hs("epics", "light")).toMatch(/^ *held: D-2 D-3$/m);
  const verified = JSON.parse(hs("verify", "--json").split("\n").at(-1)!) as { outputs: { stats: { open: number }; attention: { id: string }[] } };
  expect(verified.outputs.stats).toMatchObject({ open: 1, openDefects: 1 });
  expect(verified.outputs.attention.map((i) => i.id)).toEqual(["D-1"]);
  expect(hs("doctor")).not.toMatch(/open P0/);
});

test("a gate still counts held work, and says that it is held", () => {
  const said = hs("gate", "calm");
  expect(said).toContain("D-2 P0 defect held: the shade is loose");
  expect(said).toContain("D-3 P0 defect held: the cord is short");
});

test("no source judges open work by hand", async () => {
  // What is left to do, where held work counts too: each of these means "not closed", and says so or prints no count.
  const NOT_CLOSED: Record<string, string> = {
    "effective.ts": "the rule",
    "history.ts": "the weekly table's `left`: what was unclosed at a week's end",
    "lint.ts": "held work needs a priority and a capability too",
    "facets.ts": "whether the repository commits to anything",
    "tidy.ts": "a held item can be the twin of an open one",
  };
  const found = new Set<string>();
  const dir = import.meta.dir;
  for (const f of new Bun.Glob("**/*.ts").scanSync(dir)) {
    if (/\.test\.ts$/.test(f)) continue;
    for (const line of (await Bun.file(join(dir, f)).text()).split("\n")) if (/state !== "closed"/.test(line) && /kind !== "initiative"|isWork\(/.test(line)) found.add(f);
  }
  expect([...found].sort()).toEqual(Object.keys(NOT_CLOSED).sort());
});
