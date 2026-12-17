import { acceptedManifestPath } from "./providers.ts";
// The kernel contract (NS-339): Haystack's plumbing as a few query-shaped operations over one snapshot, the same
// whichever implementation answers (this one, or hsr). It is what porcelain and models are built on, and what a
// parity harness compares. docs/haystack/kernel.md is the contract in words.
//
// Wire: one compact JSON object per line on stdin and stdout.
//   → {"id": 1, "op": "items", "args": {"state": "open", "limit": 20}}
//   ← {"id": 1, "ok": true, "snapshot": "8e6c1f1:3f2a…", "result": {…}}
//   ← {"id": 2, "ok": false, "error": {"code": "not_found", "message": "no item NS-999"}}
//
// Rules: items are referenced by id everywhere except `items` and `item`; nothing is sent twice; answers are
// bounded (a limit, a depth) so neither a process nor a model ever receives the whole register by accident.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { allCapabilities, atlasView, type AtlasView } from "./atlas.ts";
import { atlasPins } from "./pins.ts";
import { judgeVerify, type RunContext } from "./execute.ts";
import { hydrate, type Facts } from "./facts.ts";
import { readings as readingsOf, type CheckKind } from "./measure.ts";
import { notesPath, readNotes } from "./notes.ts";
import { currentSprint, progress, sprintDir, tally, viewOf, whereOf } from "./sprint.ts";
import { expandSources, type Item } from "./register.ts";
import { setPure } from "./state.ts";
import { toolVersion } from "./version.ts";

export const PROTOCOL = 1;
export const OPS = ["hello", "summary", "items", "item", "atlas", "pins", "providers", "verify", "config", "sprint", "notes", "readings", "mission"] as const;
export type Op = (typeof OPS)[number];

export interface Request {
  id?: unknown;
  op: string;
  args?: Record<string, unknown>;
}
export type Response =
  | { id: unknown; ok: true; snapshot: string; result: unknown }
  | { id: unknown; ok: false; error: { code: "bad_request" | "unknown_op" | "not_found" | "failed"; message: string } };

/** An item as the kernel sends it: the register's fields, and where it is written. */
export interface KernelItem {
  id: string;
  what: string;
  kind: string;
  state: string;
  pri: string;
  capability?: string;
  initiative?: string;
  needs: string[];
  owner?: string;
  tags?: string[];
  source: string;
  line: number;
}

const itemOf = (i: Item): KernelItem => ({
  id: i.id,
  what: i.what,
  kind: i.kind,
  state: i.state,
  pri: i.pri,
  ...(i.capability ? { capability: i.capability } : {}),
  ...(i.initiative ? { initiative: i.initiative } : {}),
  needs: i.needs,
  ...(i.owner ? { owner: i.owner } : {}),
  ...(i.tags?.length ? { tags: i.tags } : {}),
  source: i.source,
  line: i.line,
});

const MAX = 500;

class Refused extends Error {
  constructor(
    public code: "bad_request" | "not_found",
    message: string,
  ) {
    super(message);
  }
}

const str = (v: unknown, name: string): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new Refused("bad_request", `${name} must be a string`);
  return v;
};
const num = (v: unknown, name: string, dflt: number): number => {
  if (v === undefined) return dflt;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new Refused("bad_request", `${name} must be a whole number`);
  return v;
};

/** The globs a snapshot expands: register sources, provider inputs, the sprints, mission briefs. */
function globsOf(ctx: RunContext): string[] {
  const mission = ctx.config.missions;
  const inputs = Object.values(ctx.config.provider ?? {}).flatMap((p) => (p as { inputs?: string[] }).inputs ?? []);
  return [...(ctx.config.register?.sources ?? []), ...inputs, `${sprintDir(ctx.config)}/*.md`, ...(mission ? [`${mission.dir ?? "docs/missions"}/**/brief.md`] : [])].filter((g) => /[*?[{]/.test(g));
}

/** Directories whose membership decides what a glob matches: a directory's time moves when entries come, go or are renamed (NS-643). */
function watched(root: string, globs: string[]): string[] {
  const dirs = new Set<string>();
  const below = (d: string) => {
    dirs.add(d);
    for (const e of readdirSync(join(root, d), { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules") below(d === "." ? e.name : `${d}/${e.name}`);
  };
  for (const g of globs) {
    const parts = g.split("/").slice(0, -1);
    const fixed = parts.findIndex((p) => /[*?[{]/.test(p));
    let base = (fixed < 0 ? parts : parts.slice(0, fixed)).join("/") || ".";
    while (base !== "." && !statSync(join(root, base), { throwIfNoEntry: false })?.isDirectory()) base = dirname(base); // a missing directory: its nearest parent sees it appear
    if (fixed < 0) dirs.add(base);
    else below(base);
  }
  return [...dirs];
}

/** The files a snapshot reads: the configuration, the register sources, the atlas and every provider's inputs. */
function inputsOf(ctx: RunContext): string[] {
  const globbed = Object.values(ctx.config.provider ?? {}).flatMap((p) => (p as { inputs?: string[] }).inputs ?? []);
  const accepted = [acceptedManifestPath(ctx.root)];
  const provided = globbed.flatMap((g) => [...new Bun.Glob(g).scanSync({ cwd: ctx.root, onlyFiles: true })]);
  const sprints = [...new Bun.Glob(`${sprintDir(ctx.config)}/*.md`).scanSync({ cwd: ctx.root, onlyFiles: true })];
  const mission = ctx.config.missions;
  const briefs = mission ? [mission.register ?? "docs/missions.md", ...new Bun.Glob(`${mission.dir ?? "docs/missions"}/**/brief.md`).scanSync({ cwd: ctx.root, onlyFiles: true })] : [];
  return [".haystack", ...briefs, ...expandSources(ctx.root, ctx.config.register?.sources ?? []), ...(ctx.config.atlas?.source ? [ctx.config.atlas.source] : []), notesPath(ctx.config.register ?? {}), sprintDir(ctx.config), ...sprints, ...provided, ...accepted, ...watched(ctx.root, globsOf(ctx))];
}

/** git's own files that move with HEAD: HEAD, the branch it names, packed refs, the index. Read, never spawned. */
function gitFiles(gitDir: string): string[] {
  let ref: string | undefined;
  try {
    ref = /^ref:\s*(\S+)/.exec(readFileSync(join(gitDir, "HEAD"), "utf8"))?.[1];
  } catch {}
  return [join(gitDir, "HEAD"), join(gitDir, "index"), join(gitDir, "packed-refs"), ...(ref ? [join(gitDir, ref)] : [])];
}

/** Size and time of each file: cheap enough to check before every answer (no process is started). */
function marks(root: string, files: string[]): string {
  return files
    .map((f) => {
      try {
        const s = statSync(isAbsolute(f) ? f : join(root, f));
        return `${f}:${s.size}:${s.mtimeMs}`;
      } catch {
        return `${f}:-`;
      }
    })
    .join("\n");
}

/** A read's snapshot: providers are never started; their kept results are used, or a fault says there are none (NS-343). */
const readFacts = (ctx: RunContext, revision: string) =>
  hydrate({ root: ctx.root, config: ctx.config, revision, reuseOnly: true }, async () => {
    throw new Error("a kernel read never starts a provider");
  });

/**
 * A kernel over one repository. `context` builds a fresh run context (config and revision); the snapshot is kept
 * warm and rebuilt only when what it was built from changes, so a long-running kernel answers repeat questions fast.
 * Checking costs a few stat calls: git is asked again only when its HEAD, refs or index move (NS-339: asking git
 * on every request cost 15 ms each).
 */
export function kernel(context: () => Promise<RunContext>) {
  let warm: { stamp: string; files: string[]; seen: string; ctx: RunContext; facts: Facts; notes?: Promise<Awaited<ReturnType<typeof readNotes>>> } | undefined;
  let gitDir: string | undefined;
  const views = new WeakMap<Facts, AtlasView>(); // one atlas view per snapshot
  const snapshot = async () => {
    if (warm && marks(warm.ctx.root, warm.files) === warm.seen) return warm;
    const ctx = await context();
    gitDir ??= (() => {
      const r = Bun.spawnSync(["git", "rev-parse", "--absolute-git-dir"], { cwd: ctx.root, stdout: "pipe", stderr: "ignore" });
      return r.exitCode === 0 ? r.stdout.toString().trim() : undefined;
    })();
    // The revision first: git status refreshes the index, and marks taken before it would be stale at once.
    const revision = ctx.revision;
    const files = [...inputsOf(ctx), ...(gitDir ? gitFiles(gitDir) : [])];
    const seen = marks(ctx.root, files);
    const stamp = new Bun.CryptoHasher("sha256").update(`${revision}\n${seen}`).digest("hex").slice(0, 12);
    if (!warm || warm.stamp !== stamp) warm = { stamp, files, seen, ctx, facts: await readFacts(ctx, revision) };
    else warm = { ...warm, files, seen };
    return warm;
  };

  const ops: Record<Op, (a: Record<string, unknown>, w: NonNullable<typeof warm>) => Promise<unknown> | unknown> = {
    hello: (_, w) => ({ protocol: PROTOCOL, tool: toolVersion(), revision: w.ctx.revision, ops: OPS }),

    summary: (_, { facts }) => {
      const work = facts.register.items.filter((i) => i.kind !== "initiative");
      const count = (xs: Item[], key: (i: Item) => string) => xs.reduce<Record<string, number>>((m, i) => ((m[key(i)] = (m[key(i)] ?? 0) + 1), m), {});
      return {
        items: work.length,
        initiatives: facts.register.items.length - work.length,
        by_state: count(work, (i) => i.state),
        by_kind: count(work, (i) => i.kind),
        capabilities: allCapabilities(facts.atlas).size,
        pins: atlasPins(facts.atlas).length,
        providers: facts.providers.map((p) => ({ name: p.provider, faults: p.faults.length })),
      };
    },

    items: (a, w) => {
      const { facts } = w;
      const want = (k: string) => str(a[k], k);
      const [state, kind, capability, initiative, pri] = ["state", "kind", "capability", "initiative", "pri"].map(want);
      const ids = a.ids === undefined ? undefined : Array.isArray(a.ids) && a.ids.every((x) => typeof x === "string") ? new Set(a.ids as string[]) : (() => { throw new Refused("bad_request", "ids must be a list of strings"); })();
      const limit = Math.min(num(a.limit, "limit", 50), MAX);
      const offset = num(a.offset, "offset", 0);
      const where = str(a.where, "where");
      const by = a.by === undefined ? undefined : typeof a.by === "string" ? a.by.split(",").map((f) => f.trim()).filter(Boolean) : Array.isArray(a.by) && a.by.every((x) => typeof x === "string" && x) ? (a.by as string[]) : (() => { throw new Refused("bad_request", "by must be a field name or a list of them"); })();
      if (by && !by.length) throw new Refused("bad_request", "by must name a field");
      const view = viewOf(w.ctx.config);
      const pick = (() => {
        try {
          return whereOf(where, view);
        } catch (e) {
          throw new Refused("bad_request", `where: ${(e as Error).message}`);
        }
      })();
      const hits = facts.register.items.filter(
        (i) => (!state || i.state === state) && (!kind || i.kind === kind) && (!capability || i.capability === capability) && (!initiative || i.initiative === initiative) && (!pri || i.pri === pri) && (!ids || ids.has(i.id)) && pick(i),
      );
      // With `by` the answer is the counts of every hit, not a page of them.
      if (by) {
        try {
          return { total: hits.length, ...tally(hits, by, view) };
        } catch (e) {
          throw new Refused("bad_request", (e as Error).message);
        }
      }
      return { total: hits.length, offset, items: hits.slice(offset, offset + limit).map(itemOf) };
    },

    item: (a, { facts }) => {
      const id = str(a.id, "id");
      if (!id) throw new Refused("bad_request", "id is required");
      const i = facts.register.items.find((x) => x.id === id);
      if (!i) throw new Refused("not_found", `no item ${id}`);
      return { ...itemOf(i), blocks: facts.register.items.filter((x) => x.needs.includes(id)).map((x) => x.id) };
    },

    atlas: (a, { facts, ctx }) => {
      const depth = num(a.depth, "depth", 1);
      const path = str(a.path, "path");
      // The same placement as hs atlas (aliases, families, hashtags), sent as ids: an item is never copied per node.
      const view = views.get(facts) ?? views.set(facts, atlasView(facts.atlas, facts.register.items, ctx.config.atlas?.aliases)).get(facts)!;
      type V = AtlasView["nodes"][number];
      const ids = (xs: Item[]) => xs.map((i) => i.id);
      const node = (n: V, left: number): unknown => ({
        path: n.path,
        title: n.title,
        ...(n.key ? { key: n.key } : {}),
        rollup: n.rollup,
        ...(left > 0
          ? {
              direct: ids(n.direct),
              capabilities: n.capabilities.map((c) => ({ id: c.id, title: c.title, pins: c.pins?.length ?? 0, rollup: c.rollup, items: ids(c.items) })),
              children: n.children.map((ch) => node(ch, left - 1)),
            }
          : { children: n.children.length }),
      });
      const find = (ns: V[]): V | undefined => ns.reduce<V | undefined>((hit, n) => hit ?? (n.path === path ? n : find(n.children)), undefined);
      const base = { source: view.source, totals: view.totals, unmapped: ids(view.unmapped) };
      if (path) {
        const n = find(view.nodes);
        if (!n) throw new Refused("not_found", `no atlas node ${path}`);
        return { ...base, nodes: [node(n, depth)] };
      }
      return { ...base, nodes: view.nodes.map((n) => node(n, depth)) };
    },

    pins: (a, { facts }) => {
      const capability = str(a.capability, "capability");
      const limit = Math.min(num(a.limit, "limit", 100), MAX);
      const offset = num(a.offset, "offset", 0);
      const all = atlasPins(facts.atlas).filter((p) => !capability || p.capability === capability);
      return {
        total: all.length,
        offset,
        pins: all.slice(offset, offset + limit).map(({ capability: cap, pin }) => ({ id: pin.id, capability: cap, claim: pin.claim, proofs: pin.proofs, ...(pin.item ? { item: pin.item } : {}) })),
      };
    },

    providers: (_, { facts }) => facts.providers.map((p) => ({ name: p.provider, revision: p.revision, pins: p.pins.length, faults: p.faults })),

    // What .haystack declares, as hs read it (defaults filled in): the sections, or one section whole.
    config: (a, { ctx }) => {
      const section = str(a.section, "section");
      const config = ctx.config as unknown as Record<string, unknown>;
      if (!section) return { sections: Object.keys(config).filter((k) => config[k] !== undefined).sort() };
      if (config[section] === undefined) throw new Refused("not_found", `no section ${section} in .haystack`);
      return { section, value: config[section] };
    },

    // The running sprint and each stream's progress; null when none runs.
    sprint: (_, { ctx, facts }) => {
      const sp = currentSprint(ctx.root, ctx.config);
      if (!sp) return { sprint: null };
      return { sprint: { id: sp.id, path: sp.path, start: sp.start, end: sp.end, streams: progress(sp, facts.register.items).map((p) => ({ stream: p.stream, done: p.done, total: p.total, open: p.open })) } };
    },

    notes: async (a, w) => {
      const all = await (w.notes ??= readNotes(w.ctx.root, w.ctx.config.register ?? {}));
      const shown = a.all === true ? all : all.filter((n) => !n.triaged);
      const limit = Math.min(num(a.limit, "limit", 50), MAX);
      const offset = num(a.offset, "offset", 0);
      return { total: shown.length, untriaged: all.filter((n) => !n.triaged).length, offset, notes: shown.slice(offset, offset + limit) };
    },

    // Local evidence (readings live under the git directory): read when asked, never part of the stamp.
    readings: (a, { ctx }) => {
      const name = str(a.name, "name");
      const kind = str(a.kind, "kind") as CheckKind | undefined;
      if (kind && !["pin", "ratchet", "measure"].includes(kind)) throw new Refused("bad_request", "kind is pin, ratchet or measure");
      const limit = Math.min(num(a.limit, "limit", 30), MAX);
      const all = readingsOf(ctx.root, { kind, name });
      if (name) return { name, total: all.length, readings: all.slice(-limit) };
      const last = new Map<string, (typeof all)[number]>();
      for (const r of all) last.set(`${r.kind}:${r.name}`, r);
      return { latest: [...last.values()].sort((x, y) => `${x.kind}:${x.name}`.localeCompare(`${y.kind}:${y.name}`)) };
    },

    // The active mission as `hs mission --json` gives it (missions.ts); its targets are judged, never run.
    mission: async (_, { ctx, facts }) => {
      const M = await import("./missions.ts");
      if (!ctx.config.missions) throw new Refused("not_found", "no [missions] in .haystack");
      const { setPure: pure } = await import("./state.ts");
      pure(true);
      try {
        return await M.missionReport({ ...ctx, run: false }, facts.register.items);
      } finally {
        pure(false);
      }
    },

    verify: async (a) => {
      let ctx = await context(); // checks read the working tree as it is now, not the snapshot's revision
      if (a.tasks !== undefined && typeof a.tasks !== "boolean") throw new Refused("bad_request", "tasks must be true or false");
      // NS-463: tasks:false leaves out ratchets that read a support task's output (`from`), so a comparison of kernels does not rerun the task.
      if (a.tasks === false && ctx.config.ratchet) ctx = { ...ctx, config: { ...ctx.config, ratchet: Object.fromEntries(Object.entries(ctx.config.ratchet).filter(([, r]) => !r.from)) } };
      if (a.pure !== undefined && typeof a.pure !== "boolean") throw new Refused("bad_request", "pure must be true or false");
      if (a.run !== undefined && typeof a.run !== "boolean") throw new Refused("bad_request", "run must be true or false");
      const pure = a.pure !== false;
      if (pure) setPure(true);
      try {
        const { evidence } = await judgeVerify(ctx, { run: a.run === true });
        const { outcomeOf, outcomeRow } = await import("./evidence.ts");
        return {
          outcome: outcomeRow(outcomeOf(evidence.verdicts)).kernel,
          verdicts: evidence.verdicts.map((x) => ({ rule: x.rule, outcome: x.outcome, explanation: x.explanation, ...(x.causes?.length ? { causes: x.causes } : {}) })),
          ...(a.observations === true ? { observations: evidence.observations } : {}),
        };
      } finally {
        if (pure) setPure(false);
      }
    },
  };

  return async function answer(req: Request): Promise<Response> {
    const id = req?.id ?? null;
    if (!req || typeof req.op !== "string") return { id, ok: false, error: { code: "bad_request", message: "a request is {id, op, args}" } };
    if (!(OPS as readonly string[]).includes(req.op)) return { id, ok: false, error: { code: "unknown_op", message: `no op ${req.op} (ops: ${OPS.join(", ")})` } };
    if (req.args !== undefined && (typeof req.args !== "object" || req.args === null || Array.isArray(req.args))) return { id, ok: false, error: { code: "bad_request", message: "args must be an object" } };
    try {
      const w = await snapshot();
      const result = await ops[req.op as Op](req.args ?? {}, w);
      return { id, ok: true, snapshot: `${w.ctx.revision}:${w.stamp}`, result };
    } catch (e) {
      return e instanceof Refused ? { id, ok: false, error: { code: e.code, message: e.message } } : { id, ok: false, error: { code: "failed", message: (e as Error).message } };
    }
  };
}

/** Serves the kernel over stdio: a request per line in, a response per line out, in order. */
export async function serveKernel(answer: ReturnType<typeof kernel>, input: ReadableStream<Uint8Array> = Bun.stdin.stream(), write = (s: string) => process.stdout.write(s)) {
  const decoder = new TextDecoder();
  let buffered = "";
  const one = async (line: string) => {
    let req: Request;
    try {
      req = JSON.parse(line);
    } catch {
      return write(`${JSON.stringify({ id: null, ok: false, error: { code: "bad_request", message: "not JSON" } })}\n`);
    }
    write(`${JSON.stringify(await answer(req))}\n`);
  };
  for await (const chunk of input) {
    buffered += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, nl).trim();
      buffered = buffered.slice(nl + 1);
      if (line) await one(line);
    }
  }
  if (buffered.trim()) await one(buffered.trim());
}
