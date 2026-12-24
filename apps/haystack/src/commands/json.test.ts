// NS-843: --json is JSON or it is refused. Every command is run with no word after it, on a repository with nothing declared and on a small one.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { COMMANDS } from "./index.ts";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const HS = join(import.meta.dir, "../../../../bin/hs");
/** These serve until stopped, ask GitHub, or need a word to do anything. */
const APART = new Set(["kernel", "mcp", "site", "update"]);
const SMALL = {
  ".haystack": '[register]\nsources = ["r.md"]\n[atlas]\nsource = "atlas.md"\n[support.hello]\ncommand = "true"\npermissions = ["repository:read"]\n[ratchet.n]\ncommand = "echo 1"\ncompare = "nonincreasing"\n[pin.p]\ncommand = "true"\n',
  "r.md": "# R\n\n| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| T-1 | a thing | defect | open | P1 | lamp |\n",
  "atlas.md": "## I. Room\n\n- `lamp` Lamp\n  - pin: it lights → a.test.ts › it lights\n",
  "a.test.ts": 'import { test } from "bun:test";\ntest("it lights", () => {});\n',
};
function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "hs-json-"));
  made.push(root);
  for (const [p, t] of Object.entries(files)) mkdirSync(dirname(join(root, p)), { recursive: true }), writeFileSync(join(root, p), t);
  for (const a of [["init", "-qb", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "one"]]) Bun.spawnSync(["git", ...a], { cwd: root });
  return root;
}
const parses = (s: string) => {
  try {
    return JSON.parse(s), true;
  } catch {
    return false;
  }
};
const hs = async (root: string, ...args: string[]) => {
  const p = Bun.spawn([process.execPath, HS, ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_OFFLINE: "1", HAYSTACK_TELEMETRY: "", NO_COLOR: "1", FORCE_COLOR: "" } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
};

async function proseIn(files: Record<string, string>): Promise<string[]> {
  const root = repo(files);
  const todo = COMMANDS.all.filter((c) => !APART.has(c.name));
  const wrong: string[] = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let c; (c = todo.shift()); ) {
      const { out, err, code } = await hs(root, c.name, "--json");
      const json = out.trim() ? parses(out) || out.trim().split("\n").every(parses) : code !== 0 && !!err.trim();
      if (!json) wrong.push(`hs ${c.name} --json: exit ${code}, ${JSON.stringify((out || err).slice(0, 80))}`);
    }
  }));
  return wrong;
}

test("--json is JSON or is refused, for every command, with nothing declared (NS-843)", async () => {
  expect(await proseIn({ ".haystack": "" })).toEqual([]);
}, 60_000);

test("--json is JSON or is refused, for every command, in a small repository (NS-843)", async () => {
  expect(await proseIn(SMALL)).toEqual([]);
}, 60_000);

test("a listing of nothing is an empty one, and what has no JSON says so and exits 2 (NS-843)", async () => {
  const root = repo({ ".haystack": "" });
  for (const c of ["boundaries", "trend", "pin", "ratchet", "provider"]) expect(await hs(root, c, "--json")).toMatchObject({ out: "[]\n", code: 0 });
  expect(JSON.parse((await hs(root, "support", "--json")).out)).toEqual({ schema: 1, tasks: [] });
  expect(await hs(root, "ideas", "--json")).toMatchObject({ out: "", code: 2, err: expect.stringContaining("there is no JSON for this") });
  const small = repo(SMALL);
  expect(JSON.parse((await hs(small, "pin", "--json")).out).map((p: { name: string; holds: boolean | null }) => [p.name, p.holds])).toEqual([["p", null], ["lamp/it-lights", true]]);
  expect(JSON.parse((await hs(small, "ratchet", "--json")).out)).toEqual([{ name: "n", compare: "nonincreasing", value: null, at: null, baseline: null }]);
}, 60_000);
