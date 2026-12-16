// The fleet: several repositories seen together, read-only. Each keeps its own register, gates and support
// tasks; the fleet only reads them side by side (health, what is next) so a person, or needle's operator,
// can choose where to put hands. Haystack never acts across repositories: acting is needle's job, one
// repository at a time, under that repository's own rules.
//
// Which repositories: this one, those named in its .haystack ([fleet] projects = ["../kyrie"]), and those in
// your own list (~/.haystack/fleet.toml, written by `hs fleet add PATH`).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { normalizeHaystackConfig, readHaystackConfig, type HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { facetOf, healthLine, meter, projectHealth, type Facet, type Health } from "./health.ts";
import { readNominations } from "./nominations.ts";
import { sprintLift } from "./sprint.ts";
import { discover, propose } from "./init.ts";
import { plan } from "./plan.ts";

export interface FleetEntry {
  name: string;
  path: string;
}

export const fleetFile = (env = process.env) => join(env.HAYSTACK_HOME ?? join(homedir(), ".haystack"), "fleet.toml");

/** A repository's config: its .haystack, or what `hs init` would propose (zero-config). */
export async function configFor(root: string): Promise<HaystackConfig> {
  if (existsSync(join(root, ".haystack"))) return readHaystackConfig(root);
  return normalizeHaystackConfig(Bun.TOML.parse(propose(await discover(root), true)) as HaystackConfig);
}

/** Your own list of repositories. */
export function readFleetFile(file = fleetFile()): FleetEntry[] {
  if (!existsSync(file)) return [];
  const t = Bun.TOML.parse(readFileSync(file, "utf8")) as { project?: FleetEntry[] };
  return (t.project ?? []).filter((p) => p.name && p.path);
}

function writeFleetFile(list: FleetEntry[], file = fleetFile()) {
  mkdirSync(dirname(file), { recursive: true });
  const body = list.map((p) => `[[project]]\nname = ${JSON.stringify(p.name)}\npath = ${JSON.stringify(p.path)}\n`).join("\n");
  writeFileSync(file, `# Repositories hs fleet reads side by side (read-only). hs fleet add PATH · hs fleet remove NAME\n\n${body}`);
}

export function addToFleet(path: string, name?: string, file = fleetFile()): FleetEntry {
  const abs = resolve(path);
  if (!existsSync(abs)) throw new Error(`no directory ${abs}`);
  const list = readFleetFile(file);
  const entry = { name: name ?? basename(abs), path: abs };
  if (list.some((p) => p.name === entry.name && p.path !== abs)) throw new Error(`the fleet already has a ${entry.name} (--name to call this one something else)`);
  writeFleetFile([...list.filter((p) => p.path !== abs), entry], file);
  return entry;
}

export function removeFromFleet(name: string, file = fleetFile()): boolean {
  const list = readFleetFile(file);
  const next = list.filter((p) => p.name !== name && p.path !== resolve(name));
  writeFleetFile(next, file);
  return next.length !== list.length;
}

/** This repository, then those its .haystack names, then your own list; each once. */
export function fleetOf(root: string, config: HaystackConfig, file = fleetFile()): FleetEntry[] {
  const out: FleetEntry[] = [{ name: basename(resolve(root)), path: resolve(root) }];
  for (const p of config.fleet?.projects ?? []) out.push({ name: basename(resolve(root, p)), path: resolve(root, p) });
  out.push(...readFleetFile(file));
  return out.filter((p, k) => out.findIndex((x) => x.path === p.path) === k);
}

export interface FleetNext {
  project: string;
  path: string;
  id: string;
  what: string;
  pri: string;
  facet?: Facet;
  for: "agent" | "human";
  score: number;
  reasons: string[];
}

export interface FleetProject extends FleetEntry {
  ok: boolean;
  error?: string;
  health?: Health;
  open?: number;
  next: FleetNext[];
}

/** Each repository's health and next work, read where it lives. A repository that cannot be read says why. */
export async function fleetView(entries: FleetEntry[], o: { focus?: Facet; per?: number } = {}): Promise<FleetProject[]> {
  return Promise.all(
    entries.map(async (e): Promise<FleetProject> => {
      try {
        if (!existsSync(e.path)) throw new Error("not there");
        const config = await configFor(e.path);
        const h = await projectHealth(e.path, config);
        const facets = (config as { health?: Parameters<typeof facetOf>[1] }).health;
        const p = plan(h.items, undefined, readNominations(e.path), sprintLift(e.path, config));
        const next = p.next
          .map((c) => ({ project: e.name, path: e.path, id: c.item.id, what: c.item.what, pri: c.item.pri, facet: facetOf(c.item as Parameters<typeof facetOf>[0], facets), for: c.for, score: c.score, reasons: c.reasons }))
          .filter((n) => !o.focus || n.facet === o.focus)
          .slice(0, o.per ?? 3);
        const { items, ...health } = h;
        return { ...e, ok: true, health, open: items.filter((i) => i.state !== "closed" && i.kind !== "initiative").length, next };
      } catch (err) {
        return { ...e, ok: false, error: (err as Error).message, next: [] };
      }
    }),
  );
}

/** The next work across the fleet, best first; a focus keeps one facet (defects, features or debt). */
export function fleetNext(view: FleetProject[], limit = 10): FleetNext[] {
  // Scores are each repository's own; across repositories a P0 anywhere stops the line first.
  const p0 = (n: FleetNext) => (/^P0$/i.test(n.pri) ? 1 : 0);
  return view.flatMap((p) => p.next).sort((a, b) => p0(b) - p0(a) || b.score - a.score || a.project.localeCompare(b.project)).slice(0, limit);
}

export function renderFleet(view: FleetProject[], o: { focus?: Facet } = {}): string {
  const width = Math.max(8, ...view.map((p) => p.name.length));
  const out = [`FLEET  ${view.length} repositor${view.length === 1 ? "y" : "ies"} · read-only${o.focus ? ` · focus: ${o.focus}` : ""}`, ""];
  for (const p of view) {
    if (!p.ok) {
      out.push(`  ${p.name.padEnd(width)}  ✗ ${p.error}  ${p.path}`);
      continue;
    }
    const h = p.health!;
    if (h.word === "unknown") {
      out.push(`  ${p.name.padEnd(width)}  ${meter(0, 10, false)}   ? no register yet (hs init there)`);
      continue;
    }
    const n = (f: Facet) => (h.facets[f].known ? String(h.facets[f].score) : "?").padStart(3);
    out.push(`  ${p.name.padEnd(width)}  ${meter(h.score)} ${String(h.score).padStart(3)} ${h.word.padEnd(8)}  defects ${n("defects")} · features ${n("features")} · debt ${n("debt")}  · ${p.open} open`);
  }
  const next = fleetNext(view, 8);
  if (next.length) {
    out.push("", `NEXT${o.focus ? ` (${o.focus})` : ""} across the fleet`);
    for (const n of next) out.push(`  ${n.project.padEnd(width)}  ${n.id.padEnd(8)} ${n.pri.padEnd(3)} ${n.for.padEnd(5)} ${n.what.slice(0, 70)}`);
  }
  out.push("", "  hs fleet add PATH · hs fleet next --focus defects|features|debt · needle fleet work acts on it");
  return out.join("\n");
}

export { healthLine };
