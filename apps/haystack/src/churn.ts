// Which files each commit of the last weeks touched, kept by the commit (NS-943). A commit never changes, and to list the files of a month's 6,000 took
// git half a second of every hs repo, hs domains and hs news on a large repository. Which commits they are is asked of git each time, which is cheap, so a
// rebase, a lane and the day that passes are git's to judge; the files are asked only of commits not seen before.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitLater } from "./git.ts";
import { snap } from "./gitmemo.ts";
import { haystackDir } from "./state.ts";

const FILE = "churn.json";
const VERSION = 1;
/** Commits remembered beside those of the last question: another lane's, and what a rebase left. */
const OTHERS = 5000;

/** Each path once, and each commit's files by their places among them. */
interface Kept { files: string[]; commits: Record<string, number[]> }

const NAMES = ["--name-only", "--no-renames", "--format=%x00%H"];

function kept(dir: string | undefined): Kept {
  try {
    const k = JSON.parse(readFileSync(join(dir!, FILE), "utf8")) as Kept & { version: number };
    if (k.version === VERSION && Array.isArray(k.files) && k.commits) return k;
  } catch {}
  return { files: [], commits: {} };
}

/** What cannot be written is asked of git again. */
function keep(dir: string | undefined, now: Map<string, string[]>, before: Kept): void {
  if (!dir) return;
  const at = new Map<string, number>();
  const place = (file: string) => at.get(file) ?? (at.set(file, at.size), at.size - 1);
  const commits = Object.fromEntries([...now].map(([sha, files]) => [sha, files.map(place)]));
  let others = 0;
  for (const [sha, files] of Object.entries(before.commits)) if (!now.has(sha) && others++ < OTHERS) commits[sha] = files.map((i) => place(before.files[i]!));
  try {
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `${FILE}.${process.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify({ version: VERSION, files: [...at.keys()], commits }));
    renameSync(tmp, join(dir, FILE));
  } catch {}
}

/** The files of each commit in what `git log` says with NAMES. */
const read = (log: string): [string, string[]][] =>
  log.split("\0").slice(1).map((entry) => {
    const [sha, ...files] = entry.split("\n").filter(Boolean);
    return [sha!, files];
  });

/** The files that each commit of the last `days` days touched, as `git log --name-only` lists them; undefined where git cannot say. One report asks once. */
export const touched = (root: string, days: number): Promise<string[][] | undefined> => snap(root, `touched\0${days}`, () => ask(root, days));

async function ask(root: string, days: number): Promise<string[][] | undefined> {
  const dir = haystackDir(root);
  const since = `--since=${days}.days`;
  const before = kept(dir);
  const some = Object.keys(before.commits).length > 0;
  const shas = some ? (await gitLater(root, "log", since, "--format=%H"))?.split("\n").filter(Boolean) : undefined;
  if (some && !shas) return undefined;
  const unseen = shas?.filter((sha) => !Object.hasOwn(before.commits, sha));
  if (unseen && !unseen.length) return shas!.map((sha) => before.commits[sha]!.map((i) => before.files[i]!));
  // A few commits are named to git; many, or all of them, are the one walk it was.
  const log = await (unseen && unseen.length <= 500 ? gitLater(root, "log", "--no-walk=unsorted", ...NAMES, ...unseen) : gitLater(root, "log", since, ...NAMES));
  if (log === undefined) return undefined;
  const found = new Map(read(log));
  const now = new Map((shas ?? [...found.keys()]).map((sha) => [sha, found.get(sha) ?? (before.commits[sha] ?? []).map((i) => before.files[i]!)]));
  keep(dir, now, before);
  return [...now.values()];
}
