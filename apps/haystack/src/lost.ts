// NS-390: a path that was committed and is gone is lost, not new.
import { existsSync } from "node:fs";

/** The short sha of the last commit that held `path`, when it is not on disk now; undefined if it never was committed (or no git). */
export function lostAt(root: string, path: string): string | undefined {
  if (existsSync(`${root}/${path}`)) return undefined;
  const r = Bun.spawnSync(["git", "log", "-1", "--diff-filter=AM", "--format=%h", "--", path], { cwd: root, stdout: "pipe", stderr: "pipe" });
  const sha = r.exitCode === 0 ? r.stdout.toString().trim() : "";
  return sha || undefined;
}
