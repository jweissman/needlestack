// The whole suite's hs (NS-675). A test starts hs as [bun, cli.ts, …], which opens 111 source files each time; on a managed Mac its security agents
// inspect every one, and the suite starts hs thousands of times. So the parallel suite's workers start the compiled hs in its place, which is one file and
// is what an adopter runs. One test file run alone still starts from source, and so do hs's wrapper (bin/hs run as a program) and the parity gate.
// It cannot be stale: it is kept under a digest of everything it is built from, and of the version it will say it is.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { FLAGS, compile, stamp } from "../scripts/build-hs.ts";

const HOME = join(import.meta.dir, "..");
const DAY = 86_400_000;

/** A digest of what the binary is built from: every file of hs and the packages, the build script, bun, and the stamp. */
export function digest(home = HOME, said = stamp()): string {
  const h = new Bun.CryptoHasher("sha256").update(`${Bun.version}\0${Bun.revision}\0${FLAGS.join(" ")}\0${said}\0`);
  for (const dir of ["apps/haystack", "packages", "scripts/build-hs.ts", "package.json", "tsconfig.json", "bun.lock"]) {
    const at = join(home, dir);
    if (!existsSync(at)) continue;
    const files = statSync(at).isDirectory() ? (readdirSync(at, { recursive: true }) as string[]).filter((f) => !/\.test\.ts$|(^|\/)node_modules(\/|$)/.test(f)).sort() : [""];
    for (const f of files) if (statSync(join(at, f)).isFile()) h.update(`${dir}/${f}\0`).update(readFileSync(join(at, f))).update("\0");
  }
  return h.digest("hex").slice(0, 24);
}

/** The compiled hs of these sources, built by whichever worker comes first; undefined when it could not be had, and tests then start hs from source. */
export async function compiledHs(under: string): Promise<string | undefined> {
  const kept = join(under, "needlestack-hs");
  const dir = join(kept, digest());
  const hs = join(dir, "hs");
  if (existsSync(hs)) return hs;
  mkdirSync(kept, { recursive: true });
  const building = `${dir}.building`;
  try {
    mkdirSync(building);
  } catch {
    for (let i = 0; i < 600 && existsSync(building); i++) await Bun.sleep(50);
    return existsSync(hs) ? hs : undefined;
  }
  try {
    for (const old of readdirSync(kept)) if (Date.now() - statSync(join(kept, old)).mtimeMs > DAY) rmSync(join(kept, old), { recursive: true, force: true });
    await compile(building);
    renameSync(building, dir);
    return hs;
  } catch (e) {
    console.error(`the suite runs hs from source: ${(e as Error).message.split("\n")[0]}`);
    rmSync(building, { recursive: true, force: true });
    return existsSync(hs) ? hs : undefined;
  }
}

/** `argv` with the compiled hs in place of bun and this checkout's cli.ts (or bin/hs, which imports it). Anything else is left alone. */
export function withCompiled(argv: unknown, hs: string, home = HOME): unknown {
  if (!Array.isArray(argv) || argv[0] !== process.execPath || typeof argv[1] !== "string") return argv;
  const entry = resolve(argv[1]);
  return entry === resolve(home, "apps/haystack/src/cli.ts") || entry === resolve(home, "bin/hs") ? [hs, ...argv.slice(2)] : argv;
}
