import { join } from "node:path";

/** Whether this hs is a compiled binary: its sources are embedded, under a path that exists nowhere else. */
export const compiled = /^(\/\$bunfs\/|[A-Z]:[\\/]~BUN[\\/])/.test(import.meta.dir);

/**
 * The argv that starts this same hs again as a child: a compiled hs is its own executable; from source it is bun and cli.ts. Every child hs starts here:
 * a compiled hs given cli.ts's embedded path takes it for a command, which left lanes out of landings in every release from v0.3.0 to v0.3.11 (NS-674).
 */
export const selfArgv = (): string[] => (compiled ? [process.execPath] : [process.execPath, join(import.meta.dir, "cli.ts")]);
