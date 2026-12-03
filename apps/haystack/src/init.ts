// hs init: read what a repository already declares (package scripts, a support wrapper such as script/support,
// tests, CI workflows, a register in its own words, held baselines) and propose a .haystack that names it. Nothing
// is invented: every support task points at a command the repository already runs, and the register keeps its
// own file, columns and words.

import { Glob } from "bun";
import { statSync } from "node:fs";
import { join } from "node:path";
import { workflow } from "./ci.ts";
import { parseRegister, STATE_WORDS, stateOf } from "./register.ts";

export interface Discovery {
  manager: "bun" | "npm" | "pnpm" | "yarn" | undefined;
  scripts: Record<string, string>;
  testFiles: number;
  ci: { file: string; runs: string[] }[];
  /** The first register found (kept for callers that want one). */
  register: string | undefined;
  /** Markdown files with a table that has an `id` and a status column, most register-like first. */
  registers: string[];
  /** Every state word the registers use, and which state it means (undefined: nobody knows yet). */
  states: { word: string; state: string | undefined; count: number }[];
  /** A support wrapper the repository already uses (script/support, bin/dev …) and its commands. */
  wrapper: { path: string; commands: string[] } | undefined;
  /** Held numbers: JSON baselines, ratchets and censuses already checked in. */
  baselines: string[];
}

// Where a repository keeps its own door: a script that takes a command word (script/support land, bin/dev test).
const WRAPPERS = ["script/support", "scripts/support", "bin/support", "script/dev", "scripts/dev", "bin/dev", "script/run", "scripts/run", "bin/run", "script/task", "scripts/task"];
// Commands that are the wrapper talking about itself.
const SELF = new Set(["help", "usage", "-h", "--help", "*"]);
const REGISTER_NAMES = /(register|backlog|bugs|issues|defects|todo|tasks|tickets|punchlist|roadmap)/i;

/** The command words of a wrapper script: shell `case` arms (`land)`, `test|t)`), else none. */
export function wrapperCommands(text: string): string[] {
  const out: string[] = [];
  let inCase = 0;
  for (const line of text.split("\n")) {
    if (/^\s*case\b.*\bin\s*$/.test(line)) inCase++;
    else if (/^\s*esac\b/.test(line)) inCase = Math.max(0, inCase - 1);
    else if (inCase === 1) {
      const m = /^\s*([A-Za-z0-9_:*"'|-]+(?:\s*\|\s*[A-Za-z0-9_:*"'-]+)*)\)/.exec(line);
      if (!m) continue;
      const names = m[1]!.split("|").map((w) => w.trim().replace(/^["']|["']$/g, ""));
      const name = names.find((w) => !SELF.has(w));
      if (name && !names.some((w) => SELF.has(w)) && !out.includes(name)) out.push(name);
    }
  }
  return out;
}


const LOCKFILES = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
] as const;

// npm lifecycle hooks run on their own; naming them as support would be noise.
const LIFECYCLE = /^(pre|post)|^(install|prepare|prepublishOnly|prepack|postpack)$/;

const exists = (root: string, path: string) => Bun.file(join(root, path)).exists();

async function count(root: string, pattern: string, limit = 1000): Promise<string[]> {
  const out: string[] = [];
  for await (const p of new Glob(pattern).scan({ cwd: root, dot: false })) {
    if (p.includes("node_modules/")) continue;
    out.push(p);
    if (out.length >= limit) break;
  }
  return out.sort();
}

// `run:` steps of a GitHub Actions workflow, single-line or block (`run: |`).
export function workflowRuns(text: string): string[] {
  const runs: string[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (!m) continue;
    const value = m[2]!.trim();
    if (value && !/^[|>][-+]?$/.test(value)) {
      runs.push(value.replace(/^(["'])(.*)\1$/, "$2"));
      continue;
    }
    const indent = m[1]!.length;
    while (i + 1 < lines.length && (lines[i + 1]!.trim() === "" || lines[i + 1]!.search(/\S/) > indent)) {
      const line = lines[++i]!.trim();
      if (line && !line.startsWith("#")) runs.push(line);
    }
  }
  return runs;
}

export async function discover(root: string): Promise<Discovery> {
  let manager: Discovery["manager"];
  for (const [file, pm] of LOCKFILES)
    if (await exists(root, file)) {
      manager = pm;
      break;
    }
  let scripts: Record<string, string> = {};
  const pkg = Bun.file(join(root, "package.json"));
  if (await pkg.exists()) {
    scripts = ((await pkg.json()) as { scripts?: Record<string, string> }).scripts ?? {};
    manager ??= "npm";
  }
  const testFiles = (await count(root, "**/*.{test,spec}.{ts,tsx,js,jsx,mjs,cjs}")).length;
  const ci: Discovery["ci"] = [];
  for (const file of await count(root, ".github/workflows/*.{yml,yaml}"))
    ci.push({ file, runs: workflowRuns(await Bun.file(join(root, file)).text()) });
  // Registers: any Markdown table with an id column and a status column, the register-like names first.
  const registers: string[] = [];
  const said = new Map<string, number>();
  for (const file of await count(root, "**/*.md", 2000)) {
    if (/(^|\/)(CHANGELOG|LICENSE)/i.test(file)) continue;
    const all = parseRegister(await Bun.file(join(root, file)).text(), file);
    const rows = all.filter((r) => "status" in r.cells || "state" in r.cells);
    // A table of ids with a status column is a register; so is any id table in a file named like one.
    if (!rows.length && !(REGISTER_NAMES.test(file) && (all.length || /^\|.*\bid\b/im.test(await Bun.file(join(root, file)).text())))) continue;
    registers.push(file);
    for (const r of rows) {
      const word = (r.cells.status ?? r.cells.state ?? "").replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase();
      if (word) said.set(word, (said.get(word) ?? 0) + 1);
    }
  }
  registers.sort((a, b) => Number(REGISTER_NAMES.test(b)) - Number(REGISTER_NAMES.test(a)) || a.localeCompare(b));
  const states = [...said].map(([word, n]) => ({ word, state: stateOf(word, STATE_WORDS), count: n })).sort((a, b) => b.count - a.count);
  let wrapper: Discovery["wrapper"];
  for (const path of WRAPPERS) {
    if (!(await exists(root, path))) continue;
    if (!(statSync(join(root, path)).mode & 0o111)) continue;
    wrapper = { path, commands: wrapperCommands(await Bun.file(join(root, path)).text()) };
    break;
  }
  // Held numbers: files named for it anywhere, and anything in a ratchets/ or baselines/ folder.
  const baselines = [...new Set([...(await count(root, "**/*{baseline,ratchet,census}*.json", 200)), ...(await count(root, "**/{ratchets,baselines}/*.json", 200))])].sort();
  return { manager, scripts, testFiles, ci, register: registers[0], registers, states, wrapper, baselines };
}

// TOML bare keys allow [A-Za-z0-9_-]; `test:e2e` becomes `test-e2e`.
const key = (name: string) => name.replace(/[^A-Za-z0-9_-]+/g, "-");
const str = (s: string) => JSON.stringify(s);

export function propose(d: Discovery): string {
  const out = ["# Proposed by `hs init` from what this repository already declares. Review before keeping.", ""];
  const registers = d.registers ?? (d.register ? [d.register] : []);
  if (!registers.length) out.push("[register]", 'sources = ["docs/register.md"]   # not there yet: hs register add --id ID --what "…" --apply starts it', "");
  if (registers.length) {
    out.push("[register]", `sources = [${registers.map(str).join(", ")}]`);
    // The register's own words for its states, so they stay as written and `hs register set --state closed` writes
    // the repository's word. Common words are known without saying; these are the ones this register uses.
    const own = (d.states ?? []).filter((s) => s.state && s.word !== s.state);
    const unknown = (d.states ?? []).filter((s) => !s.state);
    if (own.length || unknown.length) {
      const by: Record<string, string[]> = {};
      for (const s of own) (by[s.state!] ??= []).push(s.word);
      const parts = Object.keys(STATE_WORDS).filter((k) => by[k]).map((k) => `${k} = [${by[k]!.map(str).join(", ")}]`);
      out.push(`states = { ${parts.join(", ")} }`);
      if (unknown.length) out.push(`# These words are not known yet; add each under the state it means: ${unknown.map((s) => str(s.word)).join(", ")}`);
    }
    out.push("");
  }
  const run = (name: string) => (d.manager === "npm" && name === "test" ? "npm test" : `${d.manager ?? "npm"} run ${name}`);
  // The repository's own door comes first: script/support land stays the way this repository lands.
  const wrapped = d.wrapper?.commands ?? [];
  // Words after the task name (`hs land feature-x`) reach the wrapper as "$@".
  const tasks: [string, string, string][] = wrapped.map((c) => [key(c), `${d.wrapper!.path} ${c}`, `${d.wrapper!.path} ${c} "$@"`]);
  const viaWrapper = (cmd: string) => !!d.wrapper && wrapped.some((c) => cmd.trim().replace(/^\.\//, "") === `${d.wrapper!.path} ${c}`);
  for (const n of Object.keys(d.scripts).filter((n) => !LIFECYCLE.test(n))) {
    if (viaWrapper(d.scripts[n]!) || tasks.some(([k]) => k === key(n))) continue;
    tasks.push([key(n), `package.json script "${n}": ${d.scripts[n]}`, run(n)]);
  }
  if (!tasks.some(([n]) => n === "test") && d.testFiles && d.manager === "bun")
    tasks.unshift(["test", `Run the ${d.testFiles} test files with bun test`, "bun test"]);
  // A command that lands, merges, releases or pushes changes the repository (or the world); say so.
  const writes = (name: string) => /^(land|ship|merge|batch|release|deploy|publish|push|tag|fix|format|fmt|bump|version)\b/.test(name);
  for (const [name, description, command] of tasks)
    out.push(`[support.${name}]`, `description = ${str(description)}`, `command = ${str(command)}`, `permissions = [${writes(name) ? '"repository:write"' : '"repository:read"'}]`, "");
  if (!tasks.length) out.push("# No package scripts or test files found; add [support.NAME] tasks by hand.", "");
  const lander = wrapped.find((c) => /^(land|ship|merge)$/.test(c));
  if (lander) out.push(`[land]`, `support = ${str(key(lander))}   # hs land CHANGE runs ${d.wrapper!.path} ${lander}`, "");
  if (d.baselines?.length)
    out.push(`# Held numbers already checked in: ${d.baselines.join(", ")}.`, "# To gate on one, `hs ratchet add NAME --command CMD` where CMD prints today's reading.", "");
  for (const { file, runs } of d.ci) {
    out.push(`# CI ${file} runs:`, ...(runs.length ? runs.map((r) => `#   ${r}`) : ["#   (no run steps)"]));
    const covered = new Set(tasks.flatMap(([, , c]) => [c, c.replace(/ "\$@"$/, "")]));
    const missing = runs.filter((r) => !covered.has(r));
    if (missing.length) out.push("#   steps not named above could become support tasks or pins.");
    out.push("");
  }
  return out.join("\n").trimEnd() + "\n";
}

/** The script names a repository runs as its fast check, best first: hs verify goes in front of the first one found. */
const CHECKS = ["check:fast", "check", "verify", "ci", "test:ci", "precommit", "test"];

/** The CI workflow hs init proposes: the same one hs ci --workflow writes (verify, then a PR comment). */
export const WORKFLOW = workflow("hs");

export interface Wiring {
  /** package.json with a haystack script, and hs verify first in the fast check. */
  packageJson?: { path: string; next: string; says: string[] };
  /** A CI workflow that runs hs verify, when no workflow does yet. */
  workflow?: { path: string; text: string };
}

/**
 * How to wire Haystack into what the repository already runs (the gists' integration: one script, first in the fast
 * check): a `haystack` script, `hs verify &&` in front of the check script, and a CI step. Nothing that is there already.
 */
export async function wiring(root: string, d: Discovery): Promise<Wiring> {
  const out: Wiring = {};
  const pkg = Bun.file(join(root, "package.json"));
  if (await pkg.exists()) {
    const text = await pkg.text();
    const json = JSON.parse(text) as { scripts?: Record<string, string> };
    const scripts = (json.scripts ??= {});
    const says: string[] = [];
    if (!Object.values(scripts).some((c) => /\bhs verify\b|\bhaystack verify\b/.test(c))) {
      scripts.haystack = "hs verify";
      says.push('add "haystack": "hs verify"');
      const check = CHECKS.find((n) => scripts[n]);
      if (check) {
        scripts[check] = `hs verify && ${scripts[check]}`;
        says.push(`put hs verify first in "${check}": hs verify && …`);
      }
    }
    if (says.length) {
      const indent = /\n( +)"/.exec(text)?.[1]?.length ?? 2;
      out.packageJson = { path: "package.json", next: `${JSON.stringify(json, null, indent)}\n`, says };
    }
  }
  const covered = d.ci.some(({ runs }) => runs.some((r) => /\bhs verify\b|\bhaystack verify\b|run haystack\b/.test(r)));
  if (!covered && !(await Bun.file(join(root, ".github/workflows/haystack.yml")).exists())) out.workflow = { path: ".github/workflows/haystack.yml", text: WORKFLOW };
  return out;
}

export async function init(root: string, apply: boolean): Promise<number> {
  const d = await discover(root);
  const text = propose(d);
  const wire = await wiring(root, d);
  const target = Bun.file(join(root, ".haystack"));
  const exists = await target.exists();
  if (!apply) {
    console.log(text);
    if (wire.packageJson || wire.workflow) {
      console.log("# Wire it into what this repository already runs:");
      for (const s of wire.packageJson?.says ?? []) console.log(`#   package.json: ${s}`);
      if (wire.workflow) console.log(`#   ${wire.workflow.path}: on each pull request, install hs, run hs verify, comment touched pins and ratchet deltas`);
      console.log("");
    }
    console.log(`${exists ? "dry run: .haystack exists and will be left alone" : "dry run: --apply writes .haystack"}${wire.packageJson || wire.workflow ? ", and the wiring above" : ""}`);
    return 0;
  }
  if (!exists) {
    await Bun.write(target, text);
    console.log("wrote .haystack");
  } else console.log(".haystack exists; left alone");
  if (wire.packageJson) {
    await Bun.write(join(root, wire.packageJson.path), wire.packageJson.next);
    console.log(`package.json: ${wire.packageJson.says.join("; ")}`);
  }
  if (wire.workflow) {
    await Bun.write(join(root, wire.workflow.path), wire.workflow.text);
    console.log(`wrote ${wire.workflow.path}: hs verify on every push and pull request`);
  }
  // What a newcomer does next (a cold test found newcomers stopped here without ever seeing the meter).
  console.log("\nnext: hs verify (the cheap gate) · hs health (how the project is, 0–100) · hs ideas (what else hs can hold)");
  return 0;
}
