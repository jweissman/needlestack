// hs news (NS-434, ways of working section 6): at most eight lines, most important first, each computed from evidence.
// A section with nothing to say is omitted; one that should have evidence and has none says `unknown`.
// The mission line also heads stats, attention, health and publish when missions are configured (missionHead).

import type { RunContext } from "./execute.ts";
import type { Item } from "./register.ts";

export const NEWS_MAX = 8;

export interface News {
  mission?: { line: string; view: unknown };
  riskiest?: { line: string };
  initiatives?: { line: string; declared: number };
  landed?: { line: string; count: number; closed: string[]; since: string };
  decision?: { line: string; count: number; first?: { id: string; what: string } };
  trunk?: { line: string; status: string };
  lines: string[];
}

/** The mission for the head of another report: null when missions are not configured, or no single mission is active. */
export async function missionHead(ctx: RunContext, items?: Item[]): Promise<import("./missions.ts").MissionView | null> {
  if (!ctx.config.missions) return null;
  try {
    const M = await import("./missions.ts");
    const all = items ?? (await (await import("./register.ts")).readRegister(ctx.root, ctx.config.register)).items;
    return (await M.missionReport({ ...ctx, run: false } as RunContext, all)).mission;
  } catch {
    return null;
  }
}

const PRI = (p?: string) => (/^P(\d)$/i.exec(p ?? "")?.[1] ? Number(/^P(\d)$/i.exec(p!)![1]) : 9);
const cut = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Pure: open work a human owns, and held P0/P1 work; the first by priority then id. */
export function decisionsOf(items: Item[]): { count: number; first?: { id: string; what: string }; human: number; held: number } {
  const work = items.filter((i) => i.kind !== "initiative");
  const human = work.filter((i) => (i.state === "open" || i.state === "active") && i.owner === "human");
  const held = work.filter((i) => i.state === "held" && PRI(i.pri) <= 1);
  const all = [...new Map([...human, ...held].map((i) => [i.id, i])).values()].sort((a, b) => PRI(a.pri) - PRI(b.pri) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  return { count: all.length, ...(all[0] ? { first: { id: all[0].id, what: all[0].what } } : {}), human: human.length, held: held.length };
}

/** The seam for NS-437: `[initiative.*]` tables, when the config has them. Missed ones are not judged until that item says how. */
export function initiativesOf(config: unknown): { line: string; declared: number } | undefined {
  const t = (config as { initiative?: unknown }).initiative;
  const names = t && typeof t === "object" ? Object.keys(t) : [];
  if (!names.length) return undefined;
  return { declared: names.length, line: `initiatives: ${names.length} declared (${names.slice(0, 3).join(", ")}${names.length > 3 ? ", …" : ""}); missed: unknown, not judged yet` };
}

export async function gatherNews(ctx: RunContext, o: { since?: Date; label?: string; now?: Date } = {}): Promise<News> {
  const now = o.now ?? new Date();
  const since = o.since ?? new Date(now.getTime() - 86_400_000);
  const { readRegister } = await import("./register.ts");
  const { items } = await readRegister(ctx.root, ctx.config.register);
  const news: News = { lines: [] };

  if (ctx.config.missions) {
    const m = await missionHead(ctx, items);
    news.mission = m ? { line: m.line, view: m } : { line: "mission: unknown (no single active mission)", view: null };
  }

  const D = await import("./domains.ts");
  const all = ctx.config.boundary ?? {};
  const pick = D.pickBoundary(all, undefined);
  if (pick) news.riskiest = { line: D.riskiestLine(await D.domainReport(ctx.root, pick.name, pick.chosen, all[pick.name]!, items)) };

  const ini = initiativesOf(ctx.config);
  if (ini) news.initiatives = ini;

  const { landingHistory } = await import("./landing-history.ts");
  const { closedOf } = await import("./land.ts");
  const landed = (await landingHistory(ctx.root, since)).filter((l) => l.status === "landed");
  const closed = [...new Set(landed.flatMap((l) => closedOf(l)))];
  const label = o.label ?? "the last day";
  if (landed.length) news.landed = { count: landed.length, closed, since: since.toISOString(), line: `landed ${label}: ${landed.length} landing${landed.length === 1 ? "" : "s"}, ${closed.length} item${closed.length === 1 ? "" : "s"} closed${closed.length ? ` (${closed.slice(0, 6).join(", ")}${closed.length > 6 ? ", …" : ""})` : ""}` };

  const d = decisionsOf(items);
  if (d.count) news.decision = { count: d.count, ...(d.first ? { first: d.first } : {}), line: `needs a decision: ${d.count} (${d.human} owned by a human, ${d.held} held P0/P1); first ${d.first!.id} ${cut(d.first!.what)}` };

  const trunk = (ctx.config as { landing?: { trunk_status?: unknown } }).landing?.trunk_status;
  if (typeof trunk === "string" && trunk.trim()) news.trunk = { status: trunk, line: `trunk: ${trunk}` };

  news.lines = [news.mission, news.riskiest, news.initiatives, news.landed, news.decision, news.trunk].filter((s): s is { line: string } => !!s).map((s) => s.line).slice(0, NEWS_MAX);
  return news;
}
