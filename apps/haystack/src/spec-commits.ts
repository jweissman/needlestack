// The last commits that touched a spec, as of the revision it failed at (NS-942). Git walks the whole history for a spec with fewer than three: 0.7 s of 12,480
// commits on the largest adopter, at each hs verify while its reader mends the failure. At one revision the answer never changes, so it is kept (NS-1054).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gitLater } from "./git.ts";
import { commonDirOf } from "./gitmemo.ts";

const VERSION = 1;
/** The newest answers kept; the older are asked again. */
const MOST = 500;

export interface SpecCommit { sha: string; at: string; subject: string }
interface Asked { spec: string; revision?: string }
export const askedAs = (a: Asked): string => `${a.spec}\0${a.revision}`;

/** By askedAs, each asked once and four at a time. Of none, or of one that names no commit, the answer is HEAD's. */
export async function lastCommits(root: string, all: readonly Asked[]): Promise<Map<string, SpecCommit[]>> {
  const common = commonDirOf(root);
  // A shallow clone may be given its history later.
  const file = common && !existsSync(join(common, "shallow")) ? join(common, "haystack", "spec-commits.json") : undefined;
  let kept: Record<string, SpecCommit[]> = {};
  try {
    const was = file ? (JSON.parse(readFileSync(file, "utf8")) as { version?: number; at?: typeof kept }) : {};
    if (was.version === VERSION && was.at) kept = was.at;
  } catch {} // none yet, or not readable: git is asked
  const learned: typeof kept = {};
  const found = new Map<string, SpecCommit[]>();
  const left = [...new Map(all.map((a) => [askedAs(a), a]))];
  const log = async (commit: string, spec: string) =>
    (await gitLater(root, "log", "-3", "--format=%h%x09%cI%x09%s", commit, "--", spec))?.trim().split("\n").filter(Boolean).map((l) => {
      const [sha, on, ...subject] = l.split("\t");
      return { sha: sha!, at: on!, subject: subject.join("\t") };
    });
  const head = left.length ? (await gitLater(root, "rev-parse", "HEAD"))?.trim() : undefined;
  /** Only what names a commit by its hash stays what it is; a branch moves. Undefined where it names none. */
  const at = async (commit: string, spec: string) => {
    const name = /^[0-9a-f]{7,64}$/.test(commit) ? `${commit} ${spec}` : undefined;
    if (name && Object.hasOwn(kept, name)) return kept[name];
    const said = await log(commit, spec);
    if (said && name) learned[name] = said;
    return said;
  };
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let next = left.pop(); next; next = left.pop()) {
      const [key, { spec, revision }] = next;
      const commit = revision?.replace(/\+.*$/, "");
      found.set(key, (commit && (await at(commit, spec))) || (head && (await at(head, spec))) || []);
    }
  }));
  if (file && Object.keys(learned).length) {
    try {
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify({ version: VERSION, at: Object.fromEntries(Object.entries({ ...kept, ...learned }).slice(-MOST)) }));
      renameSync(temp, file);
    } catch {} // what cannot be kept is asked again
  }
  return found;
}
