// NS-414: where a register item came from, what changed it, what closed it, and who cites it. Read from git
// (the register source's own history, parsed with the register's parser), the landing receipts, the lanes and
// the repository's text. Nothing is written.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { closedOf, proposedOf } from "./landing-record.ts";
import { gitLater, gitRaw } from "./git.ts";
import { blobs, isPartial, type Row } from "./history.ts";
import { providedVersions, registerProviders } from "./item-history.ts";
import { landingHistory } from "./landing-history.ts";
import { readLanes } from "./lanes.ts";
import { haystackDir, localState, stampSchemas } from "./state.ts";
import { closingText, narrativeOf, normalize, parseRegister } from "./register-parse.ts";
import { expandSources, type Item } from "./register.ts";

export const HISTORY_COMMITS = 300;
const LIST_CAP = 15;
const WATCHED = ["state", "pri", "what", "kind", "capability", "owner", "severity", "impact", "disposition", "reason"] as const;

/** An item with the words of its closing (its state and disposition cells), so an edit of the reason shows as a change (NS-428). */
type Watched = Item & { reason?: string };

export interface Commit {
  sha: string;
  date: string;
  subject: string;
}
export interface Change extends Commit {
  /** "added", "removed", or the fields that changed, each old → new. */
  event: "added" | "removed" | "changed";
  changes: { field: string; from: string; to: string }[];
}
export interface History {
  id: string;
  /** Commits of the register source examined, and whether the cap cut the walk short. */
  examined: number;
  capped: boolean;
  /** The register comes from a provider: the oldest version of it that is kept, or none (NS-803). */
  provider?: { name: string; oldest?: string };
  /** Versions this partial clone does not hold. */
  absent?: number;
  /** Set where the clone is cut short: what it says of the beginning is the latest it can have been. */
  shallow?: boolean;
  events: Change[];
  landings: { id: string; at: string; head: string; status: string; closed: boolean }[];
  lanes: { id: string; branch: string; created: string; landed?: boolean }[];
  commits: Commit[];
  commitsMore: number;
  files: string[];
  filesMore: number;
}

const git = (root: string, args: string[]): string => gitRaw(root, ...args) ?? "";

const idPattern = (id: string) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The row for `id` at one revision of one source, else undefined. */
function rowAt(text: string, source: string, id: string, config: RegisterConfig): Watched | undefined {
  if (!text.includes(id)) return undefined;
  const rows = parseRegister(text, source).filter((r) => (r.cells.id ?? "").includes(id));
  const item = normalize(rows, config).items.find((i) => i.id === id);
  const cells = item && rows.find((r) => r.source === item.source && r.line === item.line)?.cells;
  return item && { ...item, reason: cells ? closingText(cells, item.state) || narrativeOf(cells, item.state) : "" };
}

const idPrefix = (id: string) => /^([A-Za-z]+)[-_]?\d/.exec(id)?.[1] ?? id;
const INDEX_FILE = "citations.json";
/** An id with more hits than this is not stored; it is searched directly (the index stays small, and exact). */
const INDEX_CAP = 200;
interface CitationIndex {
  tree: string;
  prefixes: string[];
  /** Per id, its `file:line` hits in the committed tree; an id over the cap is absent from here and searched directly. */
  ids: Record<string, string[]>;
  over: string[];
}

const direct = (root: string, id: string, paths: string[]): string[] =>
  git(root, ["grep", "-I", "-n", "-w", "-F", "-e", id, "--", ...paths]).split("\n").filter(Boolean).map((l) => l.split(":").slice(0, 2).join(":"));

/** The citation index of HEAD's tree for these prefixes: one `git grep` of the committed tree for every id (NS-548), kept in the clone's state. */
async function citationIndex(root: string, prefixes: string[], tree: string): Promise<CitationIndex> {
  const file = localState(root, INDEX_FILE);
  const use = haystackDir(root) !== undefined;
  if (use && existsSync(file)) {
    try {
      const k = JSON.parse(readFileSync(file, "utf8")) as CitationIndex;
      if (k.tree === tree && prefixes.every((p) => k.prefixes.includes(p))) return k;
    } catch {}
  }
  const t0 = performance.now();
  const known = new Set(prefixes);
  const ids: Record<string, Set<string>> = {};
  const pat = `(${[...known].map(idPattern).join("|")})[-_]?[0-9]+`;
  for (const l of ((await gitLater(root, "grep", "-I", "-n", "-w", "-o", "-E", "-e", pat, tree, "--", ".")) ?? "").split("\n")) {
    if (!l.startsWith(`${tree}:`)) continue;
    const m = /^(.*?):(\d+):(.+)$/.exec(l.slice(tree.length + 1));
    if (m) (ids[m[3]!] ??= new Set()).add(`${m[1]}:${m[2]}`);
  }
  const out: CitationIndex = { tree, prefixes: [...known].sort(), ids: {}, over: [] };
  for (const [id, set] of Object.entries(ids)) {
    if (set.size > INDEX_CAP) out.over.push(id);
    else out.ids[id] = [...set];
  }
  const took = performance.now() - t0;
  if (took > 1000) console.error(`hs: indexed citations at ${git(root, ["rev-parse", "--short", "HEAD"]).trim()} (${(took / 1000).toFixed(1)} s), once per commit`);
  if (use) {
    try {
      mkdirSync(dirname(file), { recursive: true });
      stampSchemas(dirname(file));
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(out));
      renameSync(tmp, file);
    } catch {}
  }
  return out;
}

/** The files citing `id` as `file:line`, as `git grep -w -F` over the working tree of tracked files would say, the register's sources excluded. */
async function citations(root: string, config: RegisterConfig, id: string, sources: string[]): Promise<string[]> {
  const excluded = (f: string) => sources.some((s) => f === s || f.startsWith(`${s}/`));
  const everything = () => direct(root, id, [".", ...sources.map((s) => `:(exclude)${s}`)]);
  if (!/^[A-Za-z]+[-_]?\d+$/.test(id)) return everything();
  const tree = git(root, ["rev-parse", "--verify", "-q", "HEAD^{tree}"]).trim();
  if (!tree) return everything();
  const idx = await citationIndex(root, [...new Set([...(config.prefixes ?? []), idPrefix(id)])], tree);
  if (idx.over.includes(id)) return everything();
  // Tracked files that differ from HEAD (edited, staged, added, deleted) are read as they are now; the rest as committed.
  const changed = git(root, ["diff", "--name-only", "--no-renames", "-z", "HEAD"]).split("\0").filter(Boolean);
  const gone = new Set(changed);
  const at = (h: string) => h.slice(0, h.lastIndexOf(":"));
  const hits = (idx.ids[id] ?? []).filter((h) => !gone.has(at(h)) && !excluded(at(h)));
  const live = changed.filter((f) => !excluded(f) && existsSync(`${root}/${f}`));
  for (let i = 0; i < live.length; i += 400) hits.push(...direct(root, id, live.slice(i, i + 400)));
  return hits.sort((a, b) => (at(a) === at(b) ? Number(a.slice(at(a).length + 1)) - Number(b.slice(at(b).length + 1)) : at(a) < at(b) ? -1 : 1));
}

const changesOf = (a: Row, b: Row): Change["changes"] =>
  WATCHED.flatMap((f) => (String(a[f] ?? "") !== String(b[f] ?? "") ? [{ field: f, from: String(a[f] ?? ""), to: String(b[f] ?? "") }] : []));

export async function registerHistory(root: string, config: RegisterConfig, id: string): Promise<History | undefined> {
  const sources = expandSources(root, config.sources).filter((s) => !s.startsWith("provider:"));
  // git looks through every message while the rest is read.
  const bound = `(^|[^A-Za-z0-9-])${idPattern(id)}($|[^A-Za-z0-9-])`;
  const naming = gitLater(root, "log", "-E", `--grep=${bound}`, "--format=%H%x09%cI%x09%s");
  const log = sources.length
    ? git(root, ["log", `--max-count=${HISTORY_COMMITS}`, "--format=%H%x09%cI%x09%s", "--", ...sources]).split("\n").filter(Boolean)
    : [];
  const commits: Commit[] = log.map((l) => {
    const [sha, date, ...s] = l.split("\t");
    return { sha: sha!, date: date!, subject: s.join("\t") };
  });
  const keys = commits.flatMap((c) => sources.map((s) => `${c.sha}:${s}`));
  const got = await blobs(root, keys);
  const text = new Map(keys.flatMap((k, i) => (got[i] === undefined ? [] : [[k, got[i]!] as const])));
  // Oldest first; the row is looked for in each source, and the first source that has it speaks for the revision.
  const events: Change[] = [];
  let prev: Watched | undefined;
  const partial = isPartial(root);
  let absent = 0;
  for (const c of [...commits].reverse()) {
    // A partial clone does not hold it: not known, which is not "removed" (NS-743).
    if (partial && !sources.some((s) => text.has(`${c.sha}:${s}`))) {
      absent++;
      continue;
    }
    let row: Watched | undefined;
    for (const s of sources) {
      const t = text.get(`${c.sha}:${s}`);
      if (t !== undefined && (row = rowAt(t, s, id, config))) break;
    }
    if (row && !prev) events.push({ ...c, event: "added", changes: [] });
    else if (!row && prev) events.push({ ...c, event: "removed", changes: [] });
    else if (row && prev) {
      const changes = changesOf(prev, row);
      if (changes.length) events.push({ ...c, event: "changed", changes });
    }
    prev = row;
  }

  // A provider's register, as hs facts refresh register kept it: what changed from one version to the next.
  const [name] = registerProviders(config);
  const kept = name ? providedVersions(root, name) : [];
  let was: Row | undefined;
  for (const v of kept) {
    const c = { sha: v.sha, date: v.at, subject: v.subject };
    const now = v.changed.find((r) => r.id === id);
    if (now && was) {
      const changes = changesOf(was, now);
      if (changes.length) events.push({ ...c, event: "changed", changes });
    } else if (now && !v.boundary) events.push({ ...c, event: "added", changes: [] });
    else if (was && v.gone.includes(id)) events.push({ ...c, event: "removed", changes: [] });
    was = now ?? (v.gone.includes(id) ? undefined : was);
  }

  const landings = (await landingHistory(root, new Date(0)))
    .filter((l) => closedOf(l).includes(id) || proposedOf(l).includes(id))
    .reverse()
    .map((l) => ({ id: l.id, at: l.at, head: l.head, status: l.status, closed: closedOf(l).includes(id) }));
  const lanes = (await readLanes(root)).filter((l) => l.item === id).map((l) => ({ id: l.id, branch: l.branch, created: l.created, landed: l.landed ? true : undefined }));

  const re = new RegExp(bound);
  const cited = ((await naming) ?? "")
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha, date, ...s] = l.split("\t");
      return { sha: sha!, date: date!, subject: s.join("\t") };
    })
    .filter((c) => re.test(c.subject))
    .reverse();
  const hits = await citations(root, config, id, sources);

  if (!events.length && !landings.length && !lanes.length && !cited.length && !hits.length) return undefined;
  return {
    id,
    examined: commits.length - absent + kept.length,
    ...(name ? { provider: { name, ...(kept[0] ? { oldest: kept[0].at } : {}) } } : {}),
    ...(absent ? { absent } : {}),
    capped: commits.length >= HISTORY_COMMITS,
    ...(git(root, ["rev-parse", "--is-shallow-repository"]).trim() === "true" ? { shallow: true } : {}),
    events,
    landings,
    lanes,
    commits: cited.slice(-LIST_CAP),
    commitsMore: Math.max(0, cited.length - LIST_CAP),
    files: hits.slice(0, LIST_CAP),
    filesMore: Math.max(0, hits.length - LIST_CAP),
  };
}

const day = (d: string) => d.slice(0, 10);
const cut = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Why no commit is seen to add the item. */
function unseen(h: History): string {
  if (h.provider) return h.provider.oldest ? `by ${day(h.provider.oldest)}, in the oldest of the ${h.examined} versions kept of what ${h.provider.name} gave; hs facts refresh register --commits N reads older ones` : `not known: the register comes from the provider ${h.provider.name}, and none of its past is kept here; hs facts refresh register reads it`;
  return h.events.length || h.capped || h.absent || h.shallow ? `before the last ${h.examined} commits of the register (history is capped)` : "in no commit of the register yet";
}

export function renderRegisterHistory(h: History): string {
  const out: string[] = [h.id];
  const first = h.events[0];
  if (first?.event !== "added") out.push(`  added      ${unseen(h)}`);
  for (const e of h.events) {
    const at = `${day(e.date)}  ${e.sha.slice(0, 7)}`;
    if (e.event === "added") out.push(`  added      ${at}  ${e.subject}`);
    else if (e.event === "removed") out.push(`  removed    ${at}  ${e.subject}`);
    else out.push(`  changed    ${at}  ${e.changes.map((c) => (c.field === "reason" && !c.from && c.to ? cut(c.to) : `${c.field} ${cut(c.from)} → ${cut(c.to)}`)).join("; ")}  (${cut(e.subject, 50)})`);
  }
  if (h.absent) out.push(`  ?          ${h.absent} version${h.absent === 1 ? "" : "s"} of the register are not in this partial clone, so these days may be late: hs facts refresh register fetches them`);
  if (h.shallow) out.push("  ?          this clone is shallow, so what it added first may be older: git fetch --unshallow has the rest");
  for (const l of h.landings) out.push(`  ${l.closed ? "closed by" : "proposed by (not closed)"} landing ${l.id}  ${day(l.at)}  ${l.head.slice(0, 7)}  ${l.status}`);
  for (const l of h.lanes) out.push(`  lane       ${l.id}  ${l.branch}  ${day(l.created)}${l.landed ? "  landed" : ""}`);
  if (h.commits.length || h.files.length) out.push("  cited in");
  if (h.commitsMore) out.push(`    ... and ${h.commitsMore} earlier commits`);
  for (const c of h.commits) out.push(`    ${c.sha.slice(0, 7)} ${day(c.date)}  ${c.subject}`);
  for (const f of h.files) out.push(`    ${f}`);
  if (h.filesMore) out.push(`    ... and ${h.filesMore} more`);
  return out.join("\n");
}
