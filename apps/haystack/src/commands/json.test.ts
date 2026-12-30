// NS-843, NS-845: --json is JSON or it is refused, and says the same few things under `hs` whichever command gave it. Every command is run with no word after it, on a repository with nothing declared and on a small one.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { COMMANDS } from "./index.ts";
import { typedAs } from "./registry.ts";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const HS = join(import.meta.dir, "../../../../bin/hs");
/** These serve until stopped, ask GitHub, need a word to do anything, or are a page of help. */
const APART = new Set(["kernel", "mcp", "site", "update", "ideas"]);
const SMALL = {
  ".haystack": '[register]\nsources = ["r.md"]\n[atlas]\nsource = "atlas.md"\n[support.hello]\ncommand = "true"\npermissions = ["repository:read"]\n[ratchet.n]\ncommand = "echo 1"\nbaseline = "ratchets/n.json"\ncompare = "nonincreasing"\n[pin.p]\ncommand = "true"\n',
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
  const head = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: root }).stdout.toString().trim();
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next; (next = todo.shift()); ) {
      const c = typedAs(next);
      const { out, err, code } = await hs(root, ...c.split(" "), "--json");
      if (out.trim() && parses(out)) {
        const d = JSON.parse(out);
        if (Array.isArray(d) || d.hs?.report !== c || d.hs.about?.[0] !== basename(root) || d.hs.at?.revision !== head) wrong.push(`hs ${c} --json has no envelope: ${out.slice(0, 80)}`);
      }
      const json = out.trim() ? parses(out) || out.trim().split("\n").every(parses) : code !== 0 && !!err.trim();
      if (!json) wrong.push(`hs ${c} --json: exit ${code}, ${JSON.stringify((out || err).slice(0, 80))}`);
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
  for (const c of ["boundaries", "measure --trend", "pins --grep x", "ratchets --grep x", "provider"]) {
    const { out, code } = await hs(root, ...c.split(" "), "--json");
    expect({ c, code, rows: JSON.parse(out).rows }).toEqual({ c, code: 0, rows: [] });
  }
  expect(JSON.parse((await hs(root, "support", "--json")).out)).toMatchObject({ schema: 1, tasks: [] });
  expect(await hs(root, "plan", "--json")).toMatchObject({ out: "", code: 2, err: expect.stringContaining("there is no JSON for this") });
  const small = repo(SMALL);
  expect(JSON.parse((await hs(small, "pins", "--grep", ".", "--json")).out).rows.map((p: { name: string; holds: boolean | null }) => [p.name, p.holds])).toEqual([["p", null], ["lamp/it-lights", true]]);
  expect(JSON.parse((await hs(small, "ratchets", "--grep", "n", "--json")).out).rows).toEqual([{ name: "n", compare: "nonincreasing", value: null, at: null, baseline: null }]);
}, 60_000);

test("the envelope says what to type again, the verdict of a report that judges and what to run next, and changes nothing else (NS-845)", async () => {
  const root = repo(SMALL);
  const of = async (...a: string[]) => JSON.parse((await hs(root, ...a, "--json")).out);
  expect((await of("register", "show", "T-1")).hs).toEqual({ report: "register show T-1", about: [basename(root)], at: { revision: expect.any(String) } });
  expect(await of("lint")).toMatchObject({ hs: { report: "lint", verdict: "holds" }, schema: 1, errors: [] });
  const next = await of("next");
  expect(next.hs.next).toEqual(next.options.map((o: { command: string; why: string }) => ({ command: o.command, why: o.why })));
  // A stream of events is one object a line, and is as it was.
  expect((await hs(root, "pins", "--json")).out.split("\n")[0]).toStartWith('{"type":"event"');
  // Ids are read from the answer itself, wherever its rows are.
  expect((await hs(root, "register", "--ids")).out).toBe("T-1\n");
}, 30_000);
