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

export function defaultHome(): string {
  return process.env.POSTBOX_HOME ?? join(homedir(), ".postbox");
}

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
  /** Where a pal's words came from: which mind, which model, how long it took. */
  meta?: PostMeta;
}

export interface PostMeta {
  /** "local": a model on this machine; "cloud": a frontier API; "built-in": no model at all. */
  mind: "local" | "cloud" | "built-in";
  voice: string;
  model?: string;
  ms?: number;
}

const SAFE = /^[A-Za-z0-9._-]+$/;
function check(part: string, what: string) {
  if (!SAFE.test(part)) throw new Error(`${what} "${part}" must be letters, digits, '.', '_' or '-'`);
}

/** One postbox on disk. Construct it with where it lives and what time it is. */
export class Postbox {
  readonly home: string;
  private readonly now: () => Date;

  constructor(opts: { home?: string; now?: () => Date } = {}) {
    this.home = opts.home ?? defaultHome();
    this.now = opts.now ?? (() => new Date());
  }

  private ensure(dir: string) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      try {
        chmodSync(this.home, 0o700);
      } catch {}
    }
  }

  /** Publishes the latest document for publisher/topic (atomic replace), plus an optional Markdown rendering. */
  publish(doc: Omit<ShelfDoc, "spec" | "generated_at"> & { generated_at?: string }, markdown?: string): string {
    check(doc.publisher, "publisher");
    for (const part of doc.topic.split("/")) check(part, "topic part");
    const path = join(this.home, "shelf", doc.publisher, `${doc.topic}.json`);
    this.ensure(dirname(path));
    const full: ShelfDoc = { spec: SPEC, generated_at: this.now().toISOString(), ...doc };
    writeFileSync(`${path}.tmp`, `${JSON.stringify(full, null, 2)}\n`);
    renameSync(`${path}.tmp`, path);
    if (markdown !== undefined) {
      const md = path.replace(/\.json$/, ".md");
      writeFileSync(`${md}.tmp`, markdown);
      renameSync(`${md}.tmp`, md);
    }
    return path;
  }

  /** Every document on the shelf, newest first. `pattern` matches "publisher/topic" with * wildcards. */
  shelf(pattern = "*"): ShelfDoc[] {
    const root = join(this.home, "shelf");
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

  post(p: Omit<Post, "id" | "at"> & { at?: string }): Post {
    const at = p.at ?? this.now().toISOString();
    const full: Post = { id: `${at.replace(/\D/g, "").slice(0, 17)}-${Math.random().toString(36).slice(2, 7)}`, at, ...p };
    const path = join(this.home, "posts", `${at.slice(0, 10)}.ndjson`);
    this.ensure(dirname(path));
    appendFileSync(path, `${JSON.stringify(full)}\n`);
    return full;
  }

  posts(filter: { board?: string; to?: string; from?: string; since?: string; limit?: number; between?: [string, string] } = {}): Post[] {
    const dir = join(this.home, "posts");
    if (!existsSync(dir)) return [];
    const out: Post[] = [];
    for (const day of readdirSync(dir).filter((f) => f.endsWith(".ndjson")).sort()) {
      if (filter.since && day.slice(0, 10) < filter.since.slice(0, 10)) continue;
      for (const line of readFileSync(join(dir, day), "utf8").split("\n")) {
        if (!line) continue;
        try {
          const p = JSON.parse(line) as Post;
          if (filter.board && p.board !== filter.board) continue;
          if (filter.to && p.to !== filter.to) continue;
          if (filter.from && p.from.name !== filter.from) continue;
          if (filter.since && p.at <= filter.since) continue;
          if (filter.between) {
            const [a, b] = filter.between;
            const pair = (x: string, y: string) => (p.from.name === x && p.to === y) || (p.from.name === y && p.to === x);
            if (!pair(a, b)) continue;
          }
          out.push(p);
        } catch {}
      }
    }
    return out.slice(-(filter.limit ?? 50));
  }

  /** Rewrites history when a name changes: posts from or to `from` become from or to `to` (one file at a time, atomically). */
  renameAuthor(from: string, to: string) {
    const dir = join(this.home, "posts");
    if (!existsSync(dir)) return;
    for (const day of readdirSync(dir).filter((f) => f.endsWith(".ndjson"))) {
      const path = join(dir, day);
      const lines = readFileSync(path, "utf8").split("\n").map((line) => {
        if (!line) return line;
        try {
          const p = JSON.parse(line) as Post;
          if (p.from.name !== from && p.to !== from) return line;
          if (p.from.name === from) p.from = { ...p.from, name: to };
          if (p.to === from) p.to = to;
          return JSON.stringify(p);
        } catch {
          return line;
        }
      });
      writeFileSync(`${path}.tmp`, lines.join("\n"));
      renameSync(`${path}.tmp`, path);
    }
  }

  /** The person's inbox: posts on the inbox board or addressed to "you". */
  inbox(limit = 20): Post[] {
    return this.posts({ limit: 1000 }).filter((p) => p.board === "inbox" || p.to === "you").slice(-limit);
  }
}

// The module-level functions use a postbox at $POSTBOX_HOME (or ~/.postbox), read fresh each call.
export const home = () => defaultHome();
export const publish = (...a: Parameters<Postbox["publish"]>) => new Postbox().publish(...a);
export const shelf = (...a: Parameters<Postbox["shelf"]>) => new Postbox().shelf(...a);
export const post = (...a: Parameters<Postbox["post"]>) => new Postbox().post(...a);
export const posts = (...a: Parameters<Postbox["posts"]>) => new Postbox().posts(...a);
export const inbox = (...a: Parameters<Postbox["inbox"]>) => new Postbox().inbox(...a);
