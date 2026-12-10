// NS-465: a test never writes to the repository it runs in. A path a test took from hs output (a lane's) is checked to be
// inside the test temp dir before the test writes or commits there; a wrong parse then throws instead of committing into
// the checkout the test ran from. bun test's preload points TMPDIR at a per-run dir, so os.tmpdir() is that root.
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { relative, isAbsolute, resolve } from "node:path";

/** Throws unless dir exists and is inside os.tmpdir() (symlinks resolved on both sides). Returns the resolved dir. */
export function assertUnderTmp(dir: string): string {
  let real: string;
  try {
    real = realpathSync(resolve(dir));
  } catch {
    throw new Error(`refusing to write in ${JSON.stringify(dir)}: not an existing directory (was a path parsed from output?)`);
  }
  const root = realpathSync(tmpdir());
  const rel = relative(root, real);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`refusing to write in ${real}: not under the test temp dir ${root}`);
  return real;
}

/** git in dir with a fixed identity; refuses (throws) unless dir is under the test temp dir. Returns trimmed stdout. */
export function safeGit(dir: string, ...args: string[]): string {
  const cwd = assertUnderTmp(dir);
  const r = Bun.spawnSync(["git", "-c", "user.email=e2e@example.invalid", "-c", "user.name=e2e", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}
