// Register history, read from git: when each item appeared, changed state and
// closed. Git is the register's history, so nothing here is stored separately.

import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { normalize, parseRegister, type Item } from "./register.ts";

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

function git(root: string, ...args: string[]): string | undefined {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "ignore" });
  return r.exitCode === 0 ? r.stdout.toString() : undefined;
}

/** Committed versions of the register (oldest first), then the working tree if it differs. */
export async function registerVersions(root: string, config: RegisterConfig = {}, limit = 200): Promise<Version[]> {
  const sources = config.sources ?? [];
  if (!sources.length) return [];
  const log = git(root, "log", `-n${limit}`, "--format=%H%x09%cI%x09%s", "--", ...sources);
  if (log === undefined) return [];
  const commits = log.trim().split("\n").filter(Boolean).map((l) => l.split("\t") as [string, string, string]).reverse();
  const parse = (texts: [string, string][]) => normalize(texts.flatMap(([text, source]) => parseRegister(text, source)), config).items;
  const versions: Version[] = commits.map(([sha, at, subject]) => ({
    sha: sha.slice(0, 7),
    at,
    subject,
    items: parse(sources.map((s) => [git(root, "show", `${sha}:${s}`) ?? "", s] as [string, string])),
  }));
  const working = parse(await Promise.all(sources.map(async (s) => [await Bun.file(`${root}/${s}`).text().catch(() => ""), s] as [string, string])));
  const last = versions.at(-1);
  if (!last || JSON.stringify(last.items.map((i) => [i.id, i.state])) !== JSON.stringify(working.map((i) => [i.id, i.state])))
    versions.push({ sha: "working", at: new Date().toISOString(), subject: "uncommitted changes", items: working });
  return versions;
}
