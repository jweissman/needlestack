// How hs scales with the register (NS-325): synthetic repositories of 100, 1k and 10k items, timed command by command.
//   bun scripts/scale.ts                 100, 1000, 10000; prints a table
//   bun scripts/scale.ts 100 1000 --json
//   bun scripts/scale.ts --worst          one number: the steepest growth per 10× items, startup taken out (linear ≈ 10)
// Each repository has initiatives, needs, capabilities, an atlas with pins proved by real test names, and history.
// A command whose time grows faster than its items (the ratio column well past 10 per 10×) is the suspect.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HS = join(import.meta.dir, "../apps/haystack/src/cli.ts");

/** A repository with `n` register items, `n/10` capabilities and `n/3` pins; returns its path. */
export function synthetic(n: number, commits = 40): string {
  const root = mkdtempSync(join(tmpdir(), `hs-scale-${n}-`));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=s", "-c", "user.email=s@s", ...a], { cwd: root, stdout: "ignore", stderr: "ignore" });
  git("init", "-q", "-b", "main");
  const caps = Math.max(5, Math.round(n / 10));
  const inits = Math.max(2, Math.round(n / 100));
  const kinds = ["requirement", "requirement", "defect", "friction", "debt"];
  const states = ["open", "open", "closed", "closed", "closed", "active", "held"];
  const rows = ["| id | what | kind | state | pri | capability | initiative | needs | owner |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"];
  for (let i = 1; i <= inits; i++) rows.push(`| I-${i} | initiative ${i} | initiative | ${i % 3 ? "active" : "open"} | P2 |  |  |  |  |`);
  for (let i = 1; i <= n; i++) {
    const needs = i > 20 && i % 7 === 0 ? `S-${i - 13}` : "";
    rows.push(`| S-${i} | item ${i}: the ${["parser", "report", "gate", "cache", "export"][i % 5]} should ${["say why", "be faster", "keep order", "fail closed"][i % 4]} | ${kinds[i % 5]} | ${states[i % 7]} | P${i % 4} | c${i % caps} | I-${1 + (i % inits)} | ${needs} | ${i % 2 ? "agent" : "human"} |`);
  }
  mkdirSync(join(root, "docs"), { recursive: true });
  mkdirSync(join(root, "test"), { recursive: true });
  const atlas = ["# Atlas", "", "## Product", ""];
  const files = Math.max(1, Math.round(n / 300));
  const tests: string[][] = Array.from({ length: files }, () => []);
  for (let c = 0; c < caps; c++) {
    atlas.push(`### c${c}`, "", `- \`c${c}\` capability ${c}`);
    for (let p = 0; p < 3 && c * 3 + p < n / 3; p++) {
      const t = `claim ${c}.${p} holds`;
      const f = (c * 3 + p) % files;
      tests[f]!.push(t);
      atlas.push(`  - pin: claim ${c}.${p} → test/t${f}.test.ts › ${t}`);
    }
    atlas.push("");
  }
  tests.forEach((ts, f) => writeFileSync(join(root, `test/t${f}.test.ts`), `import { test } from "bun:test";\n${ts.map((t) => `test(${JSON.stringify(t)}, () => {});`).join("\n")}\n`));
  writeFileSync(join(root, "docs/atlas.md"), `${atlas.join("\n")}\n`);
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["docs/register.md"]\nkinds = ["initiative", "requirement", "defect", "friction", "debt"]\n\n[atlas]\nsource = "docs/atlas.md"\n');
  // History: the register grows over `commits` commits, as a real one does.
  for (let k = 1; k <= commits; k++) {
    const upto = 2 + inits + Math.round((n * k) / commits);
    writeFileSync(join(root, "docs/register.md"), `# Register\n\n${rows.slice(0, upto).join("\n")}\n`);
    git("add", "-A");
    git("commit", "-qm", `step ${k}`);
  }
  return root;
}

export const COMMANDS: string[][] = [
  ["register", "--json"],
  ["register", "show", "S-7"],
  ["lint"],
  ["atlas", "--json"],
  ["health"],
  ["punchlist"],
  ["sprint", "plan"],
  ["kanban"],
  ["stats"],
  ["verify", "--pure"],
];

/** Milliseconds for each command on a repository, the best of `tries`. */
export function time(root: string, tries = 2): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of COMMANDS) {
    let best = Infinity;
    for (let t = 0; t < tries; t++) {
      const at = performance.now();
      Bun.spawnSync([process.execPath, HS, "--root", root, ...c], { cwd: root, stdout: "ignore", stderr: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
      best = Math.min(best, performance.now() - at);
    }
    out[c.join(" ")] = Math.round(best);
  }
  return out;
}

if (import.meta.main) {
  const sizes = process.argv.slice(2).filter((a) => /^\d+$/.test(a)).map(Number);
  const worst = process.argv.includes("--worst");
  const ns = sizes.length ? sizes : worst ? [1000, 10000] : [100, 1000, 10000];
  const results: Record<number, Record<string, number>> = {};
  for (const n of ns) {
    const root = synthetic(n);
    try {
      results[n] = time(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
  if (worst) {
    // Startup is what the cheapest command costs at the smallest size; growth is measured above it.
    const [a, b] = [results[ns[0]!]!, results[ns.at(-1)!]!];
    const floor = Math.min(...Object.values(a)) * 0.9;
    const per10 = Math.log10(ns.at(-1)! / ns[0]!);
    console.log(Math.max(...Object.keys(a).map((c) => ((b[c]! - floor) / Math.max(1, a[c]! - floor)) ** (1 / per10))).toFixed(1));
  } else if (process.argv.includes("--json")) console.log(JSON.stringify(results, null, 2));
  else {
    console.log(`${"command".padEnd(22)}${ns.map((n) => `${n}`.padStart(9)).join("")}   growth per 10×`);
    for (const c of COMMANDS.map((x) => x.join(" "))) {
      const v = ns.map((n) => results[n]![c]!);
      const growth = v.slice(1).map((x, k) => (x / Math.max(1, v[k]!)).toFixed(1)).join(", ");
      console.log(`${c.padEnd(22)}${v.map((x) => `${x}ms`.padStart(9)).join("")}   ${growth}`);
    }
  }
}
