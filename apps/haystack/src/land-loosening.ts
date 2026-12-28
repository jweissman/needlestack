// What a batch loosens in the landing gate, from git and the settings alone: no gate runs here (NS-388, NS-403, NS-559).

import type { Gate } from "../../../packages/protocol/src/index.ts";
import { allCapabilities, parseAtlas } from "./atlas.ts";
import { boundaryLoosening, type BoundaryConfig } from "./boundaries.ts";
import type { RunContext } from "./run-context.ts";
import { DEFAULT_VERIFY, gates } from "./requirements.ts";
import { gitRaw, gitStrict } from "./git.ts";
import type { ConfigChange } from "./landing-record.ts";
import type { AtlasPin } from "./pin-syntax.ts";

/** [gate.<land.gate>] if defined, else verify plus repo:test; [land] offload adds its support task last. */
export function landGate(config: RunContext["config"]): { name: string; gate: Gate } {
  const name = config.land?.gate ?? "land";
  const base: Gate = gates(config)[name] ?? {
    description: "The landing gate: verify, plus the repository's tests",
    requires: [...DEFAULT_VERIFY.requires, ...(config.support?.test ? ["repo:test"] : [])],
  };
  const offload = config.land?.offload;
  return { name, gate: offload ? { ...base, requires: [...base.requires, `repo:${offload}`] } : base };
}

/** The named definitions a requirement judges by, so "changed" can be told from "unchanged" (NS-388). */
function definitions(config: RunContext["config"], req: string): Record<string, unknown> {
  const [head, ...rest] = req.split(":");
  const arg = rest.join(":").trim();
  const table = (t: Record<string, unknown> | undefined, only?: string) => Object.fromEntries(Object.entries(t ?? {}).filter(([k]) => !only || k === only || new Bun.Glob(only).match(k)));
  if (req === "ratchets") return table(config.ratchet);
  if (head === "ratchet") return table(config.ratchet, arg);
  if (req === "boundaries") return table(config.boundary);
  if (head === "boundary") return table(config.boundary, arg);
  if (head === "measure") return table(config.measure, arg.split(/\s/)[0]);
  // The task that may excuse a failure (NS-656) is part of what the gate is.
  if (head === "repo") return { ...table(config.support, arg), ...table(config.support, config.support?.[arg]?.alone ?? arg) };
  return {};
}

/** Trunk's landing gate against the batch's: see ConfigChange. Pure. */
export function configChange(trunk: RunContext["config"], head: RunContext["config"], diff = "", there?: (path: string) => boolean): ConfigChange {
  const [a, b] = [landGate(trunk).gate.requires, landGate(head).gate.requires];
  const removed = a.filter((r) => !b.includes(r));
  const added = b.filter((r) => !a.includes(r));
  const changed: string[] = [];
  for (const r of a.filter((r) => b.includes(r))) {
    const [was, now] = [definitions(trunk, r), definitions(head, r)];
    const isBoundary = r === "boundaries" || r.split(":")[0] === "boundary";
    const gone = isBoundary
      ? Object.keys(was).flatMap((k) => boundaryLoosening(was[k] as BoundaryConfig, now[k] as BoundaryConfig | undefined, there).map((why) => `${k}: ${why}`))
      : Object.keys(was).filter((k) => !(k in now) || JSON.stringify(was[k]) !== JSON.stringify(now[k]));
    if (gone.length) changed.push(`${r} (${gone.join(", ")})`);
  }
  return { diff, removed, changed, added, loosened: [...removed, ...changed] };
}

/** A file's text at a revision, or undefined when it is not there. */
const showAt = (cwd: string, rev: string, path: string): string | undefined => gitRaw(cwd, "show", `${rev}:${path}`);

/**
 * NS-403: the baselines (a ratchet's, a boundary's, the register census) a batch loosens between trunk (`from`) and the batch head: a ratchet's number moved
 * the wrong way for its compare, a boundary baseline that gained violations or a higher knot, a census that lost identities, or a baseline deleted.
 * Tightening (the usual `hs ratchets --update` after progress) is not listed. Each line says which and by how much. Reads git only.
 */
export function baselineLoosening(cwd: string, from: string, head: string, config: RunContext["config"]): string[] {
  const out: string[] = [];
  const json = (text: string | undefined): Record<string, unknown> | undefined => {
    try {
      return text === undefined ? undefined : (JSON.parse(text) as Record<string, unknown>);
    } catch {
      return undefined;
    }
  };
  const files: { path: string; label: string; compare?: string }[] = [];
  for (const [n, r] of Object.entries(config.ratchet ?? {})) if (r.baseline) files.push({ path: r.baseline, label: `ratchet ${n}`, compare: r.compare ?? "nonincreasing" });
  for (const [n, b] of Object.entries(config.boundary ?? {})) if (b.baseline) files.push({ path: b.baseline, label: `boundary ${n}` });
  if (config.register?.census) files.push({ path: config.register.census, label: "census" });
  for (const f of files) {
    const [a, b] = [showAt(cwd, from, f.path), showAt(cwd, head, f.path)];
    if (a === undefined || a === b) continue;
    if (b === undefined) {
      out.push(`${f.label}: ${f.path} is deleted`);
      continue;
    }
    const [was, now] = [json(a), json(b)];
    if (!was || !now) continue;
    if (f.compare && typeof was.value === "number" && typeof now.value === "number") {
      const down = f.compare.includes("nonincreasing");
      if (down ? now.value > was.value : now.value < was.value) out.push(`${f.label}: ${f.path} ${was.value} → ${now.value} (${down ? "+" : ""}${now.value - was.value}; ${f.compare} says ${down ? "higher" : "lower"} is looser)`);
      continue;
    }
    const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    if (f.label.startsWith("boundary")) {
      const gained = strings(now.violations).filter((v) => !strings(was.violations).includes(v));
      if (gained.length) out.push(`${f.label}: ${f.path} accepts ${gained.length} more violation${gained.length === 1 ? "" : "s"} (${gained.slice(0, 3).join("; ")}${gained.length > 3 ? "; …" : ""})`);
      if (typeof was.knot === "number" && typeof now.knot === "number" && now.knot > was.knot) out.push(`${f.label}: ${f.path} knot ${was.knot} → ${now.knot} (+${now.knot - was.knot})`);
    } else {
      for (const [k, v] of Object.entries(was)) {
        const gone = strings(v).filter((x) => !strings(now[k]).includes(x));
        const moved = k === "pins" && gone.length ? movedPins(cwd, from, head, config.atlas?.source, gone) : new Map<string, string>();
        const lost = gone.filter((x) => !moved.has(x));
        const under = (id: string) => id.slice(0, id.indexOf("/"));
        const ways = Map.groupBy(moved, ([a, b]) => `${under(a)} → ${under(b)}`);
        const which = moved.size <= 2 ? [...moved].map(([a, b]) => `${a} → ${b}`) : [...ways].sort((a, b) => b[1].length - a[1].length).map(([way, l]) => `${way} ${l.length}`);
        if (moved.size) out.push(`${f.label}: ${f.path} moves ${moved.size} ${moved.size === 1 ? "pin" : "pins"} to another capability, with the same claim and the same proof (${which.join(", ")})`);
        if (lost.length) out.push(`${f.label}: ${f.path} drops ${lost.length} ${k} (${lost.slice(0, 5).join(", ")}${lost.length > 5 ? ", …" : ""})`);
      }
    }
  }
  return out;
}

/**
 * NS-800: of the pins whose names are gone, those the map now has under another capability, claim and proofs unchanged. A pin's name holds its
 * capability, so a move reads as a loss; a person asked to approve it should see which it is. Any other change of a pin stays a loss.
 */
function movedPins(cwd: string, from: string, head: string, source: string | undefined, gone: string[]): Map<string, string> {
  const at = (rev: string) => {
    const text = source ? showAt(cwd, rev, source) : undefined;
    return text === undefined ? [] : [...allCapabilities(parseAtlas(text, source!).atlas).values()].flatMap(({ cap }) => cap.pins ?? []);
  };
  const same = (p: AtlasPin) => JSON.stringify([p.claim, p.proofs]);
  const [was, now] = [new Map(at(from).map((p) => [p.id, p])), at(head)];
  const known = new Set(was.keys());
  const added = new Map(now.filter((p) => !known.has(p.id)).map((p) => [same(p), p.id]));
  return new Map(gone.flatMap((id) => {
    const p = was.get(id);
    const to = p && added.get(same(p));
    // One new pin stands for one that is gone: of two alike, the other is lost.
    if (!to || !added.delete(same(p))) return [];
    return [[id, to] as const];
  }));
}

/** NS-559: files `head` deletes (not renames) relative to `from` that trunk touched in the last `days` days. */
export function revertedFiles(root: string, from: string, head: string, days: number): string[] {
  if (!(days > 0)) return [];
  const gone = gitStrict(root, "diff", "--name-only", "--diff-filter=D", from, head).split("\n").filter(Boolean);
  if (!gone.length) return [];
  const recent = new Set(gitStrict(root, "log", `--since=${days}.days.ago`, "--no-renames", "--format=", "--name-only", from).split("\n").filter(Boolean));
  return gone.filter((f) => recent.has(f));
}
