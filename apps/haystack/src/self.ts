import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Whether this hs is a compiled binary: its sources are embedded, under a path that exists nowhere else. */
export const compiled = /^(\/\$bunfs\/|[A-Z]:[\\/]~BUN[\\/])/.test(import.meta.dir);

/**
 * The argv that starts this same hs again as a child: a compiled hs is its own executable; from source it is bun and cli.ts. Every child hs starts here:
 * a compiled hs given cli.ts's embedded path takes it for a command, which left lanes out of landings in every release from v0.3.0 to v0.3.11 (NS-674).
 */
export const selfArgv = (): string[] => (compiled ? [process.execPath] : [process.execPath, join(import.meta.dir, "cli.ts")]);

/**
 * What a long-lived process was started from, by a cheap look (a few milliseconds): the program file of a compiled hs, which `hs update`
 * replaces, or the names, sizes and times of hs's own sources. A server that finds it changed holds old modules that new files would load beside.
 */
export function builtFrom(): string {
  const home = join(import.meta.dir, "../../..");
  const files = compiled ? [process.execPath] : ["apps/haystack/src", "packages"].flatMap((top) =>
    readdirSync(join(home, top), { recursive: true, encoding: "utf8" }).filter((f) => /\.(tsx?|json)$/.test(f) && !/\.test\.|node_modules/.test(f)).map((f) => join(home, top, f)));
  return String(Bun.hash(files.map((f) => { const s = statSync(f, { throwIfNoEntry: false }); return `${f}:${s?.ino}:${s?.size}:${s?.mtimeMs}`; }).join("\n")));
}
