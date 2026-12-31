// Haystack's local state (NS-297): one module owns <git-dir>/haystack. Every store is declared here with its class
// and schema version, every writer and reader finds the directory through haystackDir(), and a pure run sees none
// of it: it reads no earlier state (no reused result, no accepted snapshot, no recorded run) and writes nothing.
//
// Classes, so a person (and hs state) can say what is safe to delete:
//   authority   what hs accepted as true at a revision; deleting it loses that acceptance, not the truth
//   evidence    what was observed and judged; kept so a later read can explain a verdict
//   cache       results kept to be reused while their inputs are unchanged; always safe to delete
//   history     what happened, appended; views read trends from it
//   personal    this person's working state: cursors, lanes, trials, logs
//   projection  derived from the others for a view; rebuilt when missing

import type { Frame } from "./frame.ts";
import { gitDirOf, recordsIn } from "./gitmemo.ts";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { forgetBetween } from "./stays.ts";

export type StateClass = "authority" | "evidence" | "cache" | "history" | "personal" | "projection";

export interface Store {
  /** The file or directory under <git-dir>/haystack. */
  path: string;
  class: StateClass;
  /** The schema this hs writes. hs state flags a store a newer hs wrote. */
  version: number;
  what: string;
}

export const STORES: Store[] = [
  { path: "snapshot.json", class: "authority", version: 1, what: "what was accepted, as an hs before 0.3.16 kept it; now in providers/accepted.json, and removed by the next passing verify (NS-696)" },
  { path: "evidence", class: "evidence", version: 1, what: "the last envelope of each check (verify), with its observations" },
  { path: "providers", class: "evidence", version: 1, what: "each provider's last result and attempt" },
  { path: "cache.json", class: "cache", version: 1, what: "check results, reused while their declared inputs are unchanged" },
  { path: "reports", class: "cache", version: 1, what: "the junit report of a task's kept pass, which hs check reads for the promised tests in place of running their specs (NS-883)" },
  { path: "head.json", class: "cache", version: 1, what: "HEAD's short id, kept by its full one: finding a unique short id opens every pack (NS-694)" },
  { path: "inputs-sets.json", class: "cache", version: 2, what: "per set of declared inputs, the stat fingerprint of its files and the content key it gave, so an unchanged set is not read again (NS-530)" },
  { path: "inputs-lists.json", class: "cache", version: 2, what: "per set of declared inputs, the files its globs matched and the mtime (integer nanoseconds) of each directory they were read from, so an unchanged tree is not globbed again (NS-550)" },
  { path: "inputs-files.json", class: "cache", version: 2, what: "per input file, its size, mtime (integer nanoseconds) and inode and its content hash, so only changed files are read again (NS-530)" },
  { path: "spec-commits.json", class: "cache", version: 1, what: "per spec that failed and revision, the last three commits that touched it, so that git walks the history for them once (NS-1054)" },
  { path: "content-by-blob.json", class: "cache", version: 1, what: "per blob of git, the content hash and size of the file it is, shared by the worktrees of a clone, so a fresh one reads only what is changed (NS-1058)" },
  { path: "citations.json", class: "cache", version: 1, what: "per id of the register's prefixes, the file:line places that cite it in HEAD's tree, rebuilt once per commit (NS-548)" },
  { path: "history.json", class: "cache", version: 1, what: "the register's committed history as changes per commit, so a command parses only commits it has not seen" },
  { path: "stats-cache.json", class: "cache", version: 1, what: "what hs stats computed, reused while HEAD, the refs and the files it reads are unchanged" },
  { path: "receipts.ndjson", class: "history", version: 1, what: "a digest of every command's receipt" },
  { path: "receipts-archive.ndjson", class: "history", version: 1, what: "the receipts trimmed from receipts.ndjson, which keeps only the newest" },
  { path: "mirror", class: "history", version: 1, what: "what GitHub said of past runs, their jobs and test results (hs facts refresh github); GitHub deletes its own copy" },
  { path: "pulls.json", class: "evidence", version: 1, what: "the open pull requests as last observed (hs ci --pulls)" },
  { path: "proofs.json.zst", class: "evidence", version: 5, what: "each spec's last recorded run: how its tests ended, and everything it read (hs proofs), shared by lanes" },
  { path: "looks.json", class: "cache", version: 1, what: "what each listing and pattern a recorded spec asked for found, with the change times of the folders it was found in (NS-782)" },
  { path: "churn.json", class: "cache", version: 1, what: "the files each commit of the last weeks touched, by the commit, so that git lists only those of new ones (NS-943)" },
  { path: "source-reads.json", class: "cache", version: 1, what: "what each version of a source file imports, by git's name for its content, so that it is not opened again (NS-814)" },
  { path: "code-only.attributes", class: "cache", version: 1, what: "git attributes that let git log compare code and only name every other file (NS-935)" },
  { path: "behind.txt", class: "cache", version: 1, what: "pairs of commits of which git said that the first is behind the second, which stays so (NS-787)" },
  { path: "proof-texts.db", class: "cache", version: 1, what: "the text of each module a recorded spec loaded, so a change is told function by function; without it a changed module is changed whole" },
  { path: "proof-shapes.db", class: "cache", version: 1, what: "the functions and names of module texts that a lookup of proofs compared, each by its text, so that an edit does not have them parsed again" },
  { path: "vectors.db", class: "cache", version: 1, what: "what the embedding model on this machine said of each text it was asked about, by the text, so that hs register add asks it only about the new one" },
  { path: "declared-tests.json", class: "cache", version: 1, what: "the names of the tests in each pinned spec, by its text, so that a question about pins does not read them out of it again (NS-974)" },
  { path: "proof-answers.json", class: "cache", version: 1, what: "what the last lookups of proofs answered, each by the records and files it was worked out from, so that a question asked again is not judged again (NS-971)" },
  { path: "proofs.ndjson", class: "history", version: 1, what: "each hs proofs run: the specs a lookup would have skipped, and which of those failed" },
  { path: "facts.db", class: "projection", version: 1, what: "the warehouse: the logs, landings and register history as tables (hs facts), rebuilt when missing" },
  { path: "invocations.ndjson", class: "history", version: 1, what: "the shape of each command run here, who answered it and how long it took (hs facts report commands)" },
  { path: "later", class: "personal", version: 1, what: "for each task that hs verify left running in the background: its process, its files' digest, how it ended, and what it printed (NS-932)" },
  { path: "running", class: "history", version: 1, what: "a file for each command running now; one whose process is gone never finished (hs facts report unfinished)" },
  { path: "invocations-earlier.ndjson", class: "history", version: 1, what: "the same, from before the log was last started again" },
  { path: "readings.ndjson", class: "history", version: 1, what: "every measure, ratchet and pin reading" },
  { path: "landings", class: "history", version: 1, what: "what each landing did" },
  { path: "landing-failures.ndjson", class: "history", version: 1, what: "the tests that failed in a landing or its dry run, the newest, so a refusal says which failed before (NS-1106)" },
  { path: "landing-queue.ndjson", class: "history", version: 1, what: "the landing queue: entries and their state transitions, appended" },
  { path: "trials.ndjson", class: "history", version: 1, what: "each agent attempt on the ladder, and its cost" },
  { path: "evolution.ndjson", class: "history", version: 1, what: "evolution runs" },
  { path: "evolution", class: "personal", version: 1, what: "evolution run logs" },
  { path: "notes.md", class: "history", version: 1, what: "what hs note wrote down, where the repository has no notes file of its own; nothing else holds it" },
  { path: "within", class: "history", version: 1, what: "the records of each project that is a folder of this repository with its own .haystack: the same files, by its path (NS-957)" },
  { path: "lanes.json", class: "personal", version: 1, what: "this clone's lanes" },
  { path: "lanes", class: "personal", version: 1, what: "lane working copies" },
  { path: "integration", class: "personal", version: 1, what: "throwaway copies where landings are checked" },
  { path: "steward.json", class: "personal", version: 1, what: "the steward's cursor" },
  { path: "locks", class: "personal", version: 1, what: "one file for each write under way; one left by a program that is gone is broken by the next (lock.ts)" },
  { path: "judges", class: "personal", version: 1, what: "judges of hs burnzone, which is gone since 0.7.0" },
  { path: "shadow.ndjson", class: "history", version: 1, what: "shadow observations of a repository not yet adopted" },
];

const MANIFEST = "state.json";

// Not an environment variable: the checks a run starts (bun test, a provider) are not pure, and must not inherit it.
let pure = false;
/** A pure run reads no local state and writes none (hs verify --pure). It holds for this process only. */
export const setPure = (on: boolean) => void (pure = on);
export const isPure = () => pure;

/**
 * Where this clone keeps Haystack's local state: <git-dir>/haystack (and there within/FOLDER, for a project in a folder: recordsIn), resolved by git. In a linked worktree `.git` is a
 * pointer file, so `root/.git/haystack` cannot be created; every per-clone store goes through here (PR #2, N0).
 * Undefined outside a git repository, and in a pure run: every writer skips and every reader finds nothing.
 */
const gitDirs = new Map<string, string>(); // a repository's git directory does not move while a command runs (NS-331)
forgetBetween(() => gitDirs.clear());

export function haystackDir(root: string): string | undefined {
  if (pure) return undefined;
  const known = gitDirs.get(root);
  if (known) return known;
  const dir = gitDirOf(root);
  if (!dir) return undefined;
  const found = recordsIn(dir, root);
  gitDirs.set(root, found);
  return found;
}

/** A file in this clone's local state. Outside git (or in a pure run) it names a path writers create or skip. */
export const localState = (root: string, ...parts: string[]) => join(haystackDir(root) ?? join(root, ".git", "haystack"), ...parts);

/** Notes the schemas this hs writes, once per directory; a store a newer hs wrote keeps its newer number. */
export function stampSchemas(dir: string): void {
  const path = join(dir, MANIFEST);
  let on: Record<string, number> = {};
  try {
    on = (JSON.parse(readFileSync(path, "utf8")) as { schemas?: Record<string, number> }).schemas ?? {};
  } catch {}
  let changed = false;
  for (const s of STORES) if (!(s.path in on)) ((on[s.path] = s.version), (changed = true));
  if (!changed) return;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, `${JSON.stringify({ schemas: on }, null, 2)}\n`);
  } catch {}
}

export interface StoreState extends Store {
  present: boolean;
  bytes: number;
  /** The schema on disk, when a manifest names it. */
  onDisk?: number;
  /** A newer hs wrote it: this one reads it but must not rewrite it. */
  newer: boolean;
}

/** Every declared store as it stands, and anything in the directory no store declares. */
export function inventory(root: string): { dir: string | undefined; stores: StoreState[]; undeclared: string[] } {
  const dir = haystackDir(root);
  let on: Record<string, number> = {};
  try {
    if (dir) on = (JSON.parse(readFileSync(join(dir, MANIFEST), "utf8")) as { schemas?: Record<string, number> }).schemas ?? {};
  } catch {}
  const size = (p: string): number => {
    const s = statSync(p);
    return s.isDirectory() ? readdirSync(p).reduce((n, e) => n + size(join(p, e)), 0) : s.size;
  };
  const stores = STORES.map((s) => {
    const p = dir ? join(dir, s.path) : "";
    const present = !!dir && existsSync(p);
    let bytes = 0;
    try {
      bytes = present ? size(p) : 0;
    } catch {}
    return { ...s, present, bytes, ...(on[s.path] !== undefined ? { onDisk: on[s.path] } : {}), newer: (on[s.path] ?? 0) > s.version };
  });
  const known = new Set([...STORES.map((s) => s.path), MANIFEST]);
  const undeclared = dir && existsSync(dir) ? readdirSync(dir).filter((e) => !known.has(e)) : [];
  return { dir, stores, undeclared };
}

/** A row of the store table (fact-tables.ts). */
export type StoreRow = { path: string; class: StateClass | "other"; present: number; bytes: number; version: number; on_disk: number | null; newer: number; what: string };

/** The inventory again, from the store table's rows. */
export const fromRows = (dir: string | undefined, rows: StoreRow[]): ReturnType<typeof inventory> => ({
  dir,
  stores: rows.flatMap((r) => (r.class === "other" ? [] : [{ path: r.path, class: r.class, version: r.version, what: r.what, present: !!r.present, bytes: r.bytes, newer: !!r.newer, ...(r.on_disk !== null ? { onDisk: r.on_disk } : {}) }])),
  undeclared: rows.filter((r) => r.class === "other").map((r) => r.path),
});

const human = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1 << 20)).toFixed(1)} MB`);

/** What each kind is, in the words of the front page; the files and how each is kept are behind the word. */
export const KINDS: Record<StateClass, string> = {
  authority: "what hs accepted as true",
  evidence: "what was observed and judged, to explain a verdict",
  cache: "results kept to be reused",
  history: "what happened here; trends are read from it",
  personal: "your own: lanes, cursors, logs",
  projection: "built from the others, rebuilt when missing",
};

/** How much is kept, by kind, and what may be deleted (NS-749). With `word`, the files behind it. */
export function stateFrame(i: ReturnType<typeof inventory>, root: string, word?: string): Frame {
  if (!i.dir) return { name: "STATE", about: isPure() ? "a pure run keeps no local state" : "not a git repository: hs keeps no local state here", aspects: [] };
  const where = relative(realpathSync(root), realpathSync(dirname(i.dir))) + `/${basename(i.dir)}`;
  const kept = i.stores.filter((s) => s.present);
  const total = (of: StoreState[]) => human(of.reduce((n, s) => n + s.bytes, 0));
  if (word === "other") return { name: "STATE", place: basename(root), about: `other · in ${where}, declared by no store of this hs`, aspects: [], after: i.undeclared.length ? i.undeclared : ["nothing"] };
  if (word !== undefined) {
    const of = kept.filter((s) => s.class === word);
    return {
      name: "STATE",
      place: basename(root),
      about: `${word} · ${of.length ? `${total(of)} in ${where}` : "nothing of this kind is kept here"}`,
      aspects: [],
      after: of.map((s) => `${s.path}  ${human(s.bytes)}  v${s.onDisk ?? s.version}${s.newer ? " (newer than this hs: read only)" : ""}  ${s.what}`),
    };
  }
  const aspects = (Object.keys(KINDS) as StateClass[]).flatMap((c) => {
    const of = kept.filter((s) => s.class === c);
    const newer = of.filter((s) => s.newer).length;
    return of.length ? [{ name: c, value: [total(of), KINDS[c], ...(newer ? [`${newer} written by a newer hs: read only`] : [])] }] : [];
  });
  if (i.undeclared.length) aspects.push({ name: "other" as StateClass, value: [`${i.undeclared.length} file${i.undeclared.length === 1 ? "" : "s"} no store declares`] });
  return {
    name: "STATE",
    place: basename(root),
    about: kept.length ? `${total(kept)} kept by hs in ${where}` : `nothing is kept yet in ${where}: hs verify starts it`,
    aspects,
    ...(kept.length ? { after: ["The cache is always safe to delete; history and personal files are yours."] } : {}),
  };
}
