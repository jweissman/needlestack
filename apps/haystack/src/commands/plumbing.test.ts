// The plumbing contract (NS-335, docs/haystack/plumbing.md): every plumbing command's --json carries its declared
// schema number and exits with a declared code, and hs's own porcelain never parses another hs command's prose.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS } from "./index.ts";
import { manPage, typedAs, type Command } from "./registry.ts";

const CLI = join(import.meta.dir, "../cli.ts");
const SRC = join(import.meta.dir, "..");
let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-plumbing-"));
  const put = (path: string, text: string) => (mkdirSync(join(root, path, ".."), { recursive: true }), writeFileSync(join(root, path), text));
  put("docs/register.md", "# Register\n\n| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| T-1 | slugify drops unicode | defect | open | P1 | slugify |\n| T-2 | done thing | defect | closed | P2 | slugify |\n");
  put("docs/atlas.md", "## I. Core\n### A. Parts\n- `slugify` Slugify\n  - pin: ascii holds → test/a.test.ts › one\n");
  put("test/a.test.ts", 'import { test } from "bun:test";\ntest("one", () => {});\n');
  put(".haystack", '[register]\nsources = ["docs/register.md"]\n\n[pin.slugify-ascii]\ncommand = "true"\n\n[support.t]\ncommand = "true"\n\n[ratchet.zero]\ncommand = "echo 0"\ndirection = "down"\n');
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root });
  git("init", "-q");
  git("-c", "user.email=a@b", "-c", "user.name=a", "add", "-A");
  git("-c", "user.email=a@b", "-c", "user.name=a", "commit", "-qm", "fixture");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const hs = (...args: string[]) => {
  const p = Bun.spawnSync([process.execPath, CLI, "--root", root, ...args], { cwd: root, env: { ...process.env, HAYSTACK_TELEMETRY: "", NO_COLOR: "1" }, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};

/** What is wrong with the plumbing contracts in a list: empty when sound. */
function plumbingFaults(list: readonly Command[]): string[] {
  const faults: string[] = [];
  for (const c of list) {
    const p = c.plumbing;
    const advertises = c.usage.some((l) => l.includes("--json"));
    if (!p) {
      if (c.group === "plumbing" && advertises) faults.push(`${c.name}: a plumbing command with --json declares no schema number and exits (add \`plumbing\`)`);
      continue;
    }
    if (!Number.isInteger(p.schema) || p.schema < 1) faults.push(`${c.name}: schema must be a whole number from 1`);
    if (!advertises) faults.push(`${c.name}: declares a plumbing contract but its usage does not show --json`);
    const codes = Object.entries(p.exits);
    if (!codes.length || !(0 in p.exits)) faults.push(`${c.name}: its exits must be declared, including 0`);
    for (const [code, what] of codes) if (!Number.isInteger(Number(code)) || !what.trim()) faults.push(`${c.name}: exit ${code} needs a whole-number code and a meaning`);
  }
  return faults;
}

const plumbing = COMMANDS.all.filter((c) => c.plumbing);

test("the registry declares plumbing: a schema number and exits for each, and a plumbing command with --json cannot omit them", () => {
  expect(plumbing.map((c) => c.name).sort()).toEqual(["atlas", "capabilities", "db", "decide", "explain", "gate", "lint", "measure", "next", "pins", "profile", "ratchets", "register", "repo", "run", "state", "stats", "support", "verify"]);
  expect(plumbingFaults(COMMANDS.all)).toEqual([]);
  const base = { name: "newone", group: "plumbing", family: "proof", mode: "show", summary: "a command added later, as a fixture", usage: ["newone [--json]"], run: async () => 0 } as Command;
  expect(plumbingFaults([base])[0]).toContain("declares no schema number and exits");
  expect(plumbingFaults([{ ...base, plumbing: { schema: 0, json: "object", exits: { 0: "ok" } } }])[0]).toContain("schema must be a whole number");
  expect(plumbingFaults([{ ...base, plumbing: { schema: 1, json: "object", exits: {} } }])[0]).toContain("exits must be declared");
  expect(plumbingFaults([{ ...base, plumbing: { schema: 1, json: "object", exits: { 1: "no" } } }])[0]).toContain("including 0");
  expect(plumbingFaults([{ ...base, usage: ["newone"], plumbing: { schema: 1, json: "object", exits: { 0: "ok" } } }])[0]).toContain("does not show --json");
  expect(plumbingFaults([{ ...base, plumbing: { schema: 1, json: "object", exits: { 0: "ok" } } }])).toEqual([]);
  // The group's other commands speak a wire protocol: they carry no contract.
  expect(COMMANDS.all.filter((c) => c.group === "plumbing" && !c.plumbing).map((c) => c.name).sort()).toEqual(["kernel", "mcp"]);
  // NS-469: the three reads hsr answers too, and the list that was a bare array.
  for (const name of ["register", "atlas", "lint", "capabilities"]) expect(COMMANDS.find(name)!.plumbing?.schema).toBe(1);
});

test("each plumbing command's --json carries its schema number, and it exits with a declared code", () => {
  for (const c of plumbing) {
    const p = c.plumbing!;
    const r = hs(...(p.probe ?? typedAs(c).split(" ")), "--json");
    expect(Object.keys(p.exits).map(Number)).toContain(r.code!);
    const lines = r.out.split("\n").filter((l) => l.trim());
    // An object is one document; a stream's schema is on its final line, the receipt.
    const doc = JSON.parse(p.json === "object" ? r.out : lines.at(-1)!) as Record<string, unknown>;
    expect([c.name, doc.schema]).toEqual([c.name, p.schema]);
    if (p.json === "ndjson") {
      expect(doc.type).toBe("receipt");
      for (const l of lines.slice(0, -1)) expect(JSON.parse(l).schema).toBeUndefined();
    }
  }
});

test("gate --json lists the gates with the schema beside their names", () => {
  const r = hs("gate", "--json");
  expect(r.code).toBe(0);
  const doc = JSON.parse(r.out) as Record<string, unknown>;
  expect(doc.schema).toBe(COMMANDS.find("gate")!.plumbing!.schema);
  expect(doc.verify).toBeDefined();
});

test("a failing check exits 1, a refused use exits 2, an unknown capability exits 1; each is a declared code", () => {
  writeFileSync(join(root, ".haystack"), readFileSync(join(root, ".haystack"), "utf8") + '\n[pin.always-fails]\ncommand = "false"\n');
  try {
    const bad = hs("pins", "--run", "--json");
    expect(bad.code).toBe(1);
    expect(JSON.parse(bad.out.trim().split("\n").at(-1)!).schema).toBe(COMMANDS.find("pins")!.plumbing!.schema);
    expect(Object.keys(COMMANDS.find("pins")!.plumbing!.exits).map(Number)).toContain(1);
  } finally {
    writeFileSync(join(root, ".haystack"), readFileSync(join(root, ".haystack"), "utf8").replace('\n[pin.always-fails]\ncommand = "false"\n', ""));
  }
  expect(hs("run", "--json").code).toBe(2);
  expect(hs("explain", "nope", "--json").code).toBe(1);
});

test("the page of a plumbing command (hs help NAME) shows its schema number and every exit code", () => {
  for (const c of plumbing) {
    const page = manPage(c, COMMANDS);
    expect(page).toContain(`"schema": ${c.plumbing!.schema}`);
    for (const [code, what] of Object.entries(c.plumbing!.exits)) expect(page).toContain(`${code}  ${what}`);
  }
  expect(hs("help", "verify").out).toContain("exits     0  ");
});

test("docs/haystack/plumbing.md names every plumbing command", () => {
  const doc = readFileSync(join(import.meta.dir, "../../../../docs/haystack/plumbing.md"), "utf8");
  for (const c of plumbing) expect(doc).toContain(`\`${c.name}\``);
});

test("hs's own porcelain does not read another hs command's prose: the files that start hs are known, and none parses what it prints", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") ? [join(dir, e.name)] : []));
  const starters = files(SRC).filter((f) => /\bselfArgv\(\)/.test(readFileSync(f, "utf8"))).map((f) => f.slice(SRC.length + 1)).sort();
  // Every file that starts hs does so by selfArgv (self.ts; e2e/binary.e2e.test.ts holds that). A new starter must be added here after review.
  // land: git's merge driver (hs register merge, no stdout read). release: the gate's exit code decides; its last line is only quoted.
  // adopt and shadow: exit codes and --json.
  // mcp: the server started again once its code has changed (mcp.ts relaying): JSON-RPC passed through, no prose.
  // later: hs verify's own long task, run in the background: its exit code, and what it printed is quoted when it did not pass.
  expect(starters).toEqual(["adopt.ts", "commands/core/release.ts", "commands/plumbing/mcp.ts", "land-batch.ts", "later.ts", "shadow.ts"]);
});
