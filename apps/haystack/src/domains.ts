// Domains (NS-435, docs/design/2026-12-09-ways-of-working.md §4): a boundary's modules, read as the domains of the
// project. Each register item is placed in the domain whose files it cites, else the one whose capability it carries,
// else it is unplaced. Per domain: open work, boundary violations, churn and lines, and a risk score whose formula is
// printed with the report so the ranking can be argued with. Reads only.

import { readFileSync } from "node:fs";
import { join, normalize } from "node:path";
import { boundaryOnce, moduleOf, type BoundaryConfig } from "./boundaries.ts";
import { facetOf } from "./facets.ts";
import { clause, listed, type Frame } from "./frame.ts";
import type { Item } from "./register.ts";
import { touched } from "./churn.ts";
import { keptByText } from "./stays.ts";

export const RISK_FORMULA = "pressure = 3×(open P0/P1 defects) + 2×violations + churn×(open defects)/10";
/** score >= RISK_AT is `risk`; score >= WATCH_AT is `watch`; below, `ok`. */
export const WATCH_AT = 4;
export const RISK_AT = 10;
export const CHURN_DAYS = 30;

export type RiskClass = "ok" | "watch" | "risk";

export interface Domain {
  module: string;
  globs: string[];
  /** Open items placed here (state open or active), by priority then id. */
  open: { id: string; pri: string; defect: boolean; by: "files" | "capability" }[];
  openDefects: number;
  openOther: number;
  /** Open P0/P1 defects. */
  urgent: number;
  /** Boundary violations among the imports out of this module. */
  violations: number;
  churn: number;
  lines: number;
  risk: number;
  class: RiskClass;
}

export interface DomainEdge {
  from: string;
  to: string;
  /** Allowed by the boundary's `allow`. */
  allowed: boolean;
  violations: number;
}

export interface DomainReport {
  boundary: string;
  /** Why this boundary: named, or the first with `allow` edges. */
  chosen: "named" | "first with allow edges";
  formula: string;
  thresholds: { watch: number; risk: number };
  churnDays: number;
  domains: Domain[];
  edges: DomainEdge[];
  openItems: number;
  unplaced: string[];
}

/** The boundary a report should use: the named one, else the first that has `allow` edges. */
export function pickBoundary(all: Record<string, BoundaryConfig>, name?: string): { name: string; chosen: DomainReport["chosen"] } | undefined {
  if (name) return all[name] ? { name, chosen: "named" } : undefined;
  const first = Object.entries(all).find(([, b]) => b.allow && Object.values(b.allow).some((a) => a.length));
  return first ? { name: first[0], chosen: "first with allow edges" } : undefined;
}

/** What a report of domains says where no boundary names what may import what. */
export const NONE = "no boundary with allow edges: add [boundary.NAME] modules = {…} allow = {…} to .haystack";

/** Whether a text has a path in it at all. Most have none, and to learn that from the pattern below was 15 ms of each question about 6,300 items (NS-1070). */
const SOME_PATH = /[A-Za-z0-9_.@-]\/[A-Za-z0-9_.@*-]|[A-Za-z0-9_-]\.(?:ts|tsx|js|mjs|py|md|toml|json)\b/;

/** File paths written in an item's text: anything with a slash or a source extension, trimmed of markup and `:line`. */
const citedIn = keptByText((text): string[] => {
  if (!SOME_PATH.test(text)) return [];
  const out = new Set<string>();
  for (const m of text.matchAll(/[A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@*-]+)+\/?|[A-Za-z0-9_-]+\.(?:ts|tsx|js|mjs|py|md|toml|json)\b/g)) {
    const p = m[0].replace(/\/+$/, "").replace(/^\.\//, "");
    if (p && !/^https?$/.test(p)) out.add(normalize(p));
  }
  return [...out];
});
export const citedPaths = (text: string): string[] => citedIn(text);

/** The modules an item's cited paths fall in. A directory counts when a file under it would. */
export function modulesCited(text: string, modules: Record<string, string | string[]>): string[] {
  let of = citedBy.get(modules);
  if (!of) {
    const key = JSON.stringify(modules);
    if (citedAs.size > 8) citedAs.clear();
    citedBy.set(modules, (of = citedAs.get(key) ?? citedAs.set(key, keptByText((t) => [...new Set(citedPaths(t).flatMap((p) => moduleOf(p, modules) ?? moduleOf(`${p}/x.ts`, modules) ?? []))])).get(key)!));
  }
  return of(text);
}
/** By the modules as they are declared: .haystack is read again for each question, and mostly says the same. */
const citedAs = new Map<string, (text: string) => string[]>();
const citedBy = new WeakMap<object, (text: string) => string[]>();

const PRI = (p: string) => (/^P(\d)$/i.exec(p)?.[1] !== undefined ? Number(/^P(\d)$/i.exec(p)![1]) : 9);

/** Place items: by cited files, else by capability, else unplaced. Returns module → placements and the unplaced ids. */
export function place(items: Item[], b: BoundaryConfig): { placed: Map<string, { item: Item; by: "files" | "capability" }[]>; unplaced: Item[] } {
  const placed = new Map<string, { item: Item; by: "files" | "capability" }[]>();
  const unplaced: Item[] = [];
  const add = (m: string, item: Item, by: "files" | "capability") => void (placed.get(m) ?? placed.set(m, []).get(m)!).push({ item, by });
  for (const item of items) {
    const cited = item.proof ? [...new Set([item.what, item.proof].flatMap((t) => modulesCited(t, b.modules)))] : modulesCited(item.what, b.modules);
    if (cited.length) {
      for (const m of cited) add(m, item, "files");
      continue;
    }
    const byCap = item.capability ? Object.entries(b.capabilities ?? {}).filter(([m, caps]) => m in b.modules && caps.includes(item.capability!)).map(([m]) => m) : [];
    if (byCap.length) for (const m of byCap) add(m, item, "capability");
    else unplaced.push(item);
  }
  return { placed, unplaced };
}

/** Non-test TypeScript files per module (a file goes to the first module that claims it). */
async function filesByModule(root: string, b: BoundaryConfig): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(Object.keys(b.modules).map((m) => [m, []]));
  const seen = new Set<string>();
  for (const [m, p] of Object.entries(b.modules))
    for (const g of (Array.isArray(p) ? p : [p]))
      for await (const f of new Bun.Glob(g.endsWith("**") ? `${g}/*.{ts,tsx}` : g).scan({ cwd: root, onlyFiles: true })) {
        const file = normalize(f);
        if (seen.has(file) || file.includes("node_modules/") || /\.test\.tsx?$/.test(file) || !/\.tsx?$/.test(file) || moduleOf(file, b.modules) !== m) continue;
        seen.add(file);
        out.get(m)!.push(file);
      }
  return out;
}

/** Commits in the last CHURN_DAYS touching each module's files. */
export async function churnByModule(root: string, b: BoundaryConfig, days = CHURN_DAYS): Promise<Map<string, number>> {
  const churn = new Map<string, number>(Object.keys(b.modules).map((m) => [m, 0]));
  // The same few thousand files come in commit after commit: each is placed once.
  const placed = new Map<string, string | undefined>();
  const of = (f: string) => (placed.has(f) ? placed.get(f) : (placed.set(f, moduleOf(f, b.modules)), placed.get(f)));
  for (const files of (await touched(root, days)) ?? []) for (const m of new Set(files.map(of))) if (m) churn.set(m, churn.get(m)! + 1);
  return churn;
}

export function riskOf(d: Pick<Domain, "urgent" | "violations" | "churn" | "openDefects">): { risk: number; class: RiskClass } {
  const risk = Math.round((3 * d.urgent + 2 * d.violations + (d.churn * d.openDefects) / 10) * 10) / 10;
  return { risk, class: risk >= RISK_AT ? "risk" : risk >= WATCH_AT ? "watch" : "ok" };
}

/** `sized: false` leaves every domain's lines at 0: for one who shows only the ranking, since counting them opens every file. */
export async function domainReport(root: string, name: string, chosen: DomainReport["chosen"], b: BoundaryConfig, items: Item[], { sized = true } = {}): Promise<DomainReport> {
  // git's log takes longest, so it runs while the imports are judged.
  const churning = churnByModule(root, b);
  const open = items.filter((i) => (i.state === "open" || i.state === "active") && i.kind !== "initiative");
  const { placed, unplaced } = place(open, b);
  const result = await boundaryOnce(root, name, b);
  const fromViolations = new Map<string, number>();
  const edgeViolations = new Map<string, number>();
  for (const v of result.violations) {
    if (!v.includes(" -> ")) continue; // a file in no module is no domain's
    const [from, to] = v.split(" -> ") as [string, string];
    const a = moduleOf(from, b.modules);
    const c = moduleOf(to, b.modules);
    if (a) fromViolations.set(a, (fromViolations.get(a) ?? 0) + 1);
    if (a && c) edgeViolations.set(`${a}>${c}`, (edgeViolations.get(`${a}>${c}`) ?? 0) + 1);
  }
  const files = sized ? await filesByModule(root, b) : new Map<string, string[]>();
  const churn = await churning;
  const domains: Domain[] = Object.entries(b.modules).map(([module, p]) => {
    const here = (placed.get(module) ?? []).map(({ item, by }) => ({ id: item.id, pri: item.pri, defect: facetOf(item) === "defects", by }));
    here.sort((x, y) => PRI(x.pri) - PRI(y.pri) || x.id.localeCompare(y.id, undefined, { numeric: true }));
    const d = {
      module,
      globs: Array.isArray(p) ? p : [p],
      open: here,
      openDefects: here.filter((i) => i.defect).length,
      openOther: here.filter((i) => !i.defect).length,
      urgent: here.filter((i) => i.defect && PRI(i.pri) <= 1).length,
      violations: fromViolations.get(module) ?? 0,
      churn: churn.get(module) ?? 0,
      lines: (files.get(module) ?? []).reduce((n, f) => n + readFileSync(join(root, f), "utf8").replace(/\n$/, "").split("\n").length, 0),
    };
    return { ...d, ...riskOf(d) };
  });
  domains.sort((x, y) => y.risk - x.risk || y.violations - x.violations || x.module.localeCompare(y.module));
  const edges: DomainEdge[] = [];
  for (const [from, tos] of Object.entries(b.allow ?? {}))
    for (const to of tos) edges.push({ from, to, allowed: true, violations: edgeViolations.get(`${from}>${to}`) ?? 0 });
  for (const [k, n] of edgeViolations) {
    const [from, to] = k.split(">") as [string, string];
    if (!edges.some((e) => e.from === from && e.to === to)) edges.push({ from, to, allowed: false, violations: n });
  }
  return { boundary: name, chosen, formula: RISK_FORMULA, thresholds: { watch: WATCH_AT, risk: RISK_AT }, churnDays: CHURN_DAYS, domains, edges, openItems: open.length, unplaced: unplaced.map((i) => i.id) };
}

/** The line `hs news` reuses: the riskiest domain and why. */
export function riskiestLine(r: DomainReport): string {
  const top = r.domains[0];
  if (!top) return "no domains";
  const why = [
    top.urgent ? `${top.urgent} open P0/P1 defect${top.urgent === 1 ? "" : "s"}` : "",
    top.violations ? `${top.violations} boundary violation${top.violations === 1 ? "" : "s"}` : "",
    top.churn && top.openDefects ? `${top.churn} commits in ${r.churnDays} days over ${top.openDefects} open defect${top.openDefects === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return `most pressed domain: ${top.module}, pressure ${top.risk} (${top.class})${why.length ? `: ${why.join(", ")}` : ""}`;
}

export function renderDomains(r: DomainReport, place: string): string {
  const w = Math.max(6, ...r.domains.map((d) => d.module.length));
  const out = [
    `DOMAINS all  ${place} · boundary ${r.boundary}${r.chosen === "named" ? "" : " (the first with allow edges)"} · ${r.domains.length} modules, ${r.openItems} open items, ${r.unplaced.length} unplaced`,
    `  ${r.formula}   [${r.thresholds.watch} watch, ${r.thresholds.risk} risk; churn = commits in ${r.churnDays} days]`,
    "",
    `  ${"domain".padEnd(w)}  class  pressure   open  defects  P0/P1  other  viol  churn   lines`,
  ];
  for (const d of r.domains)
    out.push(`  ${d.module.padEnd(w)}  ${d.class.padEnd(5)}  ${String(d.risk).padStart(8)}  ${String(d.open.length).padStart(5)}  ${String(d.openDefects).padStart(7)}  ${String(d.urgent).padStart(5)}  ${String(d.openOther).padStart(5)}  ${String(d.violations).padStart(4)}  ${String(d.churn).padStart(5)}  ${String(d.lines).padStart(6)}`);
  out.push("", `  ${riskiestLine(r)}`);
  return out.join("\n");
}

const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
const openOf = (d: Domain) => [
  d.open.length ? `${d.open.length} open` : "nothing open",
  ...(d.urgent ? [counted(d.urgent, "P0/P1 defect")] : []),
  ...(d.violations ? [counted(d.violations, "forbidden import")] : []),
];

/** The domains and their open work, most pressed first (NS-749); the table and how it ranks are behind `all`. */
export function domainsFrame(r: DomainReport, about: string): Frame {
  // `listed` says how many of a list show and what has the rest; its names become the aspects.
  const names = listed(r.domains, (d) => d.module, "domains all");
  const shown = r.domains.filter((d) => names.includes(d.module));
  return {
    name: "DOMAINS",
    about: `${about} · ${counted(r.domains.length, "part")} of boundary ${r.boundary} · ${counted(r.openItems, "open item")}`,
    aspects: shown.map((d) => ({ name: d.module, value: [...openOf(d), ...(d.class === "ok" ? [] : [d.class === "risk" ? "at risk" : "to watch"])] })),
    after: [
      ...names.filter((n) => n.startsWith("…")),
      ...(r.unplaced.length ? [`Placed in none of them: ${counted(r.unplaced.length, "open item")}`] : []),
      "The ranking and how it is worked out: hs domains all",
    ],
  };
}

/** One domain by its name: its open items, and what else is counted for it. */
export function domainFrame(r: DomainReport, d: Domain, items: Item[]): Frame {
  const what = new Map(items.map((i) => [i.id, i.what]));
  return {
    name: "DOMAINS",
    about: `${d.module} · ${d.globs.join(" ")}`,
    lede: [[...openOf(d), `${counted(d.churn, "commit")} in ${r.churnDays} days`, counted(d.lines, "line")].join(" · "), ...listed(d.open, (i) => `${i.id}  ${i.pri}  ${clause(what.get(i.id) ?? "", 60)}`, "domains all --json")],
    aspects: [],
  };
}

const nodeId = (m: string) => `m_${m.replace(/[^A-Za-z0-9_]/g, "_")}`;

/** Mermaid: a node per module (label: counts), a class per risk class, allowed edges as arrows, violated edges red and thick. */
export function renderMermaid(r: DomainReport): string {
  const out = ["flowchart LR"];
  for (const d of r.domains) out.push(`  ${nodeId(d.module)}["${d.module.replace(/"/g, "'")}<br/>${d.open.length} open, ${d.urgent} P0/P1 defects, ${d.violations} violations"]:::${d.class}`);
  out.push("  classDef ok fill:#e6f4ea,stroke:#2e7d32,color:#1b3a1f", "  classDef watch fill:#fff4d6,stroke:#b58900,color:#4a3800", "  classDef risk fill:#fde2e2,stroke:#c62828,color:#5a0f0f");
  const bad: number[] = [];
  r.edges.forEach((e, i) => {
    out.push(e.violations ? `  ${nodeId(e.from)} -->|"${e.violations} violation${e.violations === 1 ? "" : "s"}"| ${nodeId(e.to)}` : `  ${nodeId(e.from)} --> ${nodeId(e.to)}`);
    if (e.violations) bad.push(i);
  });
  if (bad.length) out.push(`  linkStyle ${bad.join(",")} stroke:#d00,stroke-width:3px,color:#d00`);
  return out.join("\n");
}
