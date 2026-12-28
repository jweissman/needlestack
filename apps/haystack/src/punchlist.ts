// The punchlist: open defects in the order to work them. P0s always come
// first; after that, severity × impact. Every number shows where it came from.
//
// severity: the item's `severity` column (S0–S3, critical/major/minor/trivial)
//           or, when absent, its priority (P0=4 … P3=1).
// impact:   the item's `impact` column (high/medium/low or a number) or, when
//           absent, 1 + what it blocks + other open defects in the same
//           capability + age, each counted and shown.

import type { Atlas } from "./atlas.ts";
import { allCapabilities } from "./atlas.ts";
import { effectiveOf } from "./effective.ts";
import { DEFECT_KINDS, defectsLabel } from "./register-item.ts";
import type { Item } from "./register.ts";

export interface Punch {
  rank: number;
  item: Item;
  severity: number;
  severitySource: string;
  impact: number;
  impactSource: string[];
  score: number;
  where: string | null;
  ageDays: number | null;
}

const PRI: Record<string, number> = { P0: 4, P1: 3, P2: 2, P3: 1 };
const SEV: Record<string, number> = { S0: 4, S1: 3, S2: 2, S3: 1, CRITICAL: 4, MAJOR: 3, MINOR: 2, TRIVIAL: 1, BLOCKER: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
const IMPACT: Record<string, number> = { HIGH: 3, MEDIUM: 2, MED: 2, LOW: 1 };

export function severityOf(i: Item): { value: number; source: string } {
  if (i.severity) {
    const v = SEV[i.severity.toUpperCase()] ?? Number(i.severity);
    if (Number.isFinite(v) && v > 0) return { value: v, source: `severity ${i.severity}` };
  }
  return { value: PRI[i.pri.toUpperCase()] ?? 1.5, source: i.pri ? `from ${i.pri}` : "no priority" };
}

export function punchlist(
  items: Item[],
  opts: { kinds?: string[]; atlas?: Atlas; firstSeen?: Map<string, string>; now?: Date } = {},
): Punch[] {
  const kinds = opts.kinds ?? DEFECT_KINDS;
  const now = opts.now ?? new Date();
  // Held work, own or inherited from its initiative, is not ranked (heldDefects lists it); closed work is gone.
  const eff = effectiveOf(items);
  const open = (i: Item) => i.state !== "closed" && eff.get(i.id)!.state !== "held";
  const defects = items.filter((i) => kinds.includes(i.kind) && open(i));

  // What each defect holds up, transitively, among open items.
  const dependents = new Map<string, string[]>();
  for (const i of items) if (open(i) && i.kind !== "initiative") for (const { id: n } of eff.get(i.id)!.blockers) dependents.set(n, [...(dependents.get(n) ?? []), i.id]);
  const blocks = (id: string) => {
    const seen = new Set<string>();
    const walk = (x: string) => (dependents.get(x) ?? []).forEach((d) => !seen.has(d) && (seen.add(d), walk(d)));
    walk(id);
    return seen.size;
  };
  const caps = opts.atlas ? allCapabilities(opts.atlas) : new Map();

  const scored = defects.map((i) => {
    const sev = severityOf(i);
    const age = opts.firstSeen?.get(i.id) ? Math.floor((now.getTime() - Date.parse(opts.firstSeen.get(i.id)!)) / 86_400_000) : null;
    let impact: number;
    const why: string[] = [];
    const explicit = i.impact ? (IMPACT[i.impact.toUpperCase()] ?? Number(i.impact)) : NaN;
    if (Number.isFinite(explicit) && explicit > 0) {
      impact = explicit;
      why.push(`impact ${i.impact}`);
    } else {
      impact = 1;
      const b = blocks(i.id);
      if (b) (impact += b * 0.5), why.push(`blocks ${b}`);
      const cluster = i.capability ? defects.filter((d) => d !== i && d.capability === i.capability).length : 0;
      if (cluster) (impact += cluster * 0.5), why.push(`${cluster} more in ${i.capability}`);
      if (age !== null && age >= 14) (impact += 0.5), why.push(`${age}d old`);
      if (!why.length) why.push("contained");
    }
    const trail = i.capability ? caps.get(i.capability)?.trail : undefined;
    return {
      item: i,
      severity: sev.value,
      severitySource: sev.source,
      impact: +impact.toFixed(2),
      impactSource: why,
      score: +(sev.value * impact).toFixed(2),
      where: trail ? `${trail.at(-1)!.path} ${trail.at(-1)!.title}` : null,
      ageDays: age,
    };
  });

  const p0 = (p: { item: Item }) => (/^P0$/i.test(p.item.pri) ? 0 : 1);
  scored.sort((a, b) => p0(a) - p0(b) || b.score - a.score || (b.ageDays ?? 0) - (a.ageDays ?? 0) || a.item.id.localeCompare(b.item.id, undefined, { numeric: true }));
  return scored.map((p, k) => ({ ...p, rank: k + 1 }));
}

/** Defects and friction left out of the ranking because they are held (own or inherited), each with its reason. */
export function heldDefects(items: Item[], kinds: string[] = DEFECT_KINDS): { item: Item; why: string }[] {
  const eff = effectiveOf(items);
  return items.filter((i) => kinds.includes(i.kind) && i.state !== "closed" && eff.get(i.id)!.state === "held").map((i) => ({ item: i, why: eff.get(i.id)!.heldWhy! }));
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function renderPunchlist(list: Punch[], opts: { why?: boolean; held?: { item: Item; why: string }[] } = {}): string {
  const tail = opts.held?.length ? ["", `  HELD, not ranked (${opts.held.length}): ${opts.held.map((h) => `${h.item.id} (${h.why.replace(/^held: /, "")})`).join(", ")}`] : [];
  if (!list.length) return [`PUNCHLIST  ${defectsLabel(0)}`, ...tail].join("\n");
  const byPri = new Map<string, number>();
  for (const p of list) byPri.set(p.item.pri || "—", (byPri.get(p.item.pri || "—") ?? 0) + 1);
  const where = new Map<string, number>();
  for (const p of list) if (p.where) where.set(p.where, (where.get(p.where) ?? 0) + 1);
  const hot = [...where].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
  const out = [
    `PUNCHLIST  ${defectsLabel(list.length)} · ${[...byPri].sort().map(([k, n]) => `${k} ${n}`).join(" · ")}${hot.length ? ` · clusters: ${hot.map(([w, n]) => `${w} (${n})`).join(", ")}` : ""}`,
    "",
    "  #   id       pri  sev  impact  score  where                  what",
  ];
  let wasP0 = false;
  for (const p of list) {
    const isP0 = /^P0$/i.test(p.item.pri);
    if (wasP0 && !isP0) out.push("  ─── P0s above: stop the line for these ───");
    wasP0 = isP0;
    out.push(
      `  ${String(p.rank).padStart(2)}. ${p.item.id.padEnd(8)} ${p.item.pri.padEnd(4)} ${String(p.severity).padEnd(4)} ${String(p.impact).padEnd(7)} ${String(p.score).padEnd(6)} ${cut(p.where ?? p.item.capability ?? "—", 22).padEnd(22)} ${cut(p.item.what, 64)}`,
    );
    if (opts.why) out.push(`                ${p.severitySource} × ${p.impactSource.join(", ")}${p.item.kind !== "defect" ? ` · ${p.item.kind}` : ""}`);
  }
  return [...out, ...tail].join("\n");
}
