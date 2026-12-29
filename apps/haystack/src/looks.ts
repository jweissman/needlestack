// What a listing or a pattern found, kept with the times of the folders it was found in (NS-782). A folder's own change time moves when a name in it
// comes, goes or changes what it is, and nothing can set it back, so while no folder below has moved the answer stands and nothing is listed again.

import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { haystackDir } from "./state.ts";

const FILE = "looks.json";
const VERSION = 1;
/** Checkouts remembered: lanes share the file, and each lists its own folders. */
const ROOTS = 6;
/** A tree of more folders than this (an installed node_modules) is listed each time, as it was. */
const MOST = 5000;

/** `trees`: a folder's stamp and the folders below it; with `open` its answers are not kept. `said`: an answer, and the stamp it was given under. */
interface Kept { at: number; trees: Record<string, { stamp: string; below: string[]; open?: true }>; said: Record<string, [stamp: string, state: string]> }
interface File { version: number; roots: Record<string, Kept> }

export class Looks {
  private had: Kept;
  private now: Kept;
  private times = new Map<string, string | undefined>();
  private stamps = new Map<string, string | undefined>();
  private learned = false;
  constructor(private root: string, private began = Date.now()) {
    this.had = this.file().roots[root] ?? { at: 0, trees: {}, said: {} };
    this.now = { at: this.began, trees: { ...this.had.trees }, said: { ...this.had.said } };
  }

  /**
   * The kept answer to `key` about this folder's own names, or about all below it; else what `look` says. Whatever `look` throws is thrown and not kept.
   * `open`: about the names below it in folders that are not hidden, which is all that a `**` of Bun.Glob walks (NS-974); the checkout's root has an answer then too.
   */
  of(key: string, folder: string, deep: boolean | "open", look: () => string): string {
    const stamp = deep ? this.tree(folder, deep === "open") : this.time(resolve(folder));
    if (stamp === undefined) return look();
    const was = Object.hasOwn(this.had.said, key) ? this.had.said[key] : undefined;
    if (was?.[0] === stamp) return was[1];
    const state = look();
    this.now.said[key] = [stamp, state];
    this.learned = true;
    return state;
  }

  /** When this folder's names last moved, or nothing if there is no such folder or it moved in the last two seconds: a second move in the same tick of the clock would look the same. */
  private time(at: string): string | undefined {
    if (!this.times.has(at)) {
      const st = statSync(at, { bigint: true, throwIfNoEntry: false });
      this.times.set(at, st?.isDirectory() && this.began - Number(st.ctimeMs) > 2000 ? `${st.ctimeNs}:${st.ino}` : undefined);
    }
    return this.times.get(at);
  }

  private stampOf(at: string, below: string[]): string | undefined {
    const sum = new Bun.CryptoHasher("sha1");
    for (const d of ["", ...below]) {
      const t = this.time(d ? join(at, d) : at);
      if (t === undefined) return undefined;
      sum.update(`${d}\0${t}\n`);
    }
    return sum.digest("hex").slice(0, 20);
  }

  /** One stamp for a folder and every folder below it. None for the checkout itself, which holds .git, nor for a tree with links, whose ends can change unseen. */
  private tree(folder: string, unhidden = false): string | undefined {
    const at = resolve(folder);
    const key = unhidden ? `${at}/**` : at;
    if (this.stamps.has(key)) return this.stamps.get(key);
    let stamp: string | undefined;
    if (unhidden || !`${this.root}/`.startsWith(`${at}/`)) {
      const was = Object.hasOwn(this.had.trees, key) ? this.had.trees[key] : undefined;
      if (was && this.stampOf(at, was.below) === was.stamp) stamp = was.open ? undefined : was.stamp;
      else stamp = this.walk(at, key, unhidden);
    }
    this.stamps.set(key, stamp);
    return stamp;
  }

  private walk(at: string, key: string, unhidden: boolean): string | undefined {
    const below: string[] = [];
    let open = false;
    try {
      // Each folder's time is taken before its names are read: one that moves between the two is seen to have moved the next time.
      for (let i = -1; i < below.length && !open; i++) {
        const d = i < 0 ? "" : below[i]!;
        const path = d ? join(at, d) : at;
        this.time(path);
        for (const e of readdirSync(path, { withFileTypes: true })) {
          const name = d ? `${d}/${e.name}` : e.name;
          if (e.isDirectory()) unhidden && e.name.startsWith(".") ? 0 : below.push(name);
          // No `**` goes through a link. One of the installed packages is told by its name alone; any other may be what a pattern names.
          else if (e.isSymbolicLink() && !(unhidden && /(^|\/)node_modules(\/|$)/.test(name))) open = true;
        }
        open ||= below.length > MOST;
      }
    } catch {
      return undefined;
    }
    // What is not kept is remembered by the folder's own time alone, so that it is not walked again only to find that out.
    if (open) below.length = 0;
    const stamp = this.stampOf(at, below);
    if (stamp === undefined) return undefined;
    this.now.trees[key] = open ? { stamp, below, open } : { stamp, below };
    this.learned = true;
    return open ? undefined : stamp;
  }

  private file(): File {
    const dir = haystackDir(this.root);
    try {
      const f = JSON.parse(readFileSync(join(dir!, FILE), "utf8")) as File;
      if (f.version === VERSION) return f;
    } catch {}
    return { version: VERSION, roots: {} };
  }

  keep(): void {
    const dir = haystackDir(this.root);
    if (!this.learned || !dir) return;
    try {
      const roots = Object.entries(this.file().roots).filter(([r]) => r !== this.root && existsSync(r)).sort(([, a], [, b]) => b.at - a.at).slice(0, ROOTS - 1);
      mkdirSync(dir, { recursive: true });
      const tmp = join(dir, `${FILE}.${process.pid}.tmp`);
      writeFileSync(tmp, JSON.stringify({ version: VERSION, roots: { [this.root]: this.now, ...Object.fromEntries(roots) } } satisfies File));
      renameSync(tmp, join(dir, FILE));
    } catch {
      // Not kept: the next look lists again.
    }
  }
}
