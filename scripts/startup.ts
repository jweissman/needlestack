// What hs costs before it does anything (NS-664): every read the native front door hands over pays this first.
//   bun scripts/startup.ts             a table: the compiled hs beside an empty compiled program, milliseconds
//   bun scripts/startup.ts --ratio     ONE number, for [measure.startup]: hs --version as a multiple of the empty program
//   bun scripts/startup.ts --modules   ONE number, for [measure.startup_modules]: the modules cli.ts loads before it knows the command
// The two programs are timed in turn and each keeps its fastest run: load lengthens some runs and shortens none, and what
// is left of it falls on both, so the ratio holds where milliseconds would not. The module count never varies.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { compile, FLAGS } from "./build-hs.ts";

const HOME = join(import.meta.dir, "..");
const RUNS = 25;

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
      if (process.argv.includes("--ratio")) {
        const t = fastest({ empty: [empty], hs: [hs, "--version"] });
        console.log((t.hs! / t.empty!).toFixed(2));
      } else {
        const t = fastest({ "an empty program": [empty], "hs --version": [hs, "--version"], "hs register": [hs, "register"], "hs next": [hs, "next"] });
        for (const [name, ms] of Object.entries(t)) console.log(`${name.padEnd(18)} ${ms.toFixed(1).padStart(6)} ms  ${(ms / t["an empty program"]!).toFixed(1)}×`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
