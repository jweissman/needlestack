// Builds hs as a single binary (NS-292), for a repository without Bun: Python, Go, Ruby.
//   bun scripts/build-hs.ts                 this machine's platform, into dist/
//   bun scripts/build-hs.ts --all           every released platform
//   bun scripts/build-hs.ts --out DIR       somewhere else
// The binary carries the version and revision it was built from; `hs --version` prints them.

import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const TARGETS = ["bun-linux-x64", "bun-linux-arm64", "bun-darwin-x64", "bun-darwin-arm64", "bun-windows-x64"] as const;

/** Bytecode carries the program already parsed, so starting hs takes half as long (NS-664); at top level it needs the esm format. */
export const FLAGS = ["--compile", "--bytecode", "--format=esm", "--no-compile-autoload-bunfig", "--no-compile-autoload-dotenv", "--minify"];

const home = join(import.meta.dir, "..");

/** What the binary says it is: package.json's version and the clean commit, "+dirty" when there is more. */
export function stamp(): string {
  const version = (require(join(home, "package.json")) as { version: string }).version;
  const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: home, stdout: "pipe", stderr: "ignore" }).stdout.toString().trim();
  const rev = git("rev-parse", "--short=7", "HEAD") || "unknown";
  return `${version} ${rev}${git("status", "--porcelain", "--untracked-files=no") ? "+dirty" : ""}`;
}

/** Builds one binary; returns its path. */
export async function compile(out: string, target?: string): Promise<string> {
  const name = target ? `hs-${target.replace(/^bun-/, "")}${target.includes("windows") ? ".exe" : ""}` : "hs";
  const dir = resolve(home, out);
  const file = join(dir, name);
  mkdirSync(dir, { recursive: true });
  const p = Bun.spawnSync(
    [process.execPath, "build", ...FLAGS, `--define`, `HS_BUILD=${JSON.stringify(stamp())}`, ...(target ? [`--target=${target}`] : []), join(home, "apps/haystack/src/cli.ts"), "--outfile", file],
    // bun keeps a file of its own in the folder it runs in until it is done: in the repository that is a changed tree to whoever asks meanwhile (NS-1005).
    { cwd: dir, stdout: "pipe", stderr: "pipe" },
  );
  if (p.exitCode !== 0) throw new Error(`bun build ${target ?? ""} failed:\n${p.stderr.toString()}`);
  return file;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--out");
  const out = at >= 0 ? args[at + 1]! : join(home, "dist");
  for (const t of args.includes("--all") ? TARGETS : [undefined]) console.log(await compile(out, t));
}
