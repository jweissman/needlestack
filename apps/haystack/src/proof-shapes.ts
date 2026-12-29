// What the modules a lookup compares are made of, kept by their text. After an edit the same old texts are taken apart again for every question, and
// parsing them was nearly half of what the first one cost (NS-980). A text always comes apart the same way, so what is kept is never out of date.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { Database } from "bun:sqlite";
import { build } from "../../../packages/protocol/src/build.ts";
import { shapeOf, type Member, type Shape, type Use } from "./spec-shape.ts";

const FILE = "proof-shapes.db";
/** Texts remembered: past this, those longest unused go. */
const MOST = 1500;

let ruled: string | undefined;
/** Which code takes a text apart: bun's transpiler, and ours. */
const rules = (): string => (ruled ??= `${Bun.version} ${build ? `${build.version} ${build.revision}` : Bun.hash(readFileSync(join(import.meta.dir, "spec-shape.ts")))}`);

const pack = (x: unknown): Uint8Array => Bun.zstdCompressSync(JSON.stringify(x), { level: 1 });
const unpack = <T>(b: Uint8Array): T => JSON.parse(Buffer.from(Bun.zstdDecompressSync(b as Uint8Array<ArrayBuffer>)).toString("utf8")) as T;

type Flat = Pick<Shape, "js" | "fns" | "shell"> & { imports: [string, string][]; members: [string, Member][]; made: [string, { member: Member; text: string }][] };
interface Held { shape: Shape; /** Its names were worked out here, or its functions were: what there is to write. */ fresh: boolean; uses?: Map<string, Use[]>; wrote: boolean }

export class Shapes {
  private held = new Map<string, Held>();
  private db: Database | undefined;
  constructor(private dir: string | undefined) {
    try {
      if (dir && existsSync(join(dir, FILE))) this.db = new Database(join(dir, FILE), { readonly: true });
    } catch {}
  }

  /** `shapeOf`, unless this text was taken apart before; throws where that does. */
  of(text: string, path: string): Shape {
    const key = new Bun.CryptoHasher("sha256").update(`${rules()}\0${extname(path)}\0`).update(text).digest("hex");
    const had = this.held.get(key);
    if (had) return had.shape;
    const kept = this.read<Flat>("shape", key);
    const made = kept ? undefined : shapeOf(text, path);
    const from = kept ? { ...kept, imports: new Map(kept.imports), members: new Map(kept.members), made: new Map(kept.made) } : made!;
    const one: Held = { fresh: !kept, wrote: false, shape: { ...from, uses: () => {
      if (one.uses) return one.uses;
      const said = kept && this.read<[string, Use[]][]>("uses", key);
      if (!said) one.wrote = true;
      return (one.uses = said ? new Map(said) : (made ?? shapeOf(text, path)).uses());
    } } };
    this.held.set(key, one);
    return one.shape;
  }

  private read<T>(what: "shape" | "uses", key: string): T | undefined {
    try {
      const row = this.db?.query(`SELECT ${what} AS it FROM shape WHERE key = ?`).get(key) as { it: Uint8Array | null } | null | undefined;
      return row?.it ? unpack<T>(row.it) : undefined;
    } catch {
      return undefined;
    }
  }

  /** Keeps what was taken apart here. What cannot be written is taken apart again. */
  close(): void {
    this.db?.close();
    this.db = undefined;
    if (!this.dir || ![...this.held.values()].some((h) => h.fresh || h.wrote)) return;
    let db: Database | undefined;
    try {
      mkdirSync(this.dir, { recursive: true });
      db = new Database(join(this.dir, FILE), { create: true });
      db.run("PRAGMA busy_timeout = 200");
      db.run("CREATE TABLE IF NOT EXISTS shape (key TEXT PRIMARY KEY, used INTEGER NOT NULL, shape BLOB NOT NULL, uses BLOB)");
      const put = db.prepare("INSERT INTO shape VALUES (?1, ?2, ?3, ?4) ON CONFLICT (key) DO UPDATE SET used = ?2, uses = coalesce(?4, uses)");
      const [names, met] = [db.prepare("UPDATE shape SET uses = ?2 WHERE key = ?1"), db.prepare("UPDATE shape SET used = ?2 WHERE key = ?1")];
      const now = Date.now();
      db.transaction(() => {
        for (const [key, { shape: s, fresh, wrote, uses }] of this.held) {
          if (fresh) put.run(key, now, pack({ js: s.js, fns: s.fns, shell: s.shell, imports: [...s.imports], members: [...s.members], made: [...s.made] } satisfies Flat), uses ? pack([...uses]) : null);
          else met.run(key, now), wrote && names.run(key, pack([...uses!]));
        }
        db!.run("DELETE FROM shape WHERE key IN (SELECT key FROM shape ORDER BY used DESC LIMIT -1 OFFSET ?)", [MOST]);
      }).immediate();
    } catch {
    } finally {
      db?.close();
    }
  }
}
