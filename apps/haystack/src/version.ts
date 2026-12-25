// Which hs this is (NS-273): the version in package.json and the revision of the checkout it runs from. Every receipt
// names it, \`hs --version\` prints it, and the CI workflow hs writes installs exactly this revision.

import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { build } from "../../../packages/protocol/src/build.ts";

export interface ToolVersion {
  name: string;
  version: string;
  /** The short commit, "+dirty" when it has uncommitted changes, or "unknown" outside git and not from a source archive. */
  revision: string;
}

let known: ToolVersion | undefined;

/** Read once per process. A compiled hs says what it was built from; a source archive says the commit it was cut from; any other copy outside git says "unknown" rather than guessing. */
export function toolVersion(): ToolVersion {
  if (known) return known;
  if (build) return (known = { name: "hs", ...build }); // a compiled hs: what it was built from (NS-292)
  const home = join(import.meta.dir, "../../..");
  let version = "unknown";
  try {
    version = (JSON.parse(readFileSync(join(home, "package.json"), "utf8")) as { version?: string }).version ?? "unknown";
  } catch {}
  const stamped = archived(home);
  if (stamped) return (known = { name: "hs", version, revision: stamped });
  // In a recorded run the recorder hands a program a spec started the revision its run asked git for, so no commit alone makes that spec due. Only the
  // recorder sets this, in memory: no variable or file of a person's can, so no receipt of theirs names a revision that git did not.
  const told = (globalThis as { [REVISION]?: [home: string, revision: string] })[REVISION];
  known = { name: "hs", version, revision: told && told[0] === realpathSync(home) ? told[1] : revisionOf(home) };
  return known;
}

/** Where the recorder puts it (spec-reads.ts, which imports nothing of hs's and names this itself). */
const REVISION = Symbol.for("haystack.revision");

/** The revision of the checkout at `home`, as git says it. */
export function revisionOf(home: string): string {
  const r = Bun.spawnSync(["git", "rev-parse", "--short=7", "HEAD"], { cwd: home, stdout: "pipe", stderr: "ignore" });
  // Yes or no, not which files: a recorded spec that starts hs stays proved through a day's edits elsewhere (NS-879).
  const dirty = Bun.spawnSync(["git", "diff", "--quiet", "--no-ext-diff", "HEAD"], { cwd: home, stdout: "ignore", stderr: "ignore" }).exitCode === 1;
  return r.exitCode === 0 ? `${r.stdout.toString().trim()}${dirty ? "+dirty" : ""}` : "unknown";
}

/**
 * The commit a source archive was cut from. git archive, and so GitHub's tarballs and \`bun install github:…#tag\`,
 * replace apps/haystack/REVISION's placeholder with the commit (.gitattributes export-subst). In a checkout the
 * placeholder stays, and git answers instead.
 */
export function archived(home: string): string | undefined {
  try {
    const text = readFileSync(join(home, "apps/haystack/REVISION"), "utf8").trim();
    return /^[0-9a-f]{40}$/.test(text) ? text.slice(0, 7) : undefined;
  } catch {
    return undefined;
  }
}

/** A revision CI can install exactly: a clean commit; undefined for a dirty or unknown one. */
export const pinnable = (t: ToolVersion = toolVersion()) => (/^[0-9a-f]{7,}$/.test(t.revision) ? t.revision : undefined);

