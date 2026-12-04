// Register history, read from git: when each item appeared, changed state and
// closed. Git is the register's history, so nothing here is stored separately.

import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { phase } from "./phase.ts";
import { expandSources, normalize, parseRegister, type Item } from "./register.ts";

export interface Version {
  sha: string;
  at: string;
  subject: string;
  items: Pick<Item, "id" | "state" | "what" | "kind">[];
}

export interface RegisterEvent {
  at: string;
  sha: string;
  subject: string;
  id: string;
  what: string;
  kind: string;
  from: string | null;
  to: string;
}

export interface ItemHistory {
  firstSeen: string;
  lastChanged: string;
  closedAt?: string;
}

/** Pure: versions oldest → newest in, events and per-item history out. */
export function transitions(versions: Version[]): { events: RegisterEvent[]; items: Map<string, ItemHistory> } {
  const events: RegisterEvent[] = [];
  const items = new Map<string, ItemHistory>();
  let prior = new Map<string, string>();
  for (const v of versions) {
    const now = new Map(v.items.map((i) => [i.id, i.state]));
    for (const i of v.items) {
      const was = prior.get(i.id);
      if (was === i.state) continue;
      events.push({ at: v.at, sha: v.sha, subject: v.subject, id: i.id, what: i.what, kind: i.kind, from: was ?? null, to: i.state });
      const h = items.get(i.id) ?? { firstSeen: v.at, lastChanged: v.at };
      h.lastChanged = v.at;
      if (i.state === "closed") h.closedAt = v.at;
      else delete h.closedAt;
      items.set(i.id, h);
    }
    prior = now;
  }
  return { events, items };
}

/**
 * Each `sha:path` blob in one `git cat-file --batch` (a missing one is undefined): one process for the whole history,
 * not one per commit and source. A long register history read with one spawn each took minutes (NS-267).
 */
export async function blobs(root: string, refs: string[]): Promise<(string | undefined)[]> {
  if (!refs.length) return [];
  const proc = Bun.spawn(["git", "cat-file", "--batch"], { cwd: root, stdin: new Blob([refs.map((x) => `${x}\n`).join("")]), stdout: "pipe", stderr: "ignore" });
  const out = Buffer.from(await new Response(proc.stdout).arrayBuffer());
  if ((await proc.exited) !== 0) return refs.map(() => undefined);
  const found: (string | undefined)[] = [];
  let at = 0;
  for (let k = 0; k < refs.length; k++) {
    const eol = out.indexOf(10, at);
    if (eol < 0) break;
    const header = out.subarray(at, eol).toString();
    at = eol + 1;
    const size = / blob (\d+)$/.exec(header);
    if (!size) {
      found.push(undefined);
      continue;
    }
    found.push(out.subarray(at, at + Number(size[1])).toString());
    at += Number(size[1]) + 1;
  }
  return found;
}

/** Committed versions of the register (oldest first), then the working tree if it differs. */
export function registerVersions(root: string, config: RegisterConfig = {}, limit = 200): Promise<Version[]> {
  return phase(`reading the register's history in git (last ${limit} commits)`, () => readVersions(root, config, limit));
}

async function readVersions(root: string, config: RegisterConfig, limit: number): Promise<Version[]> {
  // A glob source reads the files it names today; history before a file existed is not asked for.
  const sources = expandSources(root, config.sources);
  if (!sources.length) return [];
  // Which sources each commit touched, so only those are read again.
  const proc = Bun.spawn(["git", "log", `-n${limit}`, "--format=%x1e%H%x09%cI%x09%s", "--name-only", "--", ...sources], { cwd: root, stdout: "pipe", stderr: "ignore" });
  const log = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) return [];
  const commits = log.split("\x1e").filter((c) => c.trim()).map((c) => {
    const [head, ...files] = c.split("\n").filter(Boolean);
    const [sha, at, subject] = head!.split("\t") as [string, string, string];
    return { sha, at, subject, touched: sources.filter((s) => files.includes(s)) };
  }).reverse();
  // The oldest commit reads every source; later ones only what they touched.
  const refs = commits.flatMap((c, k) => (k === 0 ? sources : c.touched).map((s) => ({ sha: c.sha, source: s })));
  const texts = await blobs(root, refs.map((r) => `${r.sha}:${r.source}`));
  const rows = new Map<string, ReturnType<typeof parseRegister>>();
  const parse = (texts: [string, string][]) => normalize(texts.flatMap(([text, source]) => parseRegister(text, source)), config).items;
  let next = 0;
  const versions: Version[] = [];
  for (const [k, c] of commits.entries()) {
    for (const s of k === 0 ? sources : c.touched) rows.set(s, parseRegister(texts[next++] ?? "", s));
    versions.push({ sha: c.sha.slice(0, 7), at: c.at, subject: c.subject, items: normalize(sources.flatMap((s) => rows.get(s) ?? []), config).items });
    // Let a phase timer speak on a long history.
    if (k % 20 === 19) await Bun.sleep(0);
  }
  const working = parse(await Promise.all(sources.map(async (s) => [await Bun.file(`${root}/${s}`).text().catch(() => ""), s] as [string, string])));
  const last = versions.at(-1);
  if (!last || JSON.stringify(last.items.map((i) => [i.id, i.state])) !== JSON.stringify(working.map((i) => [i.id, i.state])))
    versions.push({ sha: "working", at: new Date().toISOString(), subject: "uncommitted changes", items: working });
  return versions;
}
