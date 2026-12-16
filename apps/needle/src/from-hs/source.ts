// What code a long-running process is running (NS-312). needle serve and hs listen bind to the source they started
// with and stop judging once it moves on; both apps read it here, so neither imports the other for it.

import { statSync } from "node:fs";
import { join } from "node:path";
import { build } from "../../../../packages/protocol/src/build.ts";

/**
 * What the code on disk is now, read fresh on every call (NS-312): the commit, and each tracked source file's size
 * and modification time. A long-running process compares it with what it started from, because a lazy import after
 * an edit loads new code beside old (needle serve once judged a green base red for five hours that way).
 */
export function sourceIdentity(home = join(import.meta.dir, "../../../..")): string {
  if (build) return `${build.revision}:compiled`; // a compiled hs cannot change under itself
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: home, stdout: "pipe", stderr: "ignore" }).stdout.toString().trim();
  const files = Bun.spawnSync(["git", "ls-files", "-z", "--", "apps", "packages", "package.json"], { cwd: home, stdout: "pipe", stderr: "ignore" })
    .stdout.toString()
    .split("\0")
    .filter((f) => /\.(m?[jt]sx?|html|css|json)$/.test(f));
  const h = new Bun.CryptoHasher("sha256").update(head);
  for (const f of files) {
    try {
      const s = statSync(join(home, f));
      h.update(`\n${f} ${s.size} ${s.mtimeMs}`);
    } catch {
      h.update(`\n${f} gone`);
    }
  }
  return `${head.slice(0, 7) || "unknown"}:${h.digest("hex").slice(0, 12)}`;
}

/** Binds a process to the code it started with: changed() names the new identity once the source moves on. */
export function bindSource(read: () => string = sourceIdentity) {
  const at = read();
  return {
    at,
    changed(): string | undefined {
      const now = read();
      return now === at ? undefined : now;
    },
  };
}
