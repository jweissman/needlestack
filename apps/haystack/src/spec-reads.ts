// The recorder (NS-661): preloaded first into an isolated `bun test`, it writes down what each spec file loaded, read,
// listed and looked for, one line per spec file. It imports nothing from hs: hs writes this text beside the run.
//
// What it cannot follow it names as a reason ("open"), and a spec with one always runs: another process, the network,
// a database file, a worker. What the environment and the clock said is not seen at all (docs/haystack/proofs.md).
//
// It also keeps the functions each spec ran (NS-677), as the place each ends in the module bun runs. With HAYSTACK_READS_SHARED the specs share a
// process (NS-678): the next spec loads before its first test, so what was seen up to there is
// written with both, and hs tells it apart by the first one's own record.

import { afterAll, beforeEach, mock } from "bun:test";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";

const get = (process as unknown as { getBuiltinModule(n: string): any }).getBuiltinModule;
const { resolve } = nodePath;
const append = get("node:fs").appendFileSync as (path: string, text: string) => void;
const exists = get("node:fs").existsSync as (path: string) => boolean;
const out = `${process.env.HAYSTACK_READS}/${process.pid}.ndjson`;
const own = import.meta.path;
/** Whatever loaded before this file may have read something unseen. */
const early = Object.keys(require.cache).filter((k) => k !== own && k !== Bun.main && !/^(bun|node):/.test(k));

let reads = new Set<string>();
let open = new Set<string>(early.length ? [`${early[0]} loaded before the recorder`] : []);
let written = false;
/** Each module is named once, then said by its number: a spec of Kyrie's loads some 1,700. */
const numbers = new Map<string, number>();
const names: string[] = [];
const number = (path: string) => {
  let n = numbers.get(path);
  if (n === undefined) numbers.set(path, (n = names.push(path) - 1));
  return n;
};
let named = 0;
/** `after`: the specs share a process, and the line before this one is what was seen up to this spec's first test. */
const line = (spec = Bun.main, after?: boolean) => {
  const modules = Object.keys(require.cache).filter((k) => k !== own).map(number);
  const by = ran && Object.entries(ran).map(([path, ends]) => [number(path), ...ends]);
  append(out, `${JSON.stringify({ spec, from: named, names: names.slice(named), modules, reads: [...reads], open: [...open], ran: by, after })}\n`);
  named = names.length;
};

/** The functions run since the last look: for each module, the end of the last function known in it, then the end of each that ran. */
let ran: Record<string, number[]> | undefined;
let coverage: { post(method: string, params?: object): Promise<any> } | undefined;
try {
  const { Session } = get("node:inspector/promises");
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  coverage = session;
} catch {
  // A bun that cannot say: a module is then looked at whole.
}
const look = async (): Promise<Record<string, number[]> | undefined> => {
  if (!coverage) return undefined;
  const found: Record<string, number[]> = {};
  for (const f of (await coverage.post("Profiler.takePreciseCoverage")).result as { url: string; functions: { ranges: { startOffset: number; endOffset: number; count: number }[] }[] }[]) {
    if (!f.url.startsWith("file://") || f.url.includes("/node_modules/")) continue;
    let last = 0;
    const ends: number[] = [];
    f.functions.forEach(({ ranges: [r] }, i) => {
      if (!i || !r) return; // the module itself
      last = Math.max(last, r.endOffset);
      if (r.count) ends.push(r.endOffset);
    });
    found[fileURLToPath(f.url)] = [last, ...ends];
  }
  return found;
};
const add = (to: Set<string>, what: string) => {
  if (to.has(what)) return;
  to.add(what);
  if (written) line(); // seen after the record was written: write it again, whole
};
const met = new Set<string>();
/** One read: how it looked (f: the path itself, l: the names in a directory, L: the names below it), whether the path was there then (+ or -), and the absolute path. */
const saw = (how: "f" | "l" | "L", p: unknown) => {
  if (typeof p === "number" || p === undefined || p === null) return; // a descriptor: its open was seen
  try {
    const path = p instanceof URL ? fileURLToPath(p) : p instanceof Uint8Array ? new TextDecoder().decode(p) : String(p);
    const at = resolve(path.startsWith("file:") ? fileURLToPath(path) : path);
    if (met.has(how + at)) return;
    met.add(how + at);
    add(reads, `${how}${exists(at) ? "+" : "-"}${at}`);
  } catch {
    add(open, "a read whose path could not be told");
  }
};

/** `f` with `before` called first, and everything hung on `f` (promisify.custom, realpathSync.native) kept. */
const watched = (f: any, before: (args: any[]) => void) =>
  new Proxy(f, {
    apply: (t, self, a) => (before(a), Reflect.apply(t, self, a)),
    construct: (t, a, n) => (before(a), Reflect.construct(t, a, n)),
  });

const WRITES = /^(write|append|mkdir|mkdtemp|rm|unlink|rename|truncate|chmod|chown|lchown|lchmod|utimes|lutimes|symlink|close|fsync|fdatasync|watch|unwatch|createWriteStream|f[a-z]+Sync$|fstat|fchmod|fchown|futimes|ftruncate|read$|readSync|readv|openAsBlob$)/;
const fsBefore = (name: string) => (a: any[]) => {
  if (/^(cp|cpSync|glob|globSync)$/.test(name)) return add(open, `calls fs.${name}`);
  if (/^(readdir|opendir)/.test(name)) return saw(a[1]?.recursive ? "L" : "l", a[0]);
  saw("f", a[0]);
};
const watchFs = (o: any) => {
  const w: any = { ...o };
  for (const n of Object.keys(o)) {
    if (typeof o[n] !== "function") continue;
    if (/^(File)?ReadStream$/.test(n) || n === "openAsBlob" || (/^[a-z]/.test(n) && !WRITES.test(n) && !n.startsWith("_"))) w[n] = watched(o[n], fsBefore(n));
  }
  return w;
};
const all = (o: any, why: string, only?: RegExp) => {
  const w: any = { ...o };
  for (const n of Object.keys(o)) if (typeof o[n] === "function" && (only ? only.test(n) : true)) w[n] = watched(o[n], () => add(open, why));
  return w;
};
/** Both doors: the live object (require, a default import) and the named imports. */
const put = (name: string, w: any) => {
  const live = get(`node:${name}`);
  for (const n of Object.keys(w)) if (n !== "default" && live[n] !== w[n]) try { live[n] = w[n]; } catch { add(open, `node:${name} could not be watched`); }
  const module = { ...w, default: live };
  mock.module(`node:${name}`, () => module);
  mock.module(name, () => module);
};

const fsp = watchFs(get("node:fs/promises"));
const fs = watchFs(get("node:fs"));
put("fs/promises", fsp);
put("fs", { ...fs, promises: get("node:fs/promises") });
put("child_process", all(get("node:child_process"), "starts another process", /^(spawn|exec|fork)/));
put("worker_threads", all(get("node:worker_threads"), "starts a worker", /^Worker$/));
for (const n of ["http", "https"]) put(n, all(get(`node:${n}`), "uses the network", /^(request|get|createServer)$/));
for (const n of ["net", "tls"]) put(n, all(get(`node:${n}`), "uses the network", /^(connect|createConnection|createServer)$/));

const B = Bun as any;
const set = (o: any, n: string, w: unknown) => { try { o[n] = w; } catch { add(open, `${n} could not be watched`); } };
for (const n of ["spawn", "spawnSync", "$"]) set(B, n, watched(B[n], () => add(open, "starts another process")));
for (const n of ["serve", "connect", "listen", "udpSocket"]) if (B[n]) set(B, n, watched(B[n], () => add(open, "uses the network")));
if (B.build) set(B, "build", watched(B.build, () => add(open, "calls Bun.build")));
set(B, "file", watched(B.file, (a) => saw("f", a[0])));
set(globalThis, "fetch", watched(globalThis.fetch, () => add(open, "uses the network")));
for (const n of ["WebSocket", "Worker"]) if ((globalThis as any)[n]) set(globalThis, n, watched((globalThis as any)[n], () => add(open, n === "Worker" ? "starts a worker" : "uses the network")));

const patterns = new WeakMap<object, string>();
const Glob = B.Glob;
set(B, "Glob", new Proxy(Glob, { construct: (t, a, n) => { const g = Reflect.construct(t, a, n); patterns.set(g, String(a[0])); return g; } }));
for (const n of ["scan", "scanSync"]) {
  const real = Glob.prototype[n];
  Glob.prototype[n] = function (this: object, o?: any) {
    const pattern = patterns.get(this);
    if (pattern === undefined) add(open, "scans a glob made before the recorder");
    else add(reads, `g${JSON.stringify([resolve(typeof o === "string" ? o : (o?.cwd ?? ".")), pattern, typeof o === "object" && o ? { ...o, cwd: undefined } : {}])}`);
    return real.call(this, o);
  };
}

const sqlite = require("bun:sqlite");
const Database = watched(sqlite.Database, (a) => { if (a[0] !== undefined && a[0] !== "" && a[0] !== ":memory:") add(open, "opens a database file"); });
mock.module("bun:sqlite", () => ({ ...sqlite, Database, default: Database }));

if (process.env.HAYSTACK_READS_SHARED) {
  let spec: string | undefined;
  let after = false;
  const put = async () => {
    ran = await look();
    line(spec, after);
    after = true;
    [reads, open] = [new Set(), new Set()];
    met.clear();
  };
  beforeEach(async () => {
    if (spec !== undefined && spec !== Bun.main) await put();
    spec = Bun.main;
  });
  afterAll(async () => {
    if (spec !== undefined) await put();
  });
} else {
  afterAll(async () => {
    ran = await look();
    written = true;
    line();
  });
}
