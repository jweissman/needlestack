// hs init: read what a repository already declares (package scripts, tests, CI
// workflows, a register) and propose a .haystack that names it. Nothing is
// invented: every support task points at a command the repository already runs.

import { Glob } from "bun";
import { join } from "node:path";

export interface Discovery {
  manager: "bun" | "npm" | "pnpm" | "yarn" | undefined;
  scripts: Record<string, string>;
  testFiles: number;
  ci: { file: string; runs: string[] }[];
  register: string | undefined;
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
  const register = (await exists(root, "docs/register.md")) ? "docs/register.md" : undefined;
  return { manager, scripts, testFiles, ci, register };
}

// TOML bare keys allow [A-Za-z0-9_-]; `test:e2e` becomes `test-e2e`.
const key = (name: string) => name.replace(/[^A-Za-z0-9_-]+/g, "-");
const str = (s: string) => JSON.stringify(s);

export function propose(d: Discovery): string {
  const out = ["# Proposed by `hs init` from what this repository already declares. Review before keeping.", ""];
  if (d.register) out.push("[register]", `sources = [${str(d.register)}]`, "");
  const run = (name: string) => (d.manager === "npm" && name === "test" ? "npm test" : `${d.manager ?? "npm"} run ${name}`);
  const tasks: [string, string, string][] = Object.keys(d.scripts)
    .filter((n) => !LIFECYCLE.test(n))
    .map((n) => [key(n), `package.json script "${n}": ${d.scripts[n]}`, run(n)]);
  if (!tasks.some(([n]) => n === "test") && d.testFiles && d.manager === "bun")
    tasks.unshift(["test", `Run the ${d.testFiles} test files with bun test`, "bun test"]);
  for (const [name, description, command] of tasks)
    out.push(`[support.${name}]`, `description = ${str(description)}`, `command = ${str(command)}`, `permissions = ["repository:read"]`, "");
  if (!tasks.length) out.push("# No package scripts or test files found; add [support.NAME] tasks by hand.", "");
  for (const { file, runs } of d.ci) {
    out.push(`# CI ${file} runs:`, ...(runs.length ? runs.map((r) => `#   ${r}`) : ["#   (no run steps)"]));
    const covered = new Set(tasks.map(([, , c]) => c));
    const missing = runs.filter((r) => !covered.has(r));
    if (missing.length) out.push("#   steps not named above could become support tasks or pins.");
    out.push("");
  }
  return out.join("\n").trimEnd() + "\n";
}

export async function init(root: string, apply: boolean): Promise<number> {
  const text = propose(await discover(root));
  const target = Bun.file(join(root, ".haystack"));
  if (!apply) {
    console.log(text);
    console.log((await target.exists()) ? "dry run: .haystack exists; --apply will not overwrite it" : "dry run: re-run with --apply to write .haystack");
    return 0;
  }
  if (await target.exists()) {
    console.error(".haystack exists; left alone (hs init without --apply shows the proposal)");
    return 1;
  }
  await Bun.write(target, text);
  console.log("wrote .haystack");
  return 0;
}
