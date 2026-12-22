// NS-661: a spec already proved at the same inputs is looked up, not guessed at.
//
// `run` runs spec files isolated, with the recorder (spec-reads.ts) loaded first, and keeps for each what it loaded and
// read, with the content each had, and how its tests ended. `known` then says of a spec, without running it: proved
// (it passed and everything it read is as it was), failed (the same, but it failed), or must run, and why. Nothing is
// skipped on this yet: every run says which specs it would have skipped, and which of those failed.

import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { commonDirOf } from "./gitmemo.ts";
import { withLock, writeAtomic } from "./lock.ts";
import { fileHashes } from "./measure.ts";
import { specResults, type TestEnd } from "./pins.ts";
// @ts-expect-error the recorder's text, not its exports: a compiled hs carries it and writes it beside the run
import recorder from "./spec-reads.ts" with { type: "text" };
import { isPure } from "./state.ts";

const [FILE, LOG, VERSION] = ["proofs.json.gz", "proofs.ndjson", 2];
const TIMEOUT_MS = 30_000;
const [KEEP_MS, WINDOW_MS, EARNED] = [90 * 86_400_000, 30 * 86_400_000, 10];

/** How it was looked at (f, l, L, g as in spec-reads.ts; v: the runtime), the path from the root, and what was there. */
type Input = [how: string, path: string, state: string];
interface Kept {
  at: string;
  revision: string;
  ms: number;
  ended: "passed" | "failed";
  tests: Record<string, TestEnd>;
  /** Indexes into the store's inputs. */
  inputs: number[];
  /** Why its inputs do not say everything: it always runs. */
  open?: string;
}
interface Store { version: number; inputs: Input[]; specs: Record<string, Kept> }

export interface Known {
  spec: string;
  state: "proved" | "failed" | "must run";
  why?: string;
  /** The last recorded run, whatever has changed since. */
  last?: { at: string; revision: string; ended: "passed" | "failed"; ms: number };
}

const dirOf = (root: string): string | undefined => (isPure() || !commonDirOf(root) ? undefined : join(commonDirOf(root)!, "haystack"));

function load(root: string): Store {
  try {
    const s = JSON.parse(gunzipSync(readFileSync(join(dirOf(root)!, FILE))).toString("utf8")) as Store;
    if (s.version === VERSION) return s;
  } catch {}
  return { version: VERSION, inputs: [], specs: {} };
}

const sha = (b: string | Uint8Array) => new Bun.CryptoHasher("sha1").update(b).digest("hex").slice(0, 20);

/** The world as a spec's inputs see it, each looked at once. */
class World {
  private seen = new Map<string, string>();
  private hashes: ReturnType<typeof fileHashes>;
  constructor(readonly root: string) {
    this.hashes = fileHashes(root);
  }
  /** Keeps the hashes it took, so the next look reads only what changed. */
  keep = () => this.hashes.keep();
  state(how: string, path: string): string {
    const key = `${how}${path}`;
    let s = this.seen.get(key);
    if (s === undefined) this.seen.set(key, (s = this.look(how, path)));
    return s;
  }
  private look(how: string, path: string): string {
    if (how === "v") return runtime();
    try {
      if (how === "g") {
        const [cwd, pattern, options] = JSON.parse(path) as [string, string, object];
        return sha([...new Bun.Glob(pattern).scanSync({ ...options, cwd: this.at(cwd) })].sort().join("\n"));
      }
      const at = this.at(path);
      const st = statSync(at, { bigint: true });
      if (!st.isDirectory()) return st.isFile() ? this.hashes.of(path, st) : "special";
      return how === "f" ? "dir" : sha((readdirSync(at, { recursive: how === "L" }) as string[]).sort().join("\n"));
    } catch (e) {
      return ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "") ? "absent" : "unreadable";
    }
  }
  at = (path: string) => (isAbsolute(path) ? path : join(this.root, path));
}

let ran: string | undefined;
/** What runs the specs, and the few settings of the environment that change what most programs do. */
function runtime(): string {
  if (ran) return ran;
  const bun = Bun.which("bun");
  const st = bun ? statSync(realpathSync(bun)) : undefined;
  const env = ["TZ", "LANG", "LC_ALL", "NODE_ENV", "CI"].map((k) => `${k}=${process.env[k] ?? ""}`).join(" ");
  return (ran = `${process.platform}-${process.arch} bun ${st?.size}:${st?.mtimeMs} ${env}`);
}

/** Read by bun itself before any spec, so the recorder cannot see them. */
const SETTINGS = ["bunfig.toml", "bun.lock", "bun.lockb", ".env", ".env.local", ".env.test", ".env.test.local", ".env.development", ".env.production"];

/** A recorded spec's inputs: what it loaded and read, and what decided how bun ran it. Undefined paths are outside the question (temporary files, devices). */
function inputsOf(root: string, spec: string, modules: string[], reads: string[]): [how: string, path: string, there?: boolean][] {
  const real = realpathSync(root);
  const temps = [...new Set([tmpdir(), realpathSync(tmpdir())])];
  const short = (p: string): string | undefined => {
    for (const r of [root, real]) if (p === r || p.startsWith(r + sep)) return relative(r, p) || ".";
    return temps.some((t) => p.startsWith(t + sep) || p === t) || p.startsWith("/dev/") ? undefined : p;
  };
  const out = new Map<string, [string, string, boolean?]>();
  const add = (how: string, path: string | undefined, there?: boolean) => void (path !== undefined && out.set(`${how}${path}`, [how, path, there]));
  add("v", "runtime");
  for (const s of SETTINGS) add("f", s);
  add("f", join(dirname(spec), "__snapshots__", `${spec.split("/").at(-1)}.snap`));
  const dirs = new Set<string>(["."]);
  for (const m of [spec, ...modules]) {
    if (/^(bun|node):/.test(m)) continue;
    const p = isAbsolute(m) ? short(m) : m;
    add("f", p);
    // An installed package is what the lockfile says it is; the repository's own code is found through these two files.
    if (p && !isAbsolute(p) && !p.includes("node_modules/")) for (let d = dirname(p); !dirs.has(d); d = dirname(d)) dirs.add(d);
  }
  for (const d of dirs) for (const f of ["package.json", "tsconfig.json"]) add("f", join(d, f));
  for (const r of reads) {
    const how = r[0]!;
    if (how !== "g") add(how, short(r.slice(2)), r[1] === "+");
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

/** The repository's bunfig with the recorder first: --preload would put it after the repository's own. */
function config(root: string, preload: string): string {
  const path = join(root, "bunfig.toml");
  const c = (existsSync(path) ? Bun.TOML.parse(readFileSync(path, "utf8")) : {}) as Record<string, any>;
  const list = (v: unknown) => (v === undefined ? [] : [v].flat() as string[]).map((p) => (/^\.\.?\//.test(p) ? join(root, p) : p));
  // [test] preload stands in for the top level's under bun test.
  c.test = { ...c.test, preload: [preload, ...list(c.test?.preload ?? c.preload)] };
  delete c.preload;
  return Object.entries(c).map(([k, v]) => `${JSON.stringify(k)} = ${toml(v)}\n`).join("");
}

function judge(world: World, store: Store, spec: string): Known {
  const k = Object.hasOwn(store.specs, spec) ? store.specs[spec]! : undefined;
  if (!existsSync(world.at(spec))) return { spec, state: "must run", why: "there is no such file" };
  if (!k) return { spec, state: "must run", why: "no recorded run" };
  const last = { at: k.at, revision: k.revision, ended: k.ended, ms: k.ms };
  if (k.open) return { spec, state: "must run", why: k.open, last };
  const moved: string[] = [];
  for (const i of k.inputs) {
    const [how, path, was] = store.inputs[i]!;
    if (world.state(how, path) !== was) moved.push(how === "v" ? "bun or its environment" : how === "g" ? `the files matching ${(JSON.parse(path) as string[])[1]}` : path);
  }
  if (moved.length) return { spec, state: "must run", why: `changed: ${moved[0]}${moved.length > 1 ? ` and ${moved.length - 1} more` : ""}`, last };
  return { spec, state: k.ended === "passed" ? "proved" : "failed", last };
}

/** What is known of each spec now, without running any; and how each named test ended, for a pin. */
export function known(root: string, specs?: string[], also: string[] = []): { specs: Known[]; tests: (spec: string) => Record<string, TestEnd> } {
  const store = load(root);
  const world = new World(root);
  const names = [...new Set([...(specs ?? Object.keys(store.specs)), ...also])].sort();
  const judged = names.map((s) => judge(world, store, s));
  world.keep();
  return { specs: judged, tests: (s) => (Object.hasOwn(store.specs, s) ? store.specs[s]!.tests : {}) };
}

/** What each recorded spec read, as rows (spec, how, path), and whether its record says everything. A list of names is a GLOB pattern over paths. */
export function recordedReads(root: string): { of(spec: string): "whole" | "partial" | "none"; rows(): string[][] } {
  const { specs, inputs } = load(root);
  const listed = ([how, path]: Input): string => {
    const [cwd, pattern] = how === "g" ? (JSON.parse(path) as string[]) : [path, "*"];
    return `${cwd === "." ? "" : `${cwd}/`}${pattern!.replace(/\*\*\/|\{[^}]*\}|\[[^\]]*\]/g, "*")}`;
  };
  const row = inputs.map((i) => (i[0] === "v" ? undefined : i[0] === "f" ? ["file", i[1]] : ["list", listed(i)]));
  return {
    of: (s) => (!Object.hasOwn(specs, s) ? "none" : specs[s]!.open ? "partial" : "whole"),
    rows: () => Object.entries(specs).flatMap(([s, k]) => k.inputs.flatMap((i) => (row[i] ? [[s, ...row[i]!]] : []))),
  };
}

/** The runs so far: how many specs they would have skipped, and which of those failed. */
export function predictions(root: string): { runs: number; tested: number; skipped: number; wrong: { at: string; spec: string }[] } {
  const out = { runs: 0, tested: 0, skipped: 0, wrong: [] as { at: string; spec: string }[] };
  const dir = dirOf(root);
  if (!dir || !existsSync(join(dir, LOG))) return out;
  for (const l of readFileSync(join(dir, LOG), "utf8").split("\n")) {
    try {
      const r = JSON.parse(l) as { at: string; skipped: number; wrong: string[] };
      out.runs++;
      if (r.skipped) out.tested++;
      out.skipped += r.skipped;
      out.wrong.push(...r.wrong.map((spec) => ({ at: r.at, spec })));
    } catch {}
  }
  return out;
}

/** Why `due` may not skip here yet, if it may not: a clone earns it with runs that skipped nothing and were right (NS-668). */
export function notEarned(root: string, now = Date.now()): string | undefined {
  if (process.env.CI) return "CI runs every spec: hs proofs run";
  const { tested, wrong } = predictions(root);
  const lately = wrong.filter((w) => now - Date.parse(w.at) < WINDOW_MS);
  if (lately.length) return `a lookup was wrong about ${lately.at(-1)!.spec} on ${lately.at(-1)!.at.slice(0, 10)}; nothing is skipped for 30 days after that`;
  return tested < EARNED ? `${tested} of the ${EARNED} full runs that would have skipped something are recorded here; hs proofs run adds one` : undefined;
}

export interface Ran { specs: Known[]; failed: string[]; skipped: number; skippedMs: number; wrong: string[]; ms: number; output: string }

/** Runs every spec named, isolated and recorded; keeps what each read; says what a lookup would have skipped. */
export async function run(root: string, specs: string[], revision: string, slot?: string): Promise<Ran> {
  const dir = dirOf(root);
  if (!dir) throw new Error("not a git repository (or --pure), so hs keeps no proofs here");
  const before = known(root, specs).specs;
  const costs = load(root).specs;
  const tmp = mkdtempSync(join(tmpdir(), "haystack-proofs-"));
  const began = Date.now();
  try {
    const preload = join(tmp, "spec-reads.ts");
    writeFileSync(preload, recorder as string);
    writeFileSync(join(tmp, "bunfig.toml"), config(root, preload));
    // bun's own --parallel starts the repository's preloads before the recorder, so hs splits the specs itself.
    const n = Math.max(1, Math.min(6, availableParallelism() >> 1, Math.ceil(specs.length / 4)));
    const shards = Array.from({ length: n }, () => ({ ms: 0, specs: [] as string[] }));
    const cost = (s: string) => (Object.hasOwn(costs, s) ? costs[s]!.ms : 0) + 200;
    for (const s of [...specs].sort((a, b) => cost(b) - cost(a))) {
      const least = shards.reduce((a, b) => (b.ms < a.ms ? b : a));
      least.ms += cost(s);
      least.specs.push(s);
    }
    const ends = await Promise.all(shards.filter((s) => s.specs.length).map(async (s, i) => {
      const report = join(tmp, `${i}.xml`);
      const argv = ["bun", "test", `--config=${join(tmp, "bunfig.toml")}`, "--isolate", `--timeout=${TIMEOUT_MS}`, "--reporter=junit", `--reporter-outfile=${report}`, ...s.specs.map((x) => `./${x}`)];
      const p = Bun.spawn(argv, { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "pipe", env: { ...process.env, HAYSTACK_READS: tmp, ...(slot ? { HAYSTACK_SLOT: slot } : {}) } });
      const text = await new Response(p.stderr).text();
      const code = await p.exited;
      return { specs: s.specs, code, text, results: existsSync(report) ? specResults(readFileSync(report, "utf8")) : new Map() as ReturnType<typeof specResults> };
    }));

    const seen = new Map<string, { modules: string[]; reads: string[]; open: string[] }>();
    for (const f of readdirSync(tmp).filter((f) => f.endsWith(".ndjson")))
      for (const l of readFileSync(join(tmp, f), "utf8").split("\n")) {
        if (!l) continue;
        const r = JSON.parse(l) as { spec: string; modules: string[]; reads: string[]; open: string[] };
        seen.set(relative(realpathSync(root), realpathSync(r.spec)), r); // a later line of a spec is the whole of it
      }
    const world = new World(root);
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
        const looked = s ? inputsOf(root, spec, s.modules, s.reads) : [];
        const inputs = looked.map(([how, path]): Input => [how, path, world.state(how, path)]);
        // What was written, made or removed while the specs ran may not be what they read.
        const moving = looked.find(([how, path, there], i) => how !== "v" && how !== "g" && ((there !== undefined && there !== (inputs[i]![2] !== "absent")) || changedSince(world.at(path), how, began)));
        const open = !s || !r || !ends.length ? "it ran no test, or left no record" : s.open[0] ?? (moving ? `${moving[1]} changed while it ran` : e.code && !failedTest ? `its run exited ${e.code} though no test failed` : undefined);
        fresh.set(spec, { kept: { at, revision, ms: r?.ms ?? 0, ended, tests, ...(open ? { open } : {}) }, inputs });
      }
    }
    world.keep();
    await keep(root, dir, fresh);
    const failed = [...fresh].filter(([, f]) => f.kept.ended === "failed").map(([s]) => s).sort();
    const would = before.filter((b) => b.state === "proved");
    const wrong = would.map((b) => b.spec).filter((s) => failed.includes(s));
    const ms = Date.now() - began;
    appendFileSync(join(dir, LOG), `${JSON.stringify({ at, revision, ran: specs.length, failed: failed.length, skipped: would.length, wrong, ms })}\n`);
    return { specs: before, failed, skipped: would.length, skippedMs: would.reduce((n, b) => n + (b.last?.ms ?? 0), 0), wrong, ms, output: ends.filter((e) => e.code).map((e) => e.text).join("\n") };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** A file, or a directory whose names were listed, written since. */
const changedSince = (path: string, how: string, ms: number): boolean => {
  const st = statSync(path, { throwIfNoEntry: false });
  return !!st && st.mtimeMs >= ms && (st.isFile() || how !== "f");
};

/** Puts the fresh records in the store, which lanes share, and drops the inputs no spec needs any more. */
async function keep(root: string, dir: string, fresh: Map<string, { kept: Omit<Kept, "inputs">; inputs: Input[] }>): Promise<void> {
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
    const specs: Record<string, Kept> = {};
    for (const [s, k] of Object.entries(old.specs)) if (!fresh.has(s) && Date.parse(k.at) > Date.now() - KEEP_MS) specs[s] = { ...k, inputs: k.inputs.map((i) => at(old.inputs[i]!)) };
    for (const [s, f] of fresh) specs[s] = { ...f.kept, inputs: f.inputs.map(at) };
    await writeAtomic(join(dir, FILE), gzipSync(JSON.stringify({ version: VERSION, inputs, specs } satisfies Store)));
  });
}
