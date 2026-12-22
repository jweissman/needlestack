// The texts proofs compare a changed module with (NS-677), kept beside the proofs in SQLite so that one can be read without the rest.

import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

const TEXTS = "proof-texts.db";

/** The text of every module a record was made with, by its hash, so that what changed since can be told function by function. */
export class Texts {
  private db: Database;
  constructor(dir: string, readonly: boolean) {
    this.db = new Database(join(dir, TEXTS), readonly ? { readonly: true } : { create: true });
    this.db.run("PRAGMA busy_timeout = 5000");
    if (!readonly) this.db.run("CREATE TABLE IF NOT EXISTS text (hash TEXT PRIMARY KEY, body BLOB NOT NULL) WITHOUT ROWID");
  }
  static open(dir: string | undefined): Texts | undefined {
    try {
      return dir && existsSync(join(dir, TEXTS)) ? new Texts(dir, true) : undefined;
    } catch {
      return undefined;
    }
  }
  get(hash: string): string | undefined {
    try {
      const row = this.db.query("SELECT body FROM text WHERE hash = ?").get(hash) as { body: Uint8Array<ArrayBuffer> } | null;
      return row ? gunzipSync(row.body).toString("utf8") : undefined;
    } catch {
      return undefined;
    }
  }
  /** Keeps the texts of these modules, and drops those no record needs. */
  keep(needed: Map<string, string>, text: (hash: string, path: string) => string | undefined): void {
    this.db.transaction(() => {
      const have = new Set((this.db.query("SELECT hash FROM text").all() as { hash: string }[]).map((r) => r.hash));
      const [put, drop] = [this.db.prepare("INSERT OR IGNORE INTO text VALUES (?, ?)"), this.db.prepare("DELETE FROM text WHERE hash = ?")];
      for (const [hash, path] of needed) {
        if (have.has(hash)) continue;
        const body = text(hash, path);
        if (body !== undefined) put.run(hash, gzipSync(body));
      }
      for (const h of have) if (!needed.has(h)) drop.run(h);
    })();
  }
  close = () => this.db.close();
}
