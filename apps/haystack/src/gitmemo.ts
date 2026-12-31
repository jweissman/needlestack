// What git answers about a repository that cannot change while one hs process runs, asked once (NS-521).
//
// The git directory and the common directory are found by reading `.git` (a directory, or in a linked worktree a
// `gitdir:` pointer file and its `commondir`): no process, and the same answer `git rev-parse` gives. Only when `.git`
// is not at the root (hs run in a subdirectory) does git itself answer, once.
//
// Answers that do move (HEAD, the status) are remembered only inside `memoScope`, which a read-only report such as
// `hs stats` opens around its one look at the repository; a long-running process never sees a stale HEAD.

import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { forgetBetween, staying, whileSame, whileSameLater } from "./stays.ts";
import { statusStaying } from "./untracked.ts";

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

const dirs = new Map<string, { git: string; common: string }>();
forgetBetween(() => dirs.clear()); // a worktree is removed, and another made at its path

function fromFiles(root: string): { git: string; common: string } | undefined {
  const dot = join(root, ".git");
  try {
    if (statSync(dot).isDirectory()) return { git: dot, common: dot };
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, "utf8"));
    if (!m) return undefined;
    const git = resolve(root, m[1]!.trim());
    const pointer = join(git, "commondir");
    return { git, common: existsSync(pointer) ? resolve(git, readFileSync(pointer, "utf8").trim()) : git };
  } catch {
    return undefined;
  }
}

function dirsOf(root: string): { git: string; common: string } | undefined {
  const known = dirs.get(root);
  if (known) return known;
  let found = fromFiles(root);
  if (!found) {
    const ask = (flag: string) => {
      try {
        const r = Bun.spawnSync(["git", "rev-parse", flag], { cwd: root, stdout: "pipe", stderr: "ignore" });
        const d = r.exitCode === 0 ? r.stdout.toString().trim() : "";
        return d ? (isAbsolute(d) ? d : resolve(root, d)) : undefined;
      } catch {
        return undefined; // the directory is gone: spawning in it fails before git runs
      }
    };
    const git = ask("--git-dir");
    const common = ask("--git-common-dir");
    found = git && common ? { git, common } : undefined;
  }
  if (found) dirs.set(root, found);
  return found;
}

/** This checkout's own git directory (absolute); undefined outside a repository. */
export const gitDirOf = (root: string): string | undefined => dirsOf(root)?.git;

/** The shared git directory, the same from the main checkout and every worktree (absolute); undefined outside a repository. */
export const commonDirOf = (root: string): string | undefined => dirsOf(root)?.common;

/** Where this project is below the top of its checkout: "" for the top itself. */
function below(root: string): string {
  let top = root;
  while (!existsSync(join(top, ".git"))) {
    if (dirname(top) === top) return "";
    top = dirname(top);
  }
  return relative(top, root);
}

/**
 * Where a project's own records are in a git directory. A project that is a folder of a larger one has its own, for src/a.ts and a task named test are others
 * there than at the top (NS-949, NS-957). What is the whole clone's (lanes, landings, notes, GitHub's mirror) is in `haystack` itself. hsr says the same: crates/hsr/src/state.rs.
 */
export const recordsIn = (git: string, root: string): string => {
  const at = below(root);
  return join(git, "haystack", ...(at ? ["within", at] : []));
};

type Kept = Map<string, unknown>;
/**
 * What the reading under way has open. It goes with that reading and what it awaits, and not with the process: of two side by side in a variable of the process,
 * the first to end took the memo from the other, and the last left one open for good, with old answers of git in it (NS-1007).
 */
const open = new AsyncLocalStorage<{ scope?: Kept; untilRun?: Kept; snapshot?: Kept; deps?: Set<string> }>();
const under = open.getStore.bind(open);

/** Runs `f` with git answers that move (HEAD, status) remembered, so one report asks each once. */
export async function memoScope<T>(f: () => Promise<T>): Promise<T> {
  return under()?.scope ? await f() : await open.run({ ...under(), scope: new Map() }, f);
}

/** A memoScope that forgets when the command runs something (NS-666): what ran may have changed the tree, so the receipt asks git again. */
export async function memoUntilRun<T>(f: () => Promise<T>): Promise<T> {
  return memoScope(() => open.run({ ...under(), untilRun: under()!.scope }, f));
}

/** What a snapshot keeps the digest of a check's input files under. */
export const INPUTS = "inputs\0";

/** A task, measure or provider ended: an open memoUntilRun forgets what git said before it. */
export const ranSomething = (): void => {
  const snapshot = under()?.snapshot;
  for (const k of snapshot?.keys() ?? []) if (k.includes(`\0${INPUTS}`)) snapshot!.delete(k);
  const untilRun = under()?.untilRun;
  if (!untilRun) return;
  untilRun.clear();
  asking.delete(untilRun); // what is still being answered was asked before it
};

/** How many times each kind of read really happened in this process: a report's reads are counted so they cannot creep back (NS-609). */
export const reads: Record<string, number> = {};
export const counted = (what: string): void => void (reads[what] = (reads[what] ?? 0) + 1);

/**
 * One request's view of what a report reads (NS-609): the register, the readings log, the receipt ledger, the atlas and its
 * pin declarations, kept evidence and history, each read once and shared by whatever asks next. Only a read opens it; a
 * command that writes never does, and the writers here (a reading, a receipt) forget what they change.
 */
export async function snapshotScope<T>(f: () => Promise<T>): Promise<T> {
  // HAYSTACK_NO_SNAPSHOT=1 reads everything again at each asker, as before: the baseline a test compares output with, and a timing's "before".
  if (process.env.HAYSTACK_NO_SNAPSHOT) return f();
  return under()?.snapshot ? await f() : await open.run({ ...under(), snapshot: new Map() }, f);
}

/** `f()`, kept under `key` for this root while a snapshotScope is open; otherwise just `f()`. */
export function snap<T>(root: string, key: string, f: () => T): T {
  const snapshot = under()?.snapshot;
  if (!snapshot) return f();
  const k = `${root}\0${key}`;
  if (!snapshot.has(k)) snapshot.set(k, f());
  return snapshot.get(k) as T;
}

/** Drops what the snapshot kept under keys starting with `prefix`: a writer says what it changed. */
export function forget(root: string, prefix: string): void {
  const snapshot = under()?.snapshot;
  if (!snapshot) return;
  for (const k of [...snapshot.keys()]) if (k.startsWith(`${root}\0${prefix}`)) snapshot.delete(k);
}

const ids = new WeakMap<object, number>();
let lastId = 0;
/** A number for an object, stable while it lives: a key for what was made from it. */
export const idOf = (o: object): number => {
  if (!ids.has(o)) ids.set(o, ++lastId);
  return ids.get(o)!;
};

/** Runs `f` and says which files it declared it read (dependOn): what a kept report must be checked against (NS-607). */
export async function collectDeps<T>(f: () => Promise<T>): Promise<{ value: T; deps: string[] }> {
  const outer = under()?.deps;
  const mine = new Set<string>();
  try {
    const value = await open.run({ ...under(), deps: mine }, f);
    return { value, deps: [...mine].sort() };
  } finally {
    for (const d of mine) outer?.add(d);
  }
}

/** Declares that the report being computed read this file (absolute path), existing or not. */
export function dependOn(path: string): void {
  under()?.deps?.add(path);
}

/** `f()`, remembered under `key` for this root while a memoScope is open; otherwise just `f()`. */
export function memoized<T>(root: string, key: string, f: () => T): T {
  const scope = under()?.scope;
  if (!scope) return f();
  const k = `${root}\0${key}`;
  if (!scope.has(k)) scope.set(k, f());
  return scope.get(k) as T;
}

/** What `memoized` keeps under this key, where something has asked for it. */
export const remembered = <T>(root: string, key: string): T | undefined => under()?.scope?.get(`${root}\0${key}`) as T | undefined;

/** A question of git, how its answer is read, and how a process that stays has it without asking the whole of it again (NS-1078). */
interface Job { args: string[]; parse(stdout: string): unknown; staying?(root: string, now: () => Promise<unknown>): Promise<unknown> }

/** What each scope has asked git and has no answer to yet. */
const asking = new WeakMap<object, Map<string, Promise<void>>>();

/**
 * NS-609: the git answers a report needs, asked together. Each job is a git process started at once, its output kept
 * under the memo key its reader asks (`memoized(root, key, …)`), so the readers find it and start nothing. A process
 * that fails leaves null, the answer its reader gives for "git cannot say". Outside a memoScope it does nothing.
 */
export async function prefetch(root: string, jobs: Record<string, Job>): Promise<void> {
  const mine = under()?.scope;
  if (!mine || process.env.HAYSTACK_NO_SNAPSHOT) return;
  // What one part of a command has asked, another waits for: git status was walking the files twice at once (NS-780).
  const pending = asking.get(mine) ?? asking.set(mine, new Map()).get(mine)!;
  await Promise.all(
    Object.entries(jobs).map(([key, job]) => {
      const k = `${root}\0${key}`;
      if (!pending.has(k)) pending.set(k, ask(k, job));
      return pending.get(k);
    }),
  );
  async function ask(k: string, { args, parse, staying: kept }: Job): Promise<void> {
    if (mine!.has(k)) return;
    const now = async () => {
      const p = Bun.spawn(["git", ...args], { cwd: root, stdout: "pipe", stderr: "ignore" });
      const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
      return () => (code === 0 ? parse(out) : null);
    };
    try {
      const answer = kept && staying() ? await kept(root, async () => (await now())()) : await now();
      // Read only where it is still wanted: something may have run since it was asked.
      if (asking.get(mine!) === pending && !mine!.has(k)) mine!.set(k, typeof answer === "function" ? answer() : answer);
    } catch {
      // the reader asks git itself
    } finally {
      pending.delete(k);
    }
  }
}

/** The `git status` job for `prefetch`; `statusZ` finds it. */
export const statusJob = { "statusZ": { args: ["status", "--porcelain=v1", "-z", "--untracked-files=all"], parse: (o: string) => (counted("git status"), o), staying: (root, now) => { const d = dirsOf(root); return d ? statusStaying(root, d.git, d.common) : now(); } } } satisfies Record<string, Job>;

type Staged = readonly [path: string, line: string];
/** What git has staged: the job for `prefetch`; `indexZ` finds it (NS-787). */
export const indexJob = { "indexZ": { args: ["ls-files", "-s", "-v", "-z"], parse: (o: string): Staged[] => o.split("\0").filter(Boolean).map((l) => [l.slice(l.indexOf("\t") + 1), l]), staying: (root, now) => whileSameLater(INDEX + root, indexFile(root), now) } } satisfies Record<string, Job>;
/** What is staged is all in one file, so it is the same while that is. */
const INDEX = "index\0";
const indexFile = (root: string) => [join(gitDirOf(root) ?? root, "index")];
/** Each entry of the index, with the line that says its tag, mode, blob and stage; none when git cannot say. A path in conflict comes once for each stage. */
export const indexZ = (root: string): Staged[] =>
  memoized(root, "indexZ", () => whileSame(INDEX + root, indexFile(root), () => {
    const r = Bun.spawnSync(["git", ...indexJob.indexZ.args], { cwd: root, stderr: "ignore" });
    return r.exitCode === 0 ? indexJob.indexZ.parse(r.stdout.toString()) : null;
  })) ?? [];

const BRANCH_ARGS = (trunk: string) => ["for-each-ref", "--sort=refname", "--sort=committerdate", `--format=%(refname:short)\t%(objectname)\t%(ahead-behind:${trunk})\t%(upstream:short)\t%(upstream:track,nobracket)`, "refs/heads"];
const parseBranchRows = (out: string) =>
  out.split("\n").filter(Boolean).map((l) => {
    const [name = "", sha = "", ab = "", upstream = "", track = ""] = l.split("\t");
    return { name, sha, ahead: Number(ab.split(" ")[0]), upstream, pushable: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0) };
  });
/** The branch-rows job for `prefetch`; `branchRows` finds it. */
export const branchJob = (trunk: string) => ({ [`branchRows\0${trunk}`]: { args: BRANCH_ARGS(trunk), parse: parseBranchRows } });

/** `git status --porcelain=v1 -z --untracked-files=all`, raw; null when git cannot say. */
export function statusZ(root: string, fresh = false): string | null {
  const read = () => {
    counted("git status");
    const r = Bun.spawnSync(["git", "status", "--porcelain=v1", "-z", "--untracked-files=all"], { cwd: root, stderr: "ignore" });
    return r.exitCode === 0 ? r.stdout.toString() : null;
  };
  return fresh ? read() : memoized(root, "statusZ", read);
}

/** Every file and folder git keeps its refs in, and its config: while they are the same, so is each branch and what it is ahead of. */
function refFiles(root: string): string[] {
  const common = commonDirOf(root);
  if (!common) return [];
  const refs = join(common, "refs");
  return [join(common, "packed-refs"), join(common, "config"), refs, ...(readdirSync(refs, { recursive: true }) as string[]).map((f) => join(refs, f))];
}

/**
 * NS-596: every local branch with its tip and how far it is ahead of `trunk`, oldest tip first (refname breaks ties), in
 * one process; null when git cannot say. A report that wants lanes and unlanded branches asks once, not twice.
 */
export function branchRows(root: string, trunk: string): { name: string; sha: string; ahead: number; upstream: string; /** NS-617: commits the upstream lacks. */ pushable: number }[] | null {
  return memoized(root, `branchRows\0${trunk}`, () => whileSame(`branchRows\0${root}\0${trunk}`, staying() ? refFiles(root) : [], () => {
    const r = Bun.spawnSync(["git", ...BRANCH_ARGS(trunk)], { cwd: root, stdout: "pipe", stderr: "ignore" });
    return r.exitCode === 0 ? parseBranchRows(r.stdout.toString()) : null;
  }));
}

/**
 * NS-596: whether `ref` (refs/heads/main) exists, read from git's files (a loose ref, packed-refs) with no process;
 * undefined when the layout cannot say, and the caller asks git.
 */
export function refExistsFromFiles(root: string, ref: string): boolean | undefined {
  const dirs = dirsOf(root);
  if (!dirs) return undefined;
  try {
    for (const dir of [dirs.git, dirs.common]) if (isFile(join(dir, ref))) return true;
    const packed = join(dirs.common, "packed-refs");
    if (!existsSync(packed)) return false;
    return readFileSync(packed, "utf8").split("\n").some((line) => line.endsWith(` ${ref}`));
  } catch {
    return undefined;
  }
}

/** Whether a memoScope is open: a caller that can answer from what it has already asked may. */
export const inScope = (): boolean => under()?.scope !== undefined;

/** The changed paths of a -z status as lines ("XY path"), a rename's source folded into its destination. */
export function statusLines(z: string): string[] {
  const fields = z.split("\0").filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    out.push(fields[i]!);
    if (/^[RC]/.test(fields[i]!)) i++;
  }
  return out;
}

/**
 * HEAD's full sha read from the files git keeps (HEAD, a loose ref, packed-refs), with no process; undefined when it
 * cannot be read that way (a detached or unusual layout falls back to asking git). NS-550: a git spawn is ~25 ms, more
 * than the rest of a read's freshness check on a large tree.
 */
export function headShaFromFiles(root: string): string | undefined {
  const dirs = dirsOf(root);
  if (!dirs) return undefined;
  try {
    const head = readFileSync(join(dirs.git, "HEAD"), "utf8").trim();
    if (/^[0-9a-f]{40,64}$/.test(head)) return head;
    const ref = /^ref: (.+)$/.exec(head)?.[1];
    return ref ? refShaFromFiles(root, ref) : undefined;
  } catch {
    return undefined;
  }
}

/** The branch checked out, from HEAD's own file: "" where none is, undefined where the file does not say. */
export function branchFromFiles(root: string): string | undefined {
  try {
    const head = readFileSync(join(dirsOf(root)!.git, "HEAD"), "utf8").trim();
    return /^ref: refs\/heads\/(.+)$/.exec(head)?.[1] ?? (/^[0-9a-f]{40,64}$/.test(head) ? "" : undefined);
  } catch {
    return undefined;
  }
}

/** A ref's full sha from the same files; undefined when they do not hold it. */
export function refShaFromFiles(root: string, ref: string): string | undefined {
  const dirs = dirsOf(root);
  if (!dirs) return undefined;
  try {
    for (const dir of [dirs.git, dirs.common]) {
      const loose = join(dir, ref);
      if (existsSync(loose)) return readFileSync(loose, "utf8").trim();
    }
    const packed = join(dirs.common, "packed-refs");
    if (!existsSync(packed)) return undefined;
    const text = whileSame(packed, [packed], () => `\n${readFileSync(packed, "utf8")}\n`);
    const at = text.indexOf(` ${ref}\n`);
    return at < 0 ? undefined : text.slice(text.lastIndexOf("\n", at) + 1, at);
  } catch {
    return undefined;
  }
  return undefined;
}
