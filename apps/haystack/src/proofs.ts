// NS-661: a spec already proved at the same inputs is looked up, not guessed at.
//
// `run` runs spec files isolated, with the recorder (spec-reads.ts) loaded first, and keeps for each what it loaded and
// read, with the content each had, and how its tests ended. `known` then says of a spec, without running it: proved
// (it passed and everything it read is as it was), failed (the same, but it failed), or must run, and why. Nothing is
// skipped on this yet: every run says which specs it would have skipped, and which of those failed.

import { dayOf } from "./calendar.ts";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, type Stats, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { gunzipSync } from "node:zlib";
import { commonDirOf, counted, inScope, ranSomething, recordsIn, remembered, statusZ } from "./gitmemo.ts";
import { headOf } from "./head.ts";
import { taskOf } from "./invocations.ts";
import { withLock, writeAtomic } from "./lock.ts";
import { Looks } from "./looks.ts";
import { Marks } from "./marks.ts";
import { fileHashes } from "./measure.ts";
import { specResults, type TestEnd } from "./test-ends.ts";
import { Shapes } from "./proof-shapes.ts";
import { Texts } from "./proof-texts.ts";
// @ts-expect-error the recorder's text, not its exports: a compiled hs carries it and writes it beside the run
import recorder from "./spec-reads.ts" with { type: "text" };
import { plainName } from "./plain-name.ts";
import { answered, keepAnswer, questionKey } from "./proof-answers.ts";
import { flowOf, type Loaded, type Reached } from "./data-flow.ts";
import { changeOf, ranIn, readersOf, type Change, type Shape } from "./spec-shape.ts";
import { isPure } from "./state.ts";
import { revisionOf } from "./version.ts";
import { forgetBetween } from "./stays.ts";

export const [FILE, LOG, VERSION] = ["proofs.json.zst", "proofs.ndjson", 5];
/** Version 4: the same records, each naming its inputs in a list of numbers. Read until the new file is written, which takes its place. */
const BEFORE = "proofs.json.gz";
const TIMEOUT_MS = 30_000;
const [KEEP_MS, WINDOW_MS, EARNED, PAST] = [90 * 86_400_000, 30 * 86_400_000, 10, 4];

/**
 * How it was looked at (f, l, L, g, q as in spec-reads.ts; v: the runtime; s: which names in a folder of modules one import could mean; m: a module whose functions were watched; p: a package.json, as bun reads it), the path from the root, and what was
 * there. For a module, the functions the spec ran, too: where the last one known ends, then where each that ran ends, each as its distance from the one before.
 */
type Input = [how: string, path: string, state: string, ran?: string];
interface Kept {
  at: string;
  revision: string;
  ms: number;
  ended: "passed" | "failed";
  tests: Record<string, TestEnd>;
  /** Which of the store's inputs. */
  inputs: Marks;
  /** Why its inputs do not say everything: it always runs. */
  open?: string;
  /** Runs in a shared process since its record was made alone. */
  shared?: number;
  /** The worktree it ran in. */
  tree?: string;
}
interface Store {
  version: number;
  inputs: Input[];
  /** The last run of each spec, in whatever worktree. */
  specs: Record<string, Kept>;
  /** Passes before that one (`passesOf`): an edit undone, or a neighbour's run, costs no proof. An older hs leaves them out. */
  past?: Record<string, Kept[]>;
  /** What the file held, by its hash; none where there is none. */
  stamp?: string;
}

export interface Known {
  spec: string;
  state: "proved" | "failed" | "must run";
  why?: string;
  /** Its last run used what hs cannot follow, so it must run whatever changed: `why` says what (NS-880). */
  open?: true;
  /** The last recorded run, whatever has changed since. */
  last?: { at: string; revision: string; ended: "passed" | "failed"; ms: number };
}

const dirOf = (root: string): string | undefined => { const common = isPure() ? undefined : commonDirOf(root); return common && recordsIn(common, root); };

type Read = Omit<Kept, "inputs"> & { inputs: Marks | string | number[] };

function load(root: string): Store {
  const dir = dirOf(root);
  for (const [file, open, version] of dir ? ([[FILE, Bun.zstdDecompressSync, VERSION], [BEFORE, gunzipSync, 4]] as const) : [])
    try {
      const bytes = readFileSync(join(dir!, file));
      const s = JSON.parse(open(bytes).toString("utf8")) as Omit<Store, "specs"> & { specs: Record<string, Read>; past?: Record<string, Read[]> };
      if (s.version !== version) continue;
      for (const k of [...Object.values(s.specs), ...Object.values(s.past ?? {}).flat()]) k.inputs = typeof k.inputs === "string" ? Marks.read(k.inputs, s.inputs.length) : Marks.of(k.inputs as number[], s.inputs.length);
      return { ...(s as Store), stamp: sha(bytes) };
    } catch {}
  return { version: VERSION, inputs: [], specs: {} };
}

/** The inputs a record names. */
const inputsIn = (store: Store, k: Kept): Input[] => k.inputs.places().map((i) => store.inputs[i]!);

const sha = (b: string | Uint8Array) => new Bun.CryptoHasher("sha1").update(b).digest("hex").slice(0, 20);

/** The names in a folder that an import with no extension could mean as well as another there: a.ts and a.tsx, dir.ts and dir/index.ts (NS-778). A new one can take the import over. */
function rivals(folder: string): string[] {
  const by = new Map<string, string[]>();
  const names = readdirSync(folder, { withFileTypes: true });
  for (const { name } of names) {
    const stem = /^(.+)\.(?:[cm]?[jt]sx?|json)$/.exec(name)?.[1];
    if (stem && !stem.endsWith(".d")) by.set(stem, [...(by.get(stem) ?? []), name]);
  }
  for (const d of names) if (d.isDirectory() && by.has(d.name) && readdirSync(join(folder, d.name)).some((n) => /^(index\.([cm]?[jt]sx?|json)|package\.json)$/.test(n))) by.get(d.name)!.push(`${d.name}/`);
  return [...by.values()].filter((v) => v.length > 1).map((v) => v.sort().join(" ")).sort();
}

/** The fields of a package.json that only describe the package or name its commands: bun reads none of them to find or load a module. */
const DESCRIBES = ["version", "description", "keywords", "homepage", "bugs", "license", "author", "contributors", "funding", "repository", "scripts"];

/** A package.json without those, so that a release's new version number is no change to a spec that never opened the file. Any field not named there counts, in the order written. */
const resolved = (text: string): string => {
  try {
    const all = JSON.parse(text) as Record<string, unknown>;
    return JSON.stringify(Object.entries(all).filter(([k]) => !DESCRIBES.includes(k)));
  } catch {
    return text; // not plain JSON: all of it
  }
};

/** What a path is beside what it holds: a file or a folder, its mode, and for a link where it points and leads. Paths in the repository are said from its root, as each lane has its own. */
function shape(at: string, root: string, folder: (at: string) => string): string {
  const of = (st: Stats) => `${st.isDirectory() ? "d" : st.isFile() ? "f" : st.isSymbolicLink() ? "l" : "?"}${(st.mode & 0o7777).toString(8)}`;
  const here = (p: string) => (p === root ? "." : p.startsWith(`${root}/`) ? p.slice(root.length + 1) : p);
  const own = lstatSync(at);
  // A path that is no link itself is where its folder is: thousands of them lie in a few hundred folders (NS-970).
  const real = own.isSymbolicLink() ? realpathSync(at) : at === dirname(at) ? at : join(folder(dirname(at)), basename(at));
  // The root's own mode is each checkout's: git does not keep it, and lanes share the record.
  if (!own.isSymbolicLink() && real === root) return "d .";
  const link = own.isSymbolicLink() ? ` ${here(readlinkSync(at))} ${of(statSync(at))}` : "";
  return `${of(own)}${link} ${here(real)}`;
}

/** `**`, or some folders by name and then `**`, and last a file's name with no folder in it. */
const UNHIDDEN = /^(\{[\w,-]+\}\/)?\*\*\/[^/{}]+$/;

/** The world as a spec's inputs see it, each looked at once. */
export class World {
  private seen = new Map<string, string>();
  private hashes: ReturnType<typeof fileHashes>;
  private looks: Looks;
  /** `settled`: nothing runs while this looks, so what the command has asked git already still stands (NS-974). */
  constructor(readonly root: string, private readonly settled = false) {
    this.hashes = fileHashes(root);
    this.looks = new Looks(root);
  }
  /** Keeps the hashes it took, so the next look reads only what changed. */
  keep = () => (this.hashes.keep(), this.looks.keep());
  state(how: string, path: string): string {
    const key = `${how}${path}`;
    let s = this.seen.get(key);
    if (s === undefined) this.seen.set(key, (s = this.look(how, path)));
    return s;
  }
  /** What was seen of it before, if it was looked at. */
  was = (how: string, path: string) => this.seen.get(`${how}${path}`);
  private question(path: string): { argv: string[]; cwd: string } | undefined {
    const [cwd, args] = JSON.parse(path) as [string, string[]];
    return /^(ls-files|cat-file|rev-parse|rev-list|merge-base|status --porcelain|diff --quiet|config( --(global|local|system|null|bool|type=\w+))* --get(-all|-regexp)?)( |$)/.test(args.join(" ")) && existsSync(this.at(cwd)) ? { argv: ["git", ...args], cwd: this.at(cwd) } : undefined; // a folder that is gone answers nothing
  }
  /** What git would print for this, where hs knows it already: of the questions hs's own programs ask, half are ones this command has asked or can read from git's files. */
  private told(path: string): string | undefined {
    const ask = this.settled && inScope() && !process.env.GIT_DIR ? this.question(path) : undefined;
    if (!ask) return undefined;
    const said = ask.argv.slice(1).join(" ");
    if (said === "rev-parse --path-format=absolute --git-common-dir") {
      // The same for each folder of the checkout that is in no repository of its own.
      for (let d = ask.cwd; d !== this.root; d = dirname(d)) if (!d.startsWith(`${this.root}/`) || existsSync(join(d, ".git"))) return undefined;
      const common = commonDirOf(this.root);
      return common && `${realpathSync(common)}\n`;
    }
    if (ask.cwd !== this.root) return undefined;
    if (said === "rev-parse --short HEAD") return headOf(this.root)?.concat("\n");
    // Where the status names no tracked file, both of these are silent; what they say of one is asked.
    if (said === "status --porcelain --untracked-files=no" || said === "diff --quiet --no-ext-diff HEAD") return statusZ(this.root)?.split("\0").every((e) => !e || e.startsWith("??")) ? "" : undefined;
    return undefined;
  }
  /** Looks at all of these, git answering its questions together meanwhile: one after another they were 5 waits on a real adopter (NS-782). */
  async all(inputs: Input[]): Promise<this> {
    // Records made at other commits hold the same question with another answer: it is asked once (NS-971).
    const questions = new Set(inputs.filter(([how, path]) => how === "q" && !this.seen.has(`q${path}`)).map(([, path]) => path));
    for (const path of questions) {
      const said = this.told(path);
      if (said !== undefined) this.seen.set(`q${path}`, sha(`0 ${said}`)), questions.delete(path);
    }
    const answers = [...questions].filter((path) => this.question(path)).map(async (path) => {
      const { argv, cwd } = this.question(path)!;
      const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
      const out = Buffer.from(await new Response(p.stdout).arrayBuffer());
      this.seen.set(`q${path}`, sha(`${await p.exited} ${out.toString("latin1")}`));
    });
    for (const [how, path] of inputs) if (how !== "q") this.state(how, path);
    await Promise.all(answers);
    return this;
  }
  private look(how: string, path: string): string {
    if (how === "v") return runtime();
    if (how === "q") {
      const ask = this.question(path);
      if (!ask) return "unreadable";
      const r = Bun.spawnSync(ask.argv, { cwd: ask.cwd, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
      return sha(`${r.exitCode} ${r.stdout.toString("latin1")}`);
    }
    try {
      if (how === "g") {
        const [cwd, pattern, options] = JSON.parse(path) as [string, string, object];
        const find = () => sha(this.matching(this.at(cwd), pattern, options).sort().join("\n"));
        const from = pattern.split("/");
        const wild = from.findIndex((p) => /[*?[{\\!]/.test(p));
        // Only a pattern that stays below its plain start and follows no link is answered by the folders there.
        const below = wild > 0 && !from.includes("..") && Object.keys(options).every((k) => k === "dot" || k === "onlyFiles" || k === "absolute");
        // From the root, one that is all `**`: what it finds is told by the names in the folders that are not hidden.
        if (UNHIDDEN.test(pattern) && !pattern.includes("node_modules") && Object.entries(options).every(([k, v]) => k === "onlyFiles" && v === true)) return this.looks.of(`g${path}`, this.at(cwd), "open", find);
        return below ? this.looks.of(`g${path}`, join(this.at(cwd), ...from.slice(0, wild)), true, find) : find();
      }
      const at = this.at(path);
      if (how === "t") return shape(at, this.folder(this.root), this.folder);
      if (how === "p") return sha(resolved(readFileSync(at, "utf8")));
      if (how === "s") return this.looks.of(`s${path}`, at, true, () => sha(rivals(at).join("\n")));
      if (how === "l" || how === "L") return this.looks.of(`${how}${path}`, at, how === "L", () => this.listed(how, path, at));
      return this.listed(how, path, at);
    } catch (e) {
      return ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "") ? "absent" : "unreadable";
    }
  }
  private reals = new Map<string, string>();
  /** Where a folder really is, asked once of each. */
  private folder = (at: string): string => {
    let real = this.reals.get(at);
    if (real === undefined) this.reals.set(at, (real = realpathSync(at)));
    return real;
  };
  private listed(how: string, path: string, at: string): string {
    const st = statSync(at, { bigint: true });
    if (!st.isDirectory()) return st.isFile() ? this.hashes.of(path, st) : "special";
    return how === "f" ? "dir" : sha((readdirSync(at, { recursive: how === "L" }) as string[]).sort().join("\n"));
  }
  private folders = new Map<string, string[]>();
  /**
   * What Bun.Glob would find. The specs of a real adopter ask 68 patterns of the same few folders, and each walked them again: a folder is
   * listed once and its patterns are matched against that (NS-765). Anything but a plain pattern with ** is scanned as it was. Where a match and a scan
   * ever differed, the spec would run again, never be skipped.
   */
  matching(cwd: string, pattern: string, options: object): string[] {
    // A name with nothing to match is a file that is there or not; a folder or a link is left to the scan.
    const named = Object.entries(options).every(([k, v]) => (k === "onlyFiles" && v === true) || (k === "dot" && v === true)) ? plainName(cwd, pattern) : undefined;
    if (named) return named;
    const parts = pattern.split("/");
    const from = parts.findIndex((p) => /[*?[{\\!]/.test(p));
    const plain = parts[from] === "**" && !parts.some((p) => p === "" || /(^|[{,[])\./.test(p)) && Object.entries(options).every(([k, v]) => k === "dot" && v === false);
    if (!plain) return [...new Bun.Glob(pattern).scanSync({ ...options, cwd })];
    const base = parts.slice(0, from).join("/");
    // A folder listed for another pattern holds this one's too.
    let up = base;
    while (up && !this.folders.has(`${cwd}\0${up}`)) up = up.includes("/") ? up.slice(0, up.lastIndexOf("/")) : "";
    const at = this.folders.has(`${cwd}\0${up}`) ? up : base;
    const key = `${cwd}\0${at}`;
    let names = this.folders.get(key);
    if (!names) this.folders.set(key, (names = [...new Bun.Glob(`${at ? `${at}/` : ""}**/*`).scanSync({ cwd })]));
    const glob = new Bun.Glob(pattern);
    return names.filter((n) => glob.match(n));
  }
  private read = new Map<string, string>();
  text(path: string): string {
    let t = this.read.get(path);
    if (t === undefined) this.read.set(path, (t = readFileSync(this.at(path), "utf8")));
    return t;
  }
  at = (path: string) => (isAbsolute(path) ? path : join(this.root, path));
}

let ran: string | undefined;
forgetBetween(() => void (ran = undefined));
/** Moved on when the recorder learns to see what it passed over (2: modes, links and mapped files, NS-913; 3: what a tsconfig.json extends): a record made
 * before cannot say it was looked at, so it proves nothing, and its spec runs once more. */
const RECORDER = 3;
/** What runs the specs, and the few settings of the environment that change what most programs do. */
function runtime(): string {
  if (ran) return ran;
  const bun = Bun.which("bun");
  const st = bun ? statSync(realpathSync(bun)) : undefined;
  const env = ["TZ", "LANG", "LC_ALL", "NODE_ENV", "CI"].map((k) => `${k}=${process.env[k] ?? ""}`).join(" ");
  return (ran = `${process.platform}-${process.arch} bun ${st?.size}:${st?.mtimeMs} ${env} recorder ${RECORDER}`);
}

/** Read by bun itself before any spec, so the recorder cannot see them. */
const SETTINGS = ["bunfig.toml", "bun.lock", "bun.lockb", ".env", ".env.local", ".env.test", ".env.test.local", ".env.development", ".env.production"];

/** What the recorder wrote of a spec. */
interface Seen { modules: string[]; reads: string[]; open: string[]; ran?: Record<string, number[]>; before?: Omit<Seen, "modules" | "before"> & { spec: string } }

/** The repository's modules that these ones import, and those import in turn, whether or not the program came to load them: one that quit as it loaded lists none of what brought it there. */
function withImports(modules: string[], imports: Map<string, string[]>): string[] {
  const all = new Set(modules);
  for (const m of all) {
    if (m.includes("/node_modules/") || !/\.[cm]?[jt]sx?$/.test(m)) continue;
    let its = imports.get(m);
    if (!its) {
      its = [];
      try {
        for (const { path } of new Bun.Transpiler({ loader: /x$/.test(m) ? "tsx" : "ts" }).scanImports(readFileSync(m))) try {
          const at = Bun.resolveSync(path, dirname(m));
          if (isAbsolute(at)) its.push(at);
        } catch {} // one that is not there stopped the program, or was never come to
      } catch {}
      imports.set(m, its);
    }
    for (const at of its) all.add(at);
  }
  return [...all];
}

/** A record with those of the programs followed from it, and from them (NS-683). They are looked at module by module, so theirs are files that were read. */
function withKids(dir: string, seen: Seen, imports: Map<string, string[]>): Seen {
  const out: Seen = { ...seen, reads: seen.reads.filter((r) => r[0] !== "k") };
  for (const k of seen.reads) {
    if (k[0] !== "k") continue;
    let kid: Seen | undefined;
    try {
      kid = withKids(dir, JSON.parse(readFileSync(join(dir, `${k.slice(1)}.kid`), "utf8").trimEnd().split("\n").at(-1)!) as Seen, imports);
    } catch {}
    if (kid) kid.modules = withImports(kid.modules, imports);
    if (!kid) out.open = [...out.open, "starts a program that left no record of what it read"];
    else {
      out.modules = [...out.modules, ...kid.modules];
      out.reads.push(...kid.reads, ...kid.modules.map((m) => `f+${m}`));
      out.open = [...out.open, ...kid.open.map((why) => `starts a program that ${why}`.replace(/^(starts a program that )+/, "$1"))];
    }
  }
  return out;
}

/** The lines one process wrote, with each module's name put back for its number. */
function told(dir: string, text: string, imports: Map<string, string[]>): (Seen & { spec: string })[] {
  type Line = { spec: string; from: number; names: string[]; modules: number[]; reads: string[]; open: string[]; ran?: number[][]; after?: boolean };
  const out: (Seen & { spec: string })[] = [];
  let names: string[] = [];
  for (const l of text.split("\n")) {
    if (!l) continue;
    const r = JSON.parse(l) as Line;
    names = [...names.slice(0, r.from), ...r.names]; // an isolated spec counts from nought again
    const last = r.after ? out.at(-1) : undefined;
    out.push({
      ...withKids(dir, { modules: r.modules.map((n) => names[n]!), reads: r.reads, open: r.open }, imports), spec: r.spec,
      ...(r.ran ? { ran: Object.fromEntries(r.ran.map(([n, ...ends]) => [names[n!]!, ends])) } : {}),
      ...(last ? { before: { spec: last.spec, reads: last.reads, open: last.open, ran: last.ran } } : {}),
    });
  }
  return out;
}

/** A tsconfig.json or jsconfig.json and every file it takes settings from by `extends`. Bun joins what is written there to the folder of the file it is in, and looks for no package. */
function configsOf(root: string, path: string, seen = new Set<string>()): string[] {
  if (seen.has(path)) return [];
  seen.add(path);
  let from: unknown;
  try {
    from = (Bun.JSONC.parse(readFileSync(resolve(root, path), "utf8")) as { extends?: unknown }).extends;
  } catch {
    return [path];
  }
  const named = [from].flat().filter((f): f is string => typeof f === "string" && f !== "");
  return [path, ...named.flatMap((f) => configsOf(root, relative(root, resolve(root, dirname(path), f)), seen))];
}

const CODE = /\.[cm]?[jt]sx?$/;

/** A recorded spec's inputs: what it loaded and read, and what decided how bun ran it. Undefined paths are outside the question: temporary files, devices, and node_modules/.cache, whose entries a tool may drop at any time and makes again from what the spec also read. */
function inputsOf(root: string, spec: string, { modules, reads, ran }: Seen): [how: string, path: string, there?: boolean, ran?: number[]][] {
  const real = realpathSync(root);
  const temps = [...new Set([tmpdir(), realpathSync(tmpdir())])];
  const short = (p: string): string | undefined => {
    if (p.includes("/node_modules/.cache")) return undefined;
    for (const r of [root, real]) if (p === r || p.startsWith(r + sep)) return relative(r, p) || ".";
    return temps.some((t) => p.startsWith(t + sep) || p === t) || p.startsWith("/dev/") ? undefined : p;
  };
  const out = new Map<string, [string, string, boolean?, number[]?]>();
  const add = (how: string, path: string | undefined, there?: boolean, ends?: number[]) => void (path !== undefined && out.set(`${how}${path}`, [how, path, there, ends]));
  add("v", "runtime");
  for (const s of SETTINGS) add("f", s);
  add("f", join(dirname(spec), "__snapshots__", `${spec.split("/").at(-1)}.snap`));
  const dirs = new Set<string>(["."]);
  for (const m of [spec, ...modules]) {
    if (/^(bun|node):/.test(m)) continue;
    const p = isAbsolute(m) ? short(m) : m;
    // The spec itself is looked at whole: a changed test is a test to run.
    const ends = m === spec || p === spec || !p || isAbsolute(p) ? undefined : ran?.[m];
    // Data imported as a module: who has it can be told from the text of what imports it (NS-967). One that is opened too is among the reads, whole. bun
    // names a text it loads as a module with no function in it.
    if (p && p !== spec && m !== spec && !isAbsolute(p) && !p.includes("node_modules/") && /\.\w+$/.test(p) && !CODE.test(p) && !/\.html?$/.test(p) && !ends?.some((e) => e > 0)) add("d", p);
    else if (ends) add("m", p, undefined, ends);
    else add("f", p);
    // An installed package is what the lockfile says it is; the repository's own code is found through these two files.
    if (!p || isAbsolute(p) || p.includes("node_modules/")) continue;
    add("s", dirname(p));
    if (p.includes("/index.")) add("s", dirname(dirname(p)));
    for (let d = dirname(p); !dirs.has(d); d = dirname(d)) dirs.add(d);
  }
  // What bun reads of a package.json by itself; a spec or program that opens one has it among its reads, whole.
  for (const d of dirs) {
    add("p", join(d, "package.json"));
    for (const name of ["tsconfig.json", "jsconfig.json"]) for (const c of configsOf(root, join(d, name))) add("f", c);
  }
  for (const r of reads) {
    const how = r[0]!;
    if (how === "q") {
      const [cwd, args] = JSON.parse(r.slice(1)) as [string, string[]];
      add("q", JSON.stringify([short(cwd) ?? ".", args]));
    } else if (how === "t" && /\/node_modules(\/|$)/.test(r)) continue; // as the lockfile says, however a lane links to it
    else if (how !== "g") add(how, short(r.slice(2)), r[1] === "+");
    else {
      const [cwd, pattern, options] = JSON.parse(r.slice(1)) as [string, string, object];
      const at = short(cwd);
      if (at !== undefined) add("g", JSON.stringify([at, pattern, options]));
    }
  }
  return [...out.values()];
}

const toml = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(toml).join(", ")}]` : v && typeof v === "object" ? `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)} = ${toml(x)}`).join(", ")} }` : JSON.stringify(v);

/** The repository's bunfig with the recorder first, for its specs or for a program they start: --preload would put it after the repository's own. */
function config(root: string, preload: string, specs = true): string {
  const path = join(root, "bunfig.toml");
  const c = (existsSync(path) ? Bun.TOML.parse(readFileSync(path, "utf8")) : {}) as Record<string, any>;
  const list = (v: unknown) => (v === undefined ? [] : [v].flat() as string[]).map((p) => (/^\.\.?\//.test(p) ? resolve(root, p) : p));
  // [test] preload stands in for the top level's under bun test.
  if (specs) {
    c.test = { ...c.test, preload: [preload, ...list(c.test?.preload ?? c.preload)] };
    delete c.preload;
  } else c.preload = [preload, ...list(c.preload)];
  return Object.entries(c).map(([k, v]) => `${JSON.stringify(k)} = ${toml(v)}\n`).join("");
}

/**
 * What a command of this repository read (NS-1051): each bun it is made of is followed as one that a spec starts is. The paths it opened
 * or looked for, without the modules it loaded and directories; undefined where no bun of it left a record.
 */
export async function readsOf(root: string, start: (env: Record<string, string>) => Promise<unknown>): Promise<string[] | undefined> {
  const tmp = mkdtempSync(join(tmpdir(), "haystack-reads-"));
  try {
    writeFileSync(join(tmp, "spec-reads.ts"), recorder as string);
    writeFileSync(join(tmp, "kid.toml"), config(root, join(tmp, "spec-reads.ts"), false));
    writeFileSync(join(tmp, "bare.toml"), `preload = ${toml([join(tmp, "spec-reads.ts")])}\n`);
    await start({ HAYSTACK_READS: tmp, HAYSTACK_READS_OF: "command", HAYSTACK_READS_ROOT: root, BUN_OPTIONS: `--config=${join(tmp, "kid.toml")}` });
    // One line for each bun, the last of a process whole; a program it started has a record of its own.
    const seen = readdirSync(tmp).filter((f) => f.endsWith(".kid")).flatMap((f) => readFileSync(join(tmp, f), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as { modules: string[]; reads: string[] }));
    if (!seen.length) return undefined;
    const modules = new Set(seen.flatMap((s) => s.modules));
    return [...new Set(seen.flatMap((s) => s.reads).filter((r) => /^f[+-]/.test(r)).map((r) => r.slice(2)))].filter((p) => !modules.has(p) && (statSync(p, { throwIfNoEntry: false })?.isFile() ?? true)).sort();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const pack = (ends: number[]): string => ends.map((e, i) => (i ? e - ends[i - 1]! : e).toString(36)).join(",");
const unpack = (s: string): number[] => {
  let at = 0;
  return s.split(",").map((d) => (at += Number.parseInt(d, 36)));
};
/** As the recorder gives them: the last first, then those that ran. */
const packed = ([last, ...ends]: number[]): string => pack([last!, ...[...new Set(ends)].sort((a, b) => a - b)]);

/** What changed in the modules since they were recorded, each pair of texts compared once. */
class Changes {
  private texts: Texts | undefined;
  private apart: Shapes;
  private pairs = new Map<string, { old: Shape; now: Shape; change: Change } | undefined>();
  private said = new Map<number, string | undefined>();
  constructor(private world: World, private store: Store) {
    this.texts = Texts.open(dirOf(world.root));
    this.apart = new Shapes(dirOf(world.root));
  }
  close = () => (this.texts?.close(), this.apart.close());

  /** The two texts of a module and what differs; undefined when one of them cannot be read. */
  pair(path: string, was: string) {
    const key = `${was} ${path}`;
    if (this.pairs.has(key)) return this.pairs.get(key);
    const pair = (() => {
      try {
        const old = this.shape(path, was);
        const now = old && this.apart.of(this.world.text(path), path);
        return old && now ? { old, now, change: changeOf(old, now) } : undefined;
      } catch {
        return undefined;
      }
    })();
    this.pairs.set(key, pair);
    return pair;
  }

  /** A module as it was when a spec loaded it; undefined when that cannot be read. */
  private shape(path: string, was: string): Shape | undefined {
    const key = `${was} ${path}`;
    if (!this.shapes.has(key)) this.shapes.set(key, (() => {
      try {
        const text = this.world.was("f", path) === was || this.world.was("m", path) === was ? this.world.text(path) : this.texts?.get(was);
        return text === undefined ? undefined : this.apart.of(text, path);
      } catch {
        return undefined;
      }
    })());
    return this.shapes.get(key);
  }
  private shapes = new Map<string, Shape | undefined>();
  private readers = new Map<string, Map<number, string>>();

  /**
   * The records of other modules' code that can reach what came, went or has another value in this one, and by which name (NS-776). A spec with one of
   * them is concerned: it ran a function that names it, or loaded a module that does so as it loads. One without them never ran such code.
   */
  through(input: number): Map<number, string> {
    const [, path, was] = this.store.inputs[input]!;
    const key = `${was} ${path}`;
    const known = this.readers.get(key);
    if (known) return known;
    const out = new Map<number, string>();
    this.readers.set(key, out);
    const members = this.pair(path, was)?.change.members ?? [];
    if (!members.length) return out;
    const may = members.map((m) => (m.alone ? m.owner! : m.name));
    const found = new Map<string, Map<string, string> | string>();
    this.store.inputs.forEach(([how, at, state, ran], i) => {
      // A spec's own file, and a module of a program it starts, are looked at whole: what one of them names, it can reach.
      if ((how !== "m" && !(how === "f" && /\.[cm]?[jt]sx?$/.test(at) && !at.startsWith("node_modules/"))) || at === path) return;
      const one = `${state} ${at}`;
      if (!found.has(one)) found.set(one, (() => {
        // Most modules name none of them, which their text says before it is taken apart.
        if (how === "f" && (!/^[0-9a-f]{16,}$/.test(state) || this.world.state("f", at) !== state)) return new Map(); // no file, or a changed one, which the spec is due for
        const text = this.world.state("m", at) === state ? this.world.text(at) : this.texts?.get(state);
        if (text !== undefined && !may.some((n) => text.includes(n))) return new Map();
        const shape = this.shape(at, state);
        if (!shape) return members[0]!.name;
        const by = new Map<string, string>();
        for (const m of members) {
          const those = readersOf(m, shape);
          if (those === "loading") return m.name;
          for (const f of those) by.set(f, m.name);
        }
        return by;
      })());
      const by = found.get(one)!;
      if (typeof by === "string") return void out.set(i, by);
      if (!by.size) return;
      const [last, ...ends] = ran === undefined ? [] : unpack(ran);
      const mine = last === undefined ? undefined : ranIn(this.shape(at, state)!, last, ends);
      const hit = mine ? [...by].find(([f]) => mine.has(f))?.[1] : [...by.values()][0];
      if (hit) out.set(i, hit);
    });
    return out;
  }

  private flows = new Map<string, { importers: Set<number>; by: Map<number, string> }>();

  /** The records of modules that import a data file, and those whose code a change to it reaches, by the name they have it through (NS-967). */
  flow(data: string): { importers: Set<number>; by: Map<number, string> } {
    const known = this.flows.get(data);
    if (known) return known;
    const { importers, reached } = flowOf(data, [...this.modules().keys()]);
    const out = { importers: new Set<number>(), by: this.having(reached) };
    for (const one of importers) for (const i of this.modules().get(one)!) out.importers.add(i);
    this.flows.set(data, out);
    return out;
  }
  /** The records whose code a change to the values this module makes reaches, by the name they have it through (NS-969). */
  makes(input: number): Map<number, string> {
    const [, path, was] = this.store.inputs[input]!;
    const key = `${was} ${path}`;
    const known = this.made.get(key);
    if (known) return known;
    const out = new Map<number, string>();
    this.made.set(key, out);
    const change = this.pair(path, was)?.change;
    if (change?.made.length && !change.all) this.having(flowOf(change.made.map((m) => ({ m, home: path })), [...this.modules().keys()]).reached, out);
    return out;
  }
  private made = new Map<string, Map<number, string>>();
  /** Whether a module that changed may no longer load, though no function that ran is another: what it makes as it loads is made otherwise. */
  remade = (input: number): boolean => {
    const [how, path, was] = this.store.inputs[input]!;
    return how === "m" && !!this.pair(path, was)?.change.made.length;
  };
  /** The records that ran something of what was reached. */
  private having(reached: Map<Loaded, Reached>, out = new Map<number, string>()): Map<number, string> {
    for (const [one, what] of reached) for (const i of this.modules().get(one)!) {
      const hit = this.ranOf(i, what);
      if (hit) out.set(i, hit);
    }
    return out;
  }
  /** Which of these functions a record says ran, by the name it is reached through. */
  private ranOf(i: number, what: Reached): string | undefined {
    if (typeof what === "string") return what;
    const [, at, state, ran] = this.store.inputs[i]!;
    const [last, ...ends] = ran === undefined ? [] : unpack(ran);
    const mine = last === undefined ? undefined : ranIn(this.shape(at, state)!, last, ends);
    return mine ? [...what].find(([f]) => mine.has(f))?.[1] : [...what.values()][0];
  }
  private loaded: Map<Loaded, number[]> | undefined;
  /** Each text of a module that a record was made with, and the records with it. One that is not to be had says nothing of itself: it is taken to have everything. */
  private modules(): Map<Loaded, number[]> {
    if (this.loaded) return this.loaded;
    const by = new Map<string, [Loaded, number[]]>();
    this.store.inputs.forEach(([how, path, state], i) => {
      if ((how !== "m" && how !== "f") || !CODE.test(path) || path.startsWith("node_modules/") || !/^[0-9a-f]{16,}$/.test(state)) return;
      const key = `${state} ${path}`;
      const had = by.get(key);
      if (had) return void had[1].push(i);
      const text = this.world.state(how, path) === state ? this.world.text(path) : this.texts?.get(state);
      by.set(key, [{ path, text: text ?? "import(unknown)", shape: () => (text === undefined ? undefined : this.shape(path, state)) }, [i]]);
    });
    return (this.loaded = new Map(by.values()));
  }

  /** Why the change to a module concerns a spec that ran these functions of it; undefined when it does not. */
  concern(input: number): string | undefined {
    if (this.said.has(input)) return this.said.get(input);
    const [, path, was, ran] = this.store.inputs[input]!;
    const why = (() => {
      const pair = ran === undefined ? undefined : this.pair(path, was);
      if (!pair || pair.change.all) return path;
      const [last, ...ends] = unpack(ran!);
      const mine = pair.change.fns.size ? ranIn(pair.old, last!, ends) : new Set<string>();
      if (!mine) return path;
      const hit = [...pair.change.fns].find((f) => mine.has(f));
      return hit && `${path} (${hit.split("/").filter((p) => p && !p.startsWith("class ")).join(" › ")})`;
    })();
    this.said.set(input, why);
    return why;
  }
}

/**
 * Which of a record's inputs are not as they were, each asked of the disk once: the specs of a real adopter name 18,000 inputs two million times, and
 * a look at each of those was most of what a lookup cost (NS-765, NS-786).
 */
function movedIn(world: World, store: Store): (inputs: Marks) => number[] {
  const [asked, moved] = [Marks.none(store.inputs.length), Marks.none(store.inputs.length)];
  return (inputs) => {
    inputs.less(asked).each((i) => {
      const [how, path, was] = store.inputs[i]!;
      if (world.state(how, path) !== was) moved.add(i);
    });
    asked.join(inputs);
    return inputs.and(moved).places();
  };
}

/** The runs kept of a spec, the last one first. */
const runsOf = (store: Store, spec: string): Kept[] => [...(Object.hasOwn(store.specs, spec) ? [store.specs[spec]!] : []), ...(store.past && Object.hasOwn(store.past, spec) ? store.past[spec]! : [])];

/**
 * How a spec stands, and the run that says so. The last run is asked first, and a failure on these very files is the answer. Where it was made on others, a
 * pass before it that was made on these will do.
 */
function settled(world: World, store: Store, changes: Changes, moves: (inputs: Marks) => number[], spec: string): { is: Known; by?: Kept } {
  const [last, ...past] = runsOf(store, spec);
  const is = judge(world, store, changes, moves, spec, last);
  if (last && is.state === "must run" && !is.open) for (const by of past) {
    const then = judge(world, store, changes, moves, spec, by);
    if (then.state === "proved") return { is: then, by };
  }
  return { is, by: last };
}

function judge(world: World, store: Store, changes: Changes, moves: (inputs: Marks) => number[], spec: string, k: Kept | undefined): Known {
  if (!existsSync(world.at(spec))) return { spec, state: "must run", why: "there is no such file" };
  if (!k) return { spec, state: "must run", why: "no recorded run" };
  const last = { at: k.at, revision: k.revision, ended: k.ended, ms: k.ms };
  if (k.open) return { spec, state: "must run", why: k.open, open: true, last };
  const changed = moves(k.inputs).map((i) => ({ i, input: store.inputs[i]! }));
  const plain = [...new Set(changed.filter(({ input: [how] }) => how !== "m" && how !== "d").map(({ input: [how, path] }) => (how === "v" ? "bun, its environment or what hs records" : how === "g" ? `the files matching ${(JSON.parse(path) as string[])[1]}` : how === "q" ? `what git ${(JSON.parse(path) as [string, string[]])[1][0]} says` : how === "s" ? `which file an import in ${path} means` : path)))];
  const reached = (i: number, path: string) => {
    const through = changes.through(i);
    const by = [...through.keys()].find((x) => k.inputs.has(x));
    if (by !== undefined) return `${path} (${through.get(by)}, which ${store.inputs[by]![1]} names)`;
    const makes = changes.makes(i);
    const has = [...makes.keys()].find((x) => k.inputs.has(x));
    return has === undefined ? undefined : `${path} (${makes.get(has)}, in ${store.inputs[has]![1]})`;
  };
  // What a change to code concerns is dear to work out: it is asked only when nothing else has settled that the spec must run (NS-732).
  const data = (path: string) => {
    const { importers, by } = changes.flow(path);
    const i = [...by.keys()].find((x) => k.inputs.has(x));
    if (i !== undefined) return by.get(i) === path || store.inputs[i]![1] === spec ? path : `${path} (${by.get(i)}, in ${store.inputs[i]![1]})`;
    return [...importers].some((x) => k.inputs.has(x)) ? undefined : path; // loaded, and nothing it has says by what
  };
  const moved = [...plain, ...changed.filter(({ input: [how] }) => how === "m" || how === "d").flatMap(({ i, input: [how, path] }) => (plain.includes(path) ? [] : plain.length ? path : ((how === "d" ? data(path) : changes.concern(i) ?? reached(i, path)) ?? [])))];
  if (moved.length) return { spec, state: "must run", why: `changed: ${moved[0]}${moved.length > 1 ? ` and ${moved.length - 1} more` : ""}`, last };
  return { spec, state: k.ended === "passed" ? "proved" : "failed", last };
}

/** What `known` will look at for these specs (all of them, unless named), looked at together. */
export function worldOf(root: string, store: Store, specs = Object.keys(store.specs), settled = false): Promise<World> {
  counted("recorded world looked at");
  const need = Marks.none(store.inputs.length);
  for (const s of specs) for (const k of runsOf(store, s)) need.join(k.inputs);
  return new World(root, settled).all(need.places().map((i) => store.inputs[i]!));
}

/** Where a command keeps the look at all that the recorded runs read, once a question has needed it (current.ts). */
export const JUDGED = "specs as judged";

/** `known`, with everything it needs looked at together first; where nothing ran since a question looked at it all, by that look: it is most of the cost (NS-1043). */
export async function lookup(root: string, specs?: string[], also: string[] = [], settled = false): Promise<ReturnType<typeof known>> {
  const looked = settled ? await remembered<Promise<{ record: { store: Store }; world: World }>>(root, JUDGED) : undefined;
  if (looked) return known(root, specs, also, looked.record.store, looked.world);
  const store = load(root);
  return known(root, specs, also, store, await worldOf(root, store, specs, settled));
}

/**
 * A changed data file may break the making of what is made of it, and so may a change to how a module makes its values (NS-969), which every spec that loads
 * it would show and none that is due need do. So where no record has it as it is now, one spec that loads it is due: the quickest (NS-967).
 */
function stillLoads(world: World, store: Store, changes: Changes, moves: (inputs: Marks) => number[], found: (readonly [string, { is: Known; by?: Kept }])[]): void {
  const now = new Set(store.inputs.filter(([how, path, state]) => (how === "d" || how === "m") && world.was(how, path) === state).map(([, path]) => path));
  const left = new Map<string, Known[]>();
  const shown = new Set<string>(now);
  for (const [, { is, by }] of found) if (by && is.state === "proved") for (const i of moves(by.inputs)) {
    const [how, path] = store.inputs[i]!;
    if (how === "d" || changes.remade(i)) left.set(path, [...(left.get(path) ?? []), is]);
  }
  if (left.size) for (const [, { is, by }] of found) if (by && is.state === "must run") for (const i of by.inputs.places()) shown.add(store.inputs[i]![1]);
  for (const [path, specs] of left) {
    if (shown.has(path) || specs.some((s) => s.state === "must run")) continue;
    const one = specs.reduce((a, b) => ((b.last?.ms ?? 0) < (a.last?.ms ?? 0) ? b : a));
    one.state = "must run";
    one.why = `changed: ${path}, which something must still load`;
  }
}

/** What is known of each spec now, without running any; and how each named test ended, for a pin. */
export function known(root: string, specs?: string[], also: string[] = [], store = load(root), world = new World(root)): { specs: Known[]; tests: (spec: string) => Record<string, TestEnd> } {
  const names = [...new Set([...(specs ?? Object.keys(store.specs)), ...also])].sort();
  const dir = store.stamp ? dirOf(root) : undefined;
  const key = dir && questionKey(askedOf(store, world, names));
  const kept = key ? answered<[is: Known, run: number][]>(dir, key) : undefined;
  const found = kept ? names.map((s, i) => [s, { is: kept[i]![0], by: runsOf(store, s)[kept[i]![1]] }] as const) : judgedAll(world, store, names);
  world.keep();
  if (key && !kept) keepAnswer(dir, key, found.map(([s, { is, by }]) => [is, by ? runsOf(store, s).indexOf(by) : -1]));
  const by = new Map(found);
  return { specs: found.map(([, f]) => f.is), tests: (s) => (by.has(s) ? by.get(s)!.by : runsOf(store, s)[0])?.tests ?? {} };
}

/** All that an answer about these specs hangs on: the records, and each thing they name as it is now. */
function* askedOf(store: Store, world: World, names: string[]): Generator<string> {
  yield store.stamp!;
  yield world.root;
  const need = Marks.none(store.inputs.length);
  for (const s of names) {
    yield s;
    const runs = runsOf(store, s);
    if (!runs.length) yield String(existsSync(world.at(s)));
    for (const k of runs) need.join(k.inputs);
  }
  for (const i of need.places()) yield world.state(store.inputs[i]![0], store.inputs[i]![1]);
}

function judgedAll(world: World, store: Store, names: string[]) {
  const changes = new Changes(world, store);
  const moves = movedIn(world, store);
  const found = names.map((s) => [s, settled(world, store, changes, moves, s)] as const);
  stillLoads(world, store, changes, moves, found);
  changes.close();
  return found;
}

/**
 * What the recorded specs read: each thing read (how, path) with the specs that read it, by their place in `specs`; and whether a spec's record says
 * everything. A list of names is a GLOB pattern over paths. Kept folded, as the store has it: Kyrie's 18,000 things read by 1,124 specs are 2.1 million pairs (NS-709).
 */
export function recordedReads(root: string): { /** The records themselves, for `known` to judge without reading them again (NS-774). */ store: Store; of(spec: string): "whole" | "partial" | "none"; read(): { specs: string[]; things: [how: string, path: string, by: number[]][] } } {
  const store = load(root);
  const { specs, inputs } = store;
  const listed = ([how, path]: Input): string => {
    const [cwd, pattern] = how === "g" ? (JSON.parse(path) as string[]) : [path, "*"];
    return `${cwd === "." ? "" : `${cwd}/`}${pattern!.replace(/\*\*\/|\{[^}]*\}|\[[^\]]*\]/g, "*")}`;
  };
  const row = inputs.map((i) => (/^[vqs]$/.test(i[0]) ? undefined : /^[dfmpt]$/.test(i[0]) ? ["file", i[1]] : ["list", listed(i)]));
  return {
    store,
    of: (s) => (!Object.hasOwn(specs, s) ? "none" : specs[s]!.open ? "partial" : "whole"),
    read: () => {
      const by: number[][] = inputs.map(() => []);
      const names = Object.keys(specs);
      names.forEach((s, at) => { specs[s]!.inputs.each((i) => void by[i]!.push(at)); });
      return { specs: names, things: row.flatMap((r, i): [string, string, number[]][] => (r && by[i]!.length ? [[r[0]!, r[1]!, by[i]!]] : [])) };
    },
  };
}

/** The runs so far: how many specs they would have skipped, and which of those failed. */
export function predictions(root: string): { runs: number; tested: number; skipped: number; wrong: { at: string; spec: string }[] } {
  const out = { runs: 0, tested: 0, skipped: 0, wrong: [] as { at: string; spec: string }[] };
  const dir = dirOf(root);
  if (!dir || !existsSync(join(dir, LOG))) return out;
  for (const l of readFileSync(join(dir, LOG), "utf8").split("\n")) {
    try {
      const r = JSON.parse(l) as { at: string; skipped: number; wrong: string[]; idle?: boolean };
      out.runs++;
      if (r.skipped && !r.idle) out.tested++;
      out.skipped += r.skipped;
      out.wrong.push(...r.wrong.map((spec) => ({ at: r.at, spec })));
    } catch {}
  }
  return out;
}

/** Why nothing is skipped here yet, if it is not: a clone earns it with runs that skipped nothing and were right (NS-668). */
export function notEarned(root: string, now = Date.now()): string | undefined {
  if (process.env.CI) return "CI runs every spec: hs proofs run";
  const { tested, wrong } = predictions(root);
  const lately = wrong.filter((w) => now - Date.parse(w.at) < WINDOW_MS);
  if (lately.length) return `a lookup was wrong about ${lately.at(-1)!.spec} on ${dayOf(lately.at(-1)!.at)}; nothing is skipped for 30 days after that`;
  return tested < EARNED ? `${tested} of the ${EARNED} full runs that would have skipped something are recorded here` : undefined;
}

export interface Ran { specs: Known[]; failed: string[]; skipped: number; skippedMs: number; wrong: string[]; ms: number; output: string; /** What each group of specs that failed said, apart: its counts are its own. */ said: string[] }

export interface RunOptions {
  slot?: string;
  /** The specs share a few processes, as a repository's own quick suite may (NS-678): faster, and each adds what it saw to the record it has. */
  shared?: boolean;
  workers?: number;
  /** This run answers for another, which writes the line of both. */
  within?: boolean;
  /** Ends it: nothing is recorded, and the run is refused. */
  signal?: AbortSignal;
  /** A later round of one check (rounds.ts): counted with the first, but for a lookup that was wrong. */
  round?: boolean;
}

/** A process is worth starting for four specs, or for this much work: the last few of a long check are its dearest, and would else wait for one another (NS-1170). */
const WORTH = 5000;

/** The specs shared out among so many processes at most, the dearest first and each to the one with the least to do. */
export function dealt(costs: Readonly<Record<string, { ms: number }>>, specs: string[], workers?: number): string[][] {
  const cost = (s: string) => (Object.hasOwn(costs, s) ? costs[s]!.ms : 0) + 200;
  const worth = Math.max(specs.length / 4, Math.min(specs.length, specs.reduce((n, s) => n + cost(s), 0) / WORTH));
  const n = Math.max(1, Math.min(workers ?? Math.min(6, availableParallelism() >> 1), Math.ceil(worth)));
  const shards = Array.from({ length: n }, () => ({ ms: 0, specs: [] as string[] }));
  for (const s of [...specs].sort((a, b) => cost(b) - cost(a))) {
    const least = shards.reduce((a, b) => (b.ms < a.ms ? b : a));
    least.ms += cost(s);
    least.specs.push(s);
  }
  return shards.map((s) => s.specs).filter((s) => s.length);
}

/** What a run came to, for `predictions`. */
const logged = (dir: string, line: { at: string; revision: string; ran: number; failed: number; skipped: number; wrong: string[]; ms: number; idle?: boolean }) => appendFileSync(join(dir, LOG), `${JSON.stringify(line)}\n`);

/**
 * Specs a lookup would leave out, run to see whether it is right (NS-966). Their records hold, so nothing is recorded again, which would take three times as
 * long. One that does not pass is run once more, alone: what a neighbour left in the process may be all that failed it. `idle`: nothing at all had changed,
 * so that they pass earns no trust; that one fails still takes it away.
 */
export async function tryLeftOut(root: string, specs: string[], revision: string, { slot, shared, workers, idle }: RunOptions & { idle?: boolean } = {}): Promise<Pick<Ran, "failed" | "wrong" | "ms" | "output">> {
  const tmp = mkdtempSync(join(tmpdir(), "haystack-again-"));
  const began = Date.now();
  try {
    const passed = (await Promise.all(dealt(load(root).specs, specs, workers).map(async (some, i) => {
      const report = join(tmp, `${i}.xml`);
      const p = Bun.spawn(["bun", "test", shared ? "--no-isolate" : "--isolate", `--timeout=${TIMEOUT_MS}`, "--reporter=junit", `--reporter-outfile=${report}`, ...some.map((x) => `./${x}`)], { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "ignore", env: { ...process.env, ...taskOf(root), ...(slot ? { HAYSTACK_SLOT: slot } : {}) } });
      await p.exited;
      const results = existsSync(report) ? specResults(readFileSync(report, "utf8")) : new Map() as ReturnType<typeof specResults>;
      return some.filter((s) => { const ends = Object.values(results.get(s)?.tests ?? {}); return ends.length && !ends.includes("failed"); });
    }))).flat();
    const doubted = specs.filter((s) => !passed.includes(s));
    const alone = doubted.length ? await run(root, doubted, revision, { slot, workers, within: true }) : undefined;
    const failed = alone?.failed ?? [];
    const ms = Date.now() - began;
    logged(dirOf(root)!, { at: new Date().toISOString(), revision, ran: specs.length, failed: failed.length, skipped: specs.length, wrong: failed, ms, ...(idle ? { idle } : {}) });
    return { failed, wrong: failed, ms, output: alone?.output ?? "" };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Runs every spec named and keeps what each read; says what a lookup would have skipped. Isolated, the run is the spec's record. In a shared process one
 * spec's cache can answer for another's work, so there a spec keeps the inputs it had, each as it is now, and gains those it was seen to use.
 */
export async function run(root: string, specs: string[], revision: string, { slot, shared, workers, within, signal, round }: RunOptions = {}): Promise<Ran> {
  const dir = dirOf(root);
  if (!dir) throw new Error("not a git repository (or --pure), so hs keeps no proofs here");
  const before = known(root, specs).specs;
  // Where the repository is hs's own, a spec that starts hs would ask git who it is, and so be due after every commit.
  const its = existsSync(join(root, "apps/haystack/src/version.ts")) ? JSON.stringify([realpathSync(root), revisionOf(root)]) : undefined;
  const { specs: costs, inputs } = load(root);
  const tmp = mkdtempSync(join(tmpdir(), "haystack-proofs-"));
  const prior = asItWas(root, inputs);
  const began = Date.now();
  try {
    const preload = join(tmp, "spec-reads.ts");
    writeFileSync(preload, recorder as string);
    writeFileSync(join(tmp, "bunfig.toml"), config(root, preload));
    writeFileSync(join(tmp, "kid.toml"), config(root, preload, false));
    writeFileSync(join(tmp, "bare.toml"), `preload = ${toml([preload])}\n`);
    // bun's own --parallel starts the repository's preloads before the recorder, so hs splits the specs itself.
    const ends = await Promise.all(dealt(costs, specs, workers).map(async (some, i) => {
      const report = join(tmp, `${i}.xml`);
      const argv = ["bun", "test", `--config=${join(tmp, "bunfig.toml")}`, shared ? "--no-isolate" : "--isolate", `--timeout=${TIMEOUT_MS}`, "--reporter=junit", `--reporter-outfile=${report}`, ...some.map((x) => `./${x}`)];
      const p = Bun.spawn(argv, { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "pipe", env: { ...process.env, ...taskOf(root), HAYSTACK_READS: tmp, HAYSTACK_READS_OF: undefined, HAYSTACK_READS_ROOT: undefined, HAYSTACK_READS_REVISION: its, ...(shared ? { HAYSTACK_READS_SHARED: "1" } : {}), ...(slot ? { HAYSTACK_SLOT: slot } : {}) } });
      const end = () => p.kill("SIGKILL");
      signal?.addEventListener("abort", end);
      if (signal?.aborted) end();
      const text = await new Response(p.stderr).text();
      const code = await p.exited;
      signal?.removeEventListener("abort", end);
      return { specs: some, code, text, results: existsSync(report) ? specResults(readFileSync(report, "utf8")) : new Map() as ReturnType<typeof specResults> };
    }));
    if (signal?.aborted) throw new Error("the run was stopped");

    const seen = new Map<string, Seen>();
    const imports = new Map<string, string[]>();
    for (const f of readdirSync(tmp).filter((f) => f.endsWith(".ndjson")))
      for (const r of told(tmp, readFileSync(join(tmp, f), "utf8"), imports)) seen.set(relative(realpathSync(root), realpathSync(r.spec)), r); // a later line of a spec is the whole of it
    const world = new World(root);
    const store = load(root);
    const changes = new Changes(world, store);
    const lost: string[] = [];
    /** A folder listed with all below it, of which no record tells: its own time says only that its own names moved, so those are compared. */
    const asBefore = (how: string, path: string, now: string) => {
      const was = prior.was(how === "m" || how === "d" ? "f" : how, path);
      return was === undefined && how === "L" ? prior.was("l", path) === world.state("l", path) : was === now;
    };
    const at = new Date().toISOString();
    const fresh = new Map<string, { kept: Omit<Kept, "inputs">; inputs: Input[] }>();
    for (const e of ends) {
      const failedTest = [...e.results.values()].some((r) => Object.values(r.tests).includes("failed"));
      for (const spec of e.specs) {
        const r = e.results.get(spec);
        const s = seen.get(spec);
        const tests = r?.tests ?? {};
        const ends = Object.values(tests);
        const ended = r && s && ends.length && !ends.includes("failed") ? "passed" : "failed";
        const whole = s && withLoading(world, store, s);
        const looked = whole ? inputsOf(root, spec, whole) : [];
        const saw = looked.map(([how, path, , ran]): Input => (ran ? [how, path, world.state(how, path), packed(ran)] : [how, path, world.state(how, path)]));
        // What was written, made or removed while the specs ran may not be what they read, unless it holds what it held before them:
        // a spec that writes a build's output again, as it was, changes nothing for its neighbours.
        const moving = looked.find(([how, path, there], i) => how !== "v" && how !== "g" && how !== "q" && how !== "t" && ((there !== undefined && there !== (saw[i]![2] !== "absent")) || (!asBefore(how, path, saw[i]![2]) && changedSince(world.at(path), how, began))));
        const open = !s || !r || !ends.length ? "it ran no test, or left no record" : whole!.open[0] ?? (moving ? `${moving[1]} changed while it ran` : e.code && !failedTest ? `its run exited ${e.code} though no test failed` : undefined);
        const was = shared && Object.hasOwn(store.specs, spec) ? store.specs[spec] : undefined;
        if (shared && (!was || !s || !r)) {
          // Nothing to add to, or nothing seen: what is known of it stays as it was, but for a failure.
          if (was && ended === "failed") fresh.set(spec, { kept: { ...was, at, revision, ended, tests }, inputs: inputsIn(store, was) });
          else if (ended === "failed") lost.push(spec);
          continue;
        }
        const why = open ?? was?.open;
        fresh.set(spec, {
          kept: { at, revision, tree: root, ms: was?.ms ?? r?.ms ?? 0, ended, tests, ...(why ? { open: why } : {}), ...(was ? { shared: (was.shared ?? 0) + 1 } : {}) },
          inputs: was ? merged(world, changes, inputsIn(store, was), saw) : saw,
        });
      }
    }
    world.keep();
    changes.close();
    const failed = [...[...fresh].filter(([, f]) => f.kept.ended === "failed").map(([s]) => s), ...lost].sort();
    const would = before.filter((b) => b.state === "proved");
    const wrong = would.map((b) => b.spec).filter((s) => failed.includes(s));
    await keep(root, dir, world, fresh, new Set(wrong));
    ranSomething();
    const ms = Date.now() - began;
    const said = ends.filter((e) => e.code).map((e) => e.text);
    if (!within && (!round || wrong.length)) logged(dir, { at, revision, ran: specs.length, failed: failed.length, skipped: would.length, wrong, ms });
    return { specs: before, failed, skipped: would.length, skippedMs: would.reduce((n, b) => n + (b.last?.ms ?? 0), 0), wrong, ms, output: said.join("\n"), said };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * In a shared process a spec is loaded in the same stretch as the last test of the one before it. What that one's own record already says it does is its
 * own; the rest may be this one's loading, and is put down to it. (Put down whole, each run would add a neighbour's work to every record.)
 */
function withLoading(world: World, store: Store, s: Seen): Seen {
  if (!s.before) return s;
  const { spec, reads, open, ran } = s.before;
  const real = realpathSync(world.root); // once: a spec has some 1,700 modules
  const short = (p: string) => (p.startsWith(real + sep) ? p.slice(real.length + 1) : relative(real, p));
  const had = store.specs[short(realpathSync(spec))];
  const its = had ? inputsIn(store, had) : [];
  const ends = new Map(its.filter((i) => i[0] === "m" && world.state("m", i[1]) === i[2]).map((i) => [i[1], new Set(unpack(i[3]!).slice(1))]));
  const read = new Set(its.map((i) => `${i[0]}${i[1]}`));
  const out: Seen = { ...s, reads: [...s.reads, ...reads.filter((r) => r[0] === "g" || r[0] === "q" || !read.has(`${r[0]}${short(r.slice(2))}`))], open: [...s.open, ...(store.specs[short(realpathSync(spec))]?.open ? [] : open)], ran: { ...s.ran } };
  for (const [path, [last, ...more]] of Object.entries(ran ?? {})) {
    const theirs = ends.get(short(path));
    const left = more.filter((e) => !theirs?.has(e));
    if (left.length) out.ran![path] = [last!, ...(out.ran![path]?.slice(1) ?? []), ...left];
  }
  return out;
}

/**
 * A spec's inputs after a run in a shared process: those it had, as they are now, and those it was seen to use. A module that changed keeps the functions
 * the spec ran of it by name, with those it ran now; when they cannot be told the module is looked at whole from here on.
 */
function merged(world: World, changes: Changes, had: Input[], saw: Input[]): Input[] {
  const out = new Map(saw.map((i) => [`${i[0]}${i[1]}`, i]));
  for (const [how, path, was, ran] of had) {
    const key = `${how}${path}`;
    const state = world.state(how, path);
    if (how !== "m") {
      // What was looked at whole stays so, though its functions were watched this time.
      if (how === "f") out.delete(`m${path}`);
      out.set(key, [how, path, state]);
      continue;
    }
    if (state === "absent" || out.has(`f${path}`)) {
      if (state === "absent") out.set(`f${path}`, ["f", path, state]);
      continue;
    }
    const now = out.get(key)?.[3];
    if (state === was) {
      const [last, ...ends] = unpack(ran!);
      const [again, ...more] = now === undefined ? [last!] : unpack(now);
      out.set(key, last === again ? [how, path, state, packed([last!, ...ends, ...more])] : ["f", path, state]);
      continue;
    }
    const pair = changes.pair(path, was);
    const [last, ...ends] = unpack(ran!);
    const before = pair && ranIn(pair.old, last!, ends);
    const [again, ...more] = now === undefined ? [0] : unpack(now);
    const here = pair && (now === undefined ? new Set<string>() : ranIn(pair.now, again!, more));
    out.delete(key);
    if (!before || !here) out.set(`f${path}`, ["f", path, state]);
    else {
      const ran = pair.now.fns.filter((f) => before.has(f.key) || here.has(f.key)).map((f) => f.end);
      out.set(key, [how, path, state, packed([Math.max(0, ...pair.now.fns.map((f) => f.end)), ...ran])]);
    }
  }
  return [...out.values()];
}

/** A file, or a directory whose names were listed, written since. */
const changedSince = (path: string, how: string, ms: number): boolean => {
  try {
    const st = statSync(path);
    return st.mtimeMs >= ms && (st.isFile() || how !== "f");
  } catch {
    return false; // nothing there, or a path below a plain file
  }
};

/** The repository's files and directories before a run, with whatever else the records name: what a run rewrites as it was has not changed. */
function asItWas(root: string, inputs: Input[]): World {
  const world = new World(root);
  const list = (...more: string[]) => Bun.spawnSync(["git", "ls-files", "-z", "-o", "--exclude-standard", ...more], { cwd: root }).stdout.toString().split("\0");
  // Git names an ignored directory once, with a slash at its end, so node_modules is one line here and is passed over.
  const files = [...list("-c"), ...list("-i", "--directory")].filter((f) => f && !f.endsWith("/"));
  for (const f of files) world.state("f", f);
  const dirs = new Set<string>();
  for (const f of files) for (let d = dirname(f); !dirs.has(d); d = dirname(d)) dirs.add(d);
  for (const d of dirs) world.state("l", d), world.state("s", d);
  for (const [how, path] of inputs) if (how !== "v" && how !== "g" && how !== "q") world.state(how === "m" || how === "d" ? "f" : how, path);
  world.keep();
  return world;
}

/** Of a spec's earlier runs, the passes worth keeping: of each worktree the newest on its commit as it stands, which an undone edit comes back to, and the newest on edited files. */
function passesOf(runs: Kept[]): Kept[] {
  const kind = (k: Kept) => `${k.tree} ${k.revision.endsWith("+dirty")}`;
  const passes = runs.filter((k) => k.ended === "passed" && !k.open);
  return passes.filter((k, i) => passes.findIndex((o) => kind(o) === kind(k)) === i).slice(0, PAST);
}

/** Puts the fresh records in the store, which lanes share, and drops the inputs no spec needs any more. */
async function keep(root: string, dir: string, world: World, fresh: Map<string, { kept: Omit<Kept, "inputs">; inputs: Input[] }>, wrong: ReadonlySet<string>): Promise<void> {
  mkdirSync(dir, { recursive: true });
  await withLock(dir, "proofs", async () => {
    const old = load(root);
    const inputs: Input[] = [];
    const index = new Map<string, number>();
    const at = (i: Input) => {
      const key = i.join("\0");
      let n = index.get(key);
      if (n === undefined) index.set(key, (n = inputs.push(i) - 1));
      return n;
    };
    type Placed = Omit<Kept, "inputs"> & { inputs: number[] };
    const young = (k: Kept) => Date.parse(k.at) > Date.now() - KEEP_MS;
    const placed = (k: Kept): Placed => ({ ...k, inputs: inputsIn(old, k).map(at) });
    const specs: Record<string, Placed> = {};
    const past: Record<string, Placed[]> = {};
    for (const s of new Set([...Object.keys(old.specs), ...fresh.keys()])) {
      const [last, ...before] = runsOf(old, s);
      const f = fresh.get(s);
      if (f) specs[s] = { ...f.kept, inputs: f.inputs.map(at) };
      else if (young(last!)) specs[s] = placed(last!);
      else continue;
      // A spec that failed though a pass said that it would not has none that can be believed.
      const kept = wrong.has(s) ? [] : passesOf((f && last ? [last, ...before] : before).filter(young));
      if (kept.length) past[s] = kept.map(placed);
    }
    const texts = new Texts(dir, false);
    texts.keep(new Map(inputs.filter((i) => i[0] === "m" && i[2] !== "absent").map((i) => [i[2], i[1]])), (hash, path) => {
      // Another lane's text is not this one's: without it, a change to the module is a change to all of it.
      try {
        return world.state("m", path) === hash ? world.text(path) : undefined;
      } catch {
        return undefined;
      }
    });
    texts.close();
    const marked = (k: Placed) => ({ ...k, inputs: Marks.of(k.inputs, inputs.length).toString() });
    const each = <T, U>(of: Record<string, T>, f: (t: T) => U) => Object.fromEntries(Object.entries(of).map(([s, t]) => [s, f(t)]));
    await writeAtomic(join(dir, FILE), Bun.zstdCompressSync(JSON.stringify({ version: VERSION, inputs, specs: each(specs, marked), past: each(past, (ks) => ks.map(marked)) })));
    rmSync(join(dir, BEFORE), { force: true });
  });
}
