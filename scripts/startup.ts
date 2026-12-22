// What hs costs before it does anything (NS-664): every read the native front door hands over pays this first.
//   bun scripts/startup.ts             a table: the compiled hs beside an empty compiled program, milliseconds
//   bun scripts/startup.ts --ratio     ONE number, for [measure.startup]: hs --version as a multiple of the empty program, over that multiple's baseline here
//   bun scripts/startup.ts --hold      what CI runs: the same number against [gate.release]'s own limit; exit 1 over it
//   bun scripts/startup.ts --modules   ONE number, for [measure.startup_modules]: the modules cli.ts loads before it knows the command
// The two programs are timed in turn and each keeps its fastest run: load lengthens some runs and shortens none, and what
// is left of it falls on both, so the ratio holds where milliseconds would not. The module count never varies.
// The multiple is a platform's own: an empty program takes 3 ms on Linux and more than twice that on a Mac, while hs takes 12 to 15 ms on both.
// So each is read against its own baseline: one limit for both, set on a Mac, refused v0.3.11 on Linux with nothing slower.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { compile, FLAGS } from "./build-hs.ts";

const HOME = join(import.meta.dir, "..");
const RUNS = 25;

/** hs --version over an empty program, with bytecode, when set (2026-12-22). Without bytecode it was 3.7 on darwin and 22 on linux: more than twice either. */
export const BASELINE: Record<string, number> = { darwin: 1.67, linux: 4.8 };

/** A multiple as a share of its platform's baseline. A platform with none is an error: unknown, never a pass. */
export function overBaseline(multiple: number, platform: string = process.platform): number {
  const base = BASELINE[platform];
  if (!base) throw new Error(`no startup baseline for ${platform}: measure one with bun scripts/startup.ts and add it to BASELINE`);
  return multiple / base;
}

/** The release gate's limit on startup, from .haystack's text: the number is kept there only. */
export function limitIn(config: string): number {
  const m = config.match(/^\s*"measure:startup <= ([\d.]+)"/m);
  if (!m) throw new Error(".haystack's [gate.release] has no measure:startup limit");
  return Number(m[1]);
}

/** Every module loaded with `entry` before a line of it runs: its static imports, and theirs. Files as full paths, packages by name. */
export function loadedWith(entry: string): Set<string> {
  const seen = new Set([resolve(entry)]);
  const scan = new Bun.Transpiler({ loader: "ts" });
  for (const file of seen) {
    if (!file.startsWith("/") || !file.endsWith(".ts")) continue;
    for (const i of scan.scanImports(readFileSync(file, "utf8").replace(/^#!.*/, "")))
      if (i.kind === "import-statement") seen.add(i.path.startsWith(".") ? resolve(dirname(file), i.path) : i.path);
  }
  return seen;
}

/** Each command's fastest run in milliseconds, taken in turn. */
export function fastest(commands: Record<string, string[]>, runs = RUNS, cwd = HOME): Record<string, number> {
  const best: Record<string, number> = {};
  for (let k = 0; k < runs; k++)
    for (const [name, argv] of Object.entries(commands)) {
      const t = performance.now();
      const r = Bun.spawnSync(argv, { cwd, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      if (r.exitCode !== 0) throw new Error(`${argv.join(" ")} exited ${r.exitCode}`);
      best[name] = Math.min(best[name] ?? Infinity, performance.now() - t);
    }
  return best;
}

if (import.meta.main) {
  if (process.argv.includes("--modules")) console.log([...loadedWith(join(HOME, "apps/haystack/src/cli.ts"))].filter((m) => m.startsWith("/")).length);
  else {
    const dir = mkdtempSync(join(tmpdir(), "hs-startup-"));
    try {
      const hs = await compile(dir);
      writeFileSync(join(dir, "empty.ts"), "console.log(1);\n");
      const empty = join(dir, "empty");
      const built = Bun.spawnSync([process.execPath, "build", ...FLAGS, join(dir, "empty.ts"), "--outfile", empty], { cwd: dir, stdout: "ignore", stderr: "pipe" });
      if (built.exitCode !== 0) throw new Error(built.stderr.toString());
      const hold = process.argv.includes("--hold");
      if (hold || process.argv.includes("--ratio")) {
        const t = fastest({ empty: [empty], hs: [hs, "--version"] });
        const at = overBaseline(t.hs! / t.empty!);
        if (!hold) console.log(at.toFixed(2));
        else {
          const limit = limitIn(readFileSync(join(HOME, ".haystack"), "utf8"));
          console.log(`startup ${at.toFixed(2)} × baseline on ${process.platform}, limit ${limit}: hs ${t.hs!.toFixed(1)} ms, an empty program ${t.empty!.toFixed(1)} ms`);
          if (at > limit) process.exitCode = 1;
        }
      } else {
        const t = fastest({ "an empty program": [empty], "hs --version": [hs, "--version"], "hs register": [hs, "register"], "hs next": [hs, "next"] });
        for (const [name, ms] of Object.entries(t)) console.log(`${name.padEnd(18)} ${ms.toFixed(1).padStart(6)} ms  ${(ms / t["an empty program"]!).toFixed(1)}×`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
