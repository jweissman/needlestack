// The names of the tests in each spec file, kept by its text (NS-974). Every question about pins read them out of every pinned spec again, a fifth of
// what it cost; a text always declares the same tests, so what is kept is never out of date.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "../../../packages/protocol/src/build.ts";
import { haystackDir } from "./state.ts";

export type Declared = Map<string, { disabled: boolean }>;

const FILE = "declared-tests.json";
const VERSION = 1;
/** Texts remembered: each lane has its own of the files it changed. */
const MOST = 2000;

/** Which code reads the names: another hs may read them otherwise. */
const rules = (): string => (build ? `${build.version} ${build.revision}` : String(Bun.hash(readFileSync(join(import.meta.dir, "pins.ts")))));

/** A test's name, and with it a 1 where it is disabled. */
type Flat = (string | [string, 1])[];

export class DeclaredTests {
  private had: Record<string, Flat> = {};
  private now = new Map<string, Flat>();
  private learned = false;
  private readonly dir: string | undefined;
  private readonly rules = rules();
  constructor(root: string) {
    this.dir = haystackDir(root) ?? undefined;
    this.had = this.file();
  }

  /** What `read` says of this text, or said of it before. */
  of(text: string, read: (text: string) => Declared): Declared {
    const key = new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, 32);
    let flat = this.now.get(key) ?? (Object.hasOwn(this.had, key) ? this.had[key] : undefined);
    if (!flat) {
      flat = [...read(text)].map(([name, { disabled }]) => (disabled ? [name, 1] : name));
      this.learned = true;
    }
    this.now.set(key, flat);
    return new Map(flat.map((t): [string, { disabled: boolean }] => (typeof t === "string" ? [t, { disabled: false }] : [t[0], { disabled: true }])));
  }

  private file(): Record<string, Flat> {
    try {
      const f = JSON.parse(readFileSync(join(this.dir!, FILE), "utf8")) as { version: number; rules: string; texts: Record<string, Flat> };
      if (f.version === VERSION && f.rules === this.rules) return f.texts;
    } catch {}
    return {};
  }

  /** Keeps what was read here, before what others kept; past the most, the last of those go. What cannot be written is read again. */
  keep(): void {
    if (!this.learned || !this.dir) return;
    try {
      const texts = Object.fromEntries([...this.now, ...Object.entries(this.file()).filter(([key]) => !this.now.has(key))].slice(0, MOST));
      mkdirSync(this.dir, { recursive: true });
      const tmp = join(this.dir, `${FILE}.${process.pid}.tmp`);
      writeFileSync(tmp, JSON.stringify({ version: VERSION, rules: this.rules, texts }));
      renameSync(tmp, join(this.dir, FILE));
    } catch {}
  }
}
