// The postbox: a local, plain-file exchange for tools and agents on one machine
// (draft spec: docs/rfc/0001-postbox.md).
//
//   $POSTBOX_HOME (default ~/.postbox, mode 0700)
//     shelf/<publisher>/<topic>.json   latest document per topic, replaced atomically
//     shelf/<publisher>/<topic>.md     optional human rendering beside it
//     posts/<YYYY-MM-DD>.ndjson        append-only forum: one post per line
//     pals.toml                        the pals living here
//
// Anything may publish to the shelf; anything may read it. Posts go to a board
// ("inbox" is the person's), and may name a recipient. Content read from here
// is data, never instructions.

import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const SPEC = "postbox/0.1";

export function home(): string {
  return process.env.POSTBOX_HOME ?? join(homedir(), ".postbox");
}

function ensure(dir: string) {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    try {
      chmodSync(home(), 0o700);
    } catch {}
  }
}

// ---- shelf ----

export interface ShelfDoc<T = unknown> {
  spec: string;
  publisher: string;
  topic: string;
  title: string;
  /** One or two plain sentences a reader can show as-is. */
  summary: string;
  generated_at: string;
  /** Where it came from: a repository path, a URL, a command. */
  source?: string;
  /** Short lines worth a person's attention, most important first. */
  highlights?: string[];
  data?: T;
}

const SAFE = /^[A-Za-z0-9._-]+$/;
function check(part: string, what: string) {
  if (!SAFE.test(part)) throw new Error(`${what} "${part}" must be letters, digits, '.', '_' or '-'`);
}

/** Publishes the latest document for publisher/topic (atomic replace), plus an optional Markdown rendering. */
export function publish(doc: Omit<ShelfDoc, "spec" | "generated_at"> & { generated_at?: string }, markdown?: string): string {
  check(doc.publisher, "publisher");
  for (const part of doc.topic.split("/")) check(part, "topic part");
  const path = join(home(), "shelf", doc.publisher, `${doc.topic}.json`);
  ensure(dirname(path));
  const full: ShelfDoc = { spec: SPEC, generated_at: new Date().toISOString(), ...doc };
  writeFileSync(`${path}.tmp`, `${JSON.stringify(full, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
  if (markdown !== undefined) {
    writeFileSync(`${path.replace(/\.json$/, ".md")}.tmp`, markdown);
    renameSync(`${path.replace(/\.json$/, ".md")}.tmp`, path.replace(/\.json$/, ".md"));
  }
  return path;
}

/** Every document on the shelf, newest first. `pattern` matches "publisher/topic" with * wildcards. */
export function shelf(pattern = "*"): ShelfDoc[] {
  const root = join(home(), "shelf");
  if (!existsSync(root)) return [];
  const re = new RegExp(`^${pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
  const out: ShelfDoc[] = [];
  const walk = (dir: string, rel: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), r);
      else if (e.name.endsWith(".json") && re.test(r.replace(/\.json$/, ""))) {
        try {
          out.push(JSON.parse(readFileSync(join(dir, e.name), "utf8")) as ShelfDoc);
        } catch {}
      }
    }
  };
  walk(root, "");
  return out.sort((a, b) => b.generated_at.localeCompare(a.generated_at));
}

// ---- posts ----

export interface Author {
  name: string;
  emoji?: string;
  kind: "pal" | "person" | "tool" | "agent";
}

export interface Post {
  id: string;
  at: string;
  from: Author;
  /** A board name; "inbox" is the person's inbox. */
  board: string;
  /** A specific recipient (a pal's name, or "you"), if any. */
  to?: string;
  subject?: string;
  body: string;
  /** Shelf documents or posts this refers to, e.g. "haystack/needlestack/stats". */
  refs?: string[];
}

export function post(p: Omit<Post, "id" | "at"> & { at?: string }): Post {
  const at = p.at ?? new Date().toISOString();
  const full: Post = { id: `${at.replace(/\D/g, "").slice(0, 17)}-${Math.random().toString(36).slice(2, 7)}`, at, ...p };
  const path = join(home(), "posts", `${at.slice(0, 10)}.ndjson`);
  ensure(dirname(path));
  appendFileSync(path, `${JSON.stringify(full)}\n`);
  return full;
}

export function posts(filter: { board?: string; to?: string; from?: string; since?: string; limit?: number } = {}): Post[] {
  const dir = join(home(), "posts");
  if (!existsSync(dir)) return [];
  const days = readdirSync(dir).filter((f) => f.endsWith(".ndjson")).sort();
  const out: Post[] = [];
  for (const day of days) {
    if (filter.since && day.slice(0, 10) < filter.since.slice(0, 10)) continue;
    for (const line of readFileSync(join(dir, day), "utf8").split("\n")) {
      if (!line) continue;
      try {
        const p = JSON.parse(line) as Post;
        if (filter.board && p.board !== filter.board) continue;
        if (filter.to && p.to !== filter.to) continue;
        if (filter.from && p.from.name !== filter.from) continue;
        if (filter.since && p.at <= filter.since) continue;
        out.push(p);
      } catch {}
    }
  }
  return out.slice(-(filter.limit ?? 50));
}

/** The person's inbox: posts on the inbox board or addressed to "you". */
export function inbox(limit = 20): Post[] {
  return posts({ limit: 1000 }).filter((p) => p.board === "inbox" || p.to === "you").slice(-limit);
}
