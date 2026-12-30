// NS-733: what a command says it asks the facts database for is what it asks: each is run, and its questions are recorded.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { READS } from "../../../../scripts/adopter-times.ts";
import { CURRENT, FACT_TABLES } from "../fact-tables.ts";
import { COMMANDS } from "./index.ts";
import { moveOf } from "./moves.ts";

const SRC = join(import.meta.dir, "..");
const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-asks-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, text: string) => (mkdirSync(join(root, path, ".."), { recursive: true }), writeFileSync(join(root, path), text));
const TABLES = [...Object.keys(CURRENT), ...FACT_TABLES] as string[];
/** The tables a question reads. A name it gives a part of itself (with NAME as) is not one. */
const tablesOf = (sql: string) => TABLES.filter((t) => new RegExp(`\\b(?:from|join|in)\\s+${t}\\b|\\bfrom\\s[^()]*?,\\s*${t}\\b`, "i").test(sql.replace(/'[^']*'/g, "''")) && !new RegExp(`(?:\\bwith|,)\\s*${t}\\s*(?:\\([^)]*\\))?\\s+as\\s`, "i").test(sql));

/** Every way a command is run here: the reads an adopter's clone is timed with, and those that ask only when told more. */
const RUNS = [...READS.map((r) => r.replace("ITEM", "A-1").replace("FILE", "src/lamp.ts").replace("WORDS", "lamp flickers often")), "sprint plan", "health", "measure --trend", "site", "shadow", "offboard", "pins --grep it", "validate", "ratchets --grep it", "register paths", "capabilities profile", "lane ids", "repo areas", "info capability lamp"]
  .filter((r) => r && !r.startsWith("facts"));
/** The command whose code runs: a moved word's is not the one typed. */
const ranAs = (line: string): string => {
  const words = line.split(" ");
  const flags = new Set(words.filter((w) => w.startsWith("--")).map((w) => w.slice(2)));
  const c = COMMANDS.find(words[0]!);
  return (c && moveOf(c.name, { words: words.filter((w) => !w.startsWith("--")), flags, values: new Map() })?.target) ?? c?.name ?? line;
};
const asked = new Map<string, Set<string>>();

beforeAll(async () => {
  put(".haystack", '[register]\nsources = ["docs/register.md"]\n\n[atlas]\nsource = "docs/atlas.md"\n\n[stream.house]\nwhere = "capability = lamp"\n\n[boundary.parts]\nmodules = { src = "src/**" }\nallow = { src = [] }\n');
  put("docs/register.md", "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| A-1 | the lamp flickers often | defect | open | P1 | lamp |\n| A-2 | done already | defect | closed | P1 | lamp |\n");
  put("docs/atlas.md", "# Atlas\n\n## I. House\n\n### A. Rooms\n\n- `lamp` The lamp\n  - pin: it lights → src/lamp.test.ts › `lights`\n");
  put("src/lamp.ts", "export const on = true;\n");
  put("src/lamp.test.ts", 'import { test } from "bun:test";\ntest("lights", () => {});\n');
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "A-1: the lamp"]]) Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
  const waiting = [...RUNS];
  await Promise.all(Array.from({ length: 4 }, async (_, k) => {
    for (let r = waiting.shift(); r; r = waiting.shift()) {
      const out = join(root, `.git/asked-${k}`);
      rmSync(out, { force: true });
      await Bun.spawn(["bun", "--preload", join(SRC, "ask-spy.preload.ts"), join(SRC, "cli.ts"), ...r.split(" ")], { cwd: root, env: { ...process.env, HS_SPY_OUT: out, HAYSTACK_OFFLINE: "1" }, stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited;
      const name = ranAs(r);
      const said = asked.get(name) ?? new Set<string>();
      asked.set(name, said);
      if (existsSync(out)) for (const l of readFileSync(out, "utf8").split("\n").filter(Boolean)) for (const t of tablesOf(JSON.parse(l) as string)) said.add(t);
    }
  }));
}, 60_000);

test("a command asks the database for the tables it says, and for no other", () => {
  // hs facts and hs list ask for whatever they are told to.
  const says = COMMANDS.all.filter((c) => !["facts", "list"].includes(c.name) && (c.asks?.length || asked.get(c.name)?.size)).map((c) => [c.name, (c.asks ?? []).toSorted()] as const);
  expect(Object.fromEntries(says.map(([n]) => [n, [...(asked.get(n) ?? [])].sort()]))).toEqual(Object.fromEntries(says));
  expect(says.length).toBeGreaterThan(4);
});

test("no table is both asked for and read by the command's own code, and fewer commands read for themselves, never more", () => {
  expect(COMMANDS.all.flatMap((c) => (c.facts ?? []).filter((f) => c.asks?.includes(f)).map((f) => `${c.name}: ${f}`))).toEqual([]);
  // Lower this when a command moves onto questions (docs/design/2026-12-23-silver-first-architecture.md, step 1).
  // 31 with the hidden ones counted (NS-758); it was 23 of the listed ones alone.
  expect(COMMANDS.all.filter((c) => c.facts?.length).length).toBeLessThanOrEqual(31);
});

// NS-758: a command hidden from help is still one hs sends people to by name, so it is held to the same account as a listed one.
test("hidden commands are counted and watched as listed ones are: each is run here, and the porcelain gaps count it", async () => {
  const run = new Set(RUNS.map(ranAs));
  // Two dropped names have no code of their own (NS-1016).
  expect(COMMANDS.all.filter((c) => c.hidden && !run.has(c.name)).map((c) => c.name).sort()).toEqual(["ideas", "metric"]);
  const gaps = await new Response(Bun.spawn(["bun", join(SRC, "../../../scripts/porcelain-gaps.ts"), "--list"], { stdout: "pipe" }).stdout).text();
  expect(gaps.trim().split("\n").map((l) => l.split(/[ :]/)[0]!).sort()).toEqual(COMMANDS.all.filter((c) => c.beyond?.length).map((c) => c.name).sort());
  // Lower this when a hidden command's gap closes; the listed ones are the porcelain_gaps ratchet's.
  expect(COMMANDS.all.filter((c) => c.hidden && c.beyond?.length).length).toBeLessThanOrEqual(2);
});
