// Which hs this is (NS-273): the version in package.json and the revision of the checkout it runs from. Every receipt
// names it, \`hs --version\` prints it, and the CI workflow hs writes installs exactly this revision.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "../../../packages/protocol/src/build.ts";

export interface ToolVersion {
  name: string;
  version: string;
  /** The short commit, "+dirty" when it has uncommitted changes, or "unknown" outside git. */
  revision: string;
}

let known: ToolVersion | undefined;

/** Read once per process. A compiled hs says what it was built from; a copy outside git says "unknown" rather than guessing. */
export function toolVersion(): ToolVersion {
  if (known) return known;
  if (build) return (known = { name: "hs", ...build }); // a compiled hs: what it was built from (NS-292)
  const home = join(import.meta.dir, "../../..");
  let version = "unknown";
  try {
    version = (JSON.parse(readFileSync(join(home, "package.json"), "utf8")) as { version?: string }).version ?? "unknown";
  } catch {}
  const r = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: home, stdout: "pipe", stderr: "ignore" });
  const dirty = Bun.spawnSync(["git", "status", "--porcelain", "--untracked-files=no"], { cwd: home, stdout: "pipe", stderr: "ignore" }).stdout.toString().trim();
  known = { name: "hs", version, revision: r.exitCode === 0 ? `${r.stdout.toString().trim()}${dirty ? "+dirty" : ""}` : "unknown" };
  return known;
}

/** A revision CI can install exactly: a clean commit; undefined for a dirty or unknown one. */
export const pinnable = (t: ToolVersion = toolVersion()) => (/^[0-9a-f]{7,}$/.test(t.revision) ? t.revision : undefined);

