// NS-414: where a register item came from, what changed it, what closed it, and who cites it. Read from git
// (the register source's own history, parsed with the register's parser), the landing receipts, the lanes and
// the repository's text. Nothing is written.

import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { closedOf, proposedOf } from "./land.ts";
import { landingHistory } from "./landing-history.ts";
import { readLanes } from "./lanes.ts";
import { closingText, narrativeOf, expandSources, normalize, parseRegister, type Item } from "./register.ts";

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
  events: Change[];
  landings: { id: string; at: string; head: string; status: string; closed: boolean }[];
  lanes: { id: string; branch: string; created: string; landed?: boolean }[];
  commits: Commit[];
  commitsMore: number;
  files: string[];
  filesMore: number;
}

function git(root: string, args: string[], input?: string): string {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe", stdin: input === undefined ? undefined : Buffer.from(input) });
  return r.exitCode === 0 || r.exitCode === 1 ? r.stdout.toString() : "";
}

/** The text of many `sha:path` objects through one git process, by key; a missing object is absent. */
function blobs(root: string, keys: string[]): Map<string, string> {
  const r = Bun.spawnSync(["git", "cat-file", "--batch"], { cwd: root, stdout: "pipe", stderr: "pipe", stdin: Buffer.from(`${keys.join("\n")}\n`) });
  const buf = r.stdout;
  const out = new Map<string, string>();
  let at = 0;
  for (const key of keys) {
    const nl = buf.indexOf(10, at);
    if (nl < 0) break;
    const head = buf.subarray(at, nl).toString();
    at = nl + 1;
    if (head.endsWith(" missing")) continue;
    const size = Number(head.split(" ")[2]);
    out.set(key, buf.subarray(at, at + size).toString());
    at += size + 1;
  }
  return out;
}

const idPattern = (id: string) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The row for `id` at one revision of one source, else undefined. */
function rowAt(text: string, source: string, id: string, config: RegisterConfig): Watched | undefined {
  if (!text.includes(id)) return undefined;
  const rows = parseRegister(text, source).filter((r) => (r.cells.id ?? "").includes(id));
  const item = normalize(rows, config).items.find((i) => i.id === id);
  const cells = item && rows.find((r) => r.source === item.source && r.line === item.line)?.cells;
  return item && { ...item, reason: cells ? closingText(cells, item.state) || narrativeOf(cells, item.state) : "" };
}

export async function registerHistory(root: string, config: RegisterConfig, id: string): Promise<History | undefined> {
  const sources = expandSources(root, config.sources).filter((s) => !s.startsWith("provider:"));
  const log = sources.length
    ? git(root, ["log", `--max-count=${HISTORY_COMMITS}`, "--format=%H%x09%cI%x09%s", "--", ...sources]).split("\n").filter(Boolean)
    : [];
  const commits: Commit[] = log.map((l) => {
    const [sha, date, ...s] = l.split("\t");
    return { sha: sha!, date: date!, subject: s.join("\t") };
  });
  const keys = commits.flatMap((c) => sources.map((s) => `${c.sha}:${s}`));
  const text = blobs(root, keys);
  // Oldest first; the row is looked for in each source, and the first source that has it speaks for the revision.
  const events: Change[] = [];
  let prev: Watched | undefined;
  for (const c of [...commits].reverse()) {
    let row: Watched | undefined;
    for (const s of sources) {
      const t = text.get(`${c.sha}:${s}`);
      if (t !== undefined && (row = rowAt(t, s, id, config))) break;
    }
    if (row && !prev) events.push({ ...c, event: "added", changes: [] });
    else if (!row && prev) events.push({ ...c, event: "removed", changes: [] });
    else if (row && prev) {
      const changes = WATCHED.flatMap((f) => (String(row![f] ?? "") !== String(prev![f] ?? "") ? [{ field: f, from: String(prev![f] ?? ""), to: String(row![f] ?? "") }] : []));
      if (changes.length) events.push({ ...c, event: "changed", changes });
    }
    prev = row;
  }

  const landings = (await landingHistory(root, new Date(0)))
    .filter((l) => closedOf(l).includes(id) || proposedOf(l).includes(id))
    .reverse()
    .map((l) => ({ id: l.id, at: l.at, head: l.head, status: l.status, closed: closedOf(l).includes(id) }));
  const lanes = (await readLanes(root)).filter((l) => l.item === id).map((l) => ({ id: l.id, branch: l.branch, created: l.created, landed: l.landed ? true : undefined }));

  const bound = `(^|[^A-Za-z0-9-])${idPattern(id)}($|[^A-Za-z0-9-])`;
  const re = new RegExp(bound);
  const cited = git(root, ["log", "-E", `--grep=${bound}`, "--format=%H%x09%cI%x09%s"])
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha, date, ...s] = l.split("\t");
      return { sha: sha!, date: date!, subject: s.join("\t") };
    })
    .filter((c) => re.test(c.subject))
    .reverse();
  const hits = git(root, ["grep", "-I", "-n", "-w", "-F", "-e", id, "--", ".", ...sources.map((s) => `:(exclude)${s}`)])
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split(":").slice(0, 2).join(":"));

  if (!events.length && !landings.length && !lanes.length && !cited.length && !hits.length) return undefined;
  return {
    id,
    examined: commits.length,
    capped: commits.length >= HISTORY_COMMITS,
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

export function renderRegisterHistory(h: History): string {
  const out: string[] = [h.id];
  const first = h.events[0];
  if (!first || first.event !== "added") out.push(`  added      before the last ${h.examined} commits of the register (history is capped)`);
  for (const e of h.events) {
    const at = `${day(e.date)}  ${e.sha.slice(0, 7)}`;
    if (e.event === "added") out.push(`  added      ${at}  ${e.subject}`);
    else if (e.event === "removed") out.push(`  removed    ${at}  ${e.subject}`);
    else out.push(`  changed    ${at}  ${e.changes.map((c) => (c.field === "reason" && !c.from && c.to ? cut(c.to) : `${c.field} ${cut(c.from)} → ${cut(c.to)}`)).join("; ")}  (${cut(e.subject, 50)})`);
  }
  for (const l of h.landings) out.push(`  ${l.closed ? "closed by" : "proposed by (not closed)"} landing ${l.id}  ${day(l.at)}  ${l.head.slice(0, 7)}  ${l.status}`);
  for (const l of h.lanes) out.push(`  lane       ${l.id}  ${l.branch}  ${day(l.created)}${l.landed ? "  landed" : ""}`);
  if (h.commits.length || h.files.length) out.push("  cited in");
  if (h.commitsMore) out.push(`    ... and ${h.commitsMore} earlier commits`);
  for (const c of h.commits) out.push(`    ${c.sha.slice(0, 7)} ${day(c.date)}  ${c.subject}`);
  for (const f of h.files) out.push(`    ${f}`);
  if (h.filesMore) out.push(`    ... and ${h.filesMore} more`);
  return out.join("\n");
}
