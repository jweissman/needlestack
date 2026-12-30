// hs news (NS-434, ways of working section 6): at most eight lines, most important first, each computed from evidence.
// A section with nothing to say is omitted; one that should have evidence and has none says `unknown`.
// The mission line also heads stats, attention, health and publish when missions are configured (missionHead).

import type { HaystackConfig } from "../../../packages/protocol/src/config.ts";
import type { RunContext } from "./run-context.ts";
import { clause, type Aspect, type Frame } from "./frame.ts";
import { describe, judgeAll, type ReadingLike, type SprintLike } from "./initiatives.ts";
import { missionParts } from "./missions.ts";
import type { Item } from "./register.ts";

export const NEWS_MAX = 8;

export interface News {
  mission?: { line: string; view: import("./missions.ts").MissionView | null };
  riskiest?: { line: string };
  initiatives?: { line: string; declared: number; met: string[]; missed: string[]; unknown: string[] };
  landed?: { line: string; count: number; closed: string[]; since: string };
  /** Where hs landed nothing in that time: what reached the trunk, whoever landed it (NS-807). at_least: more may have been closed. */
  moved?: { line: string; commits: number; named: number; closed: number; ids: string[]; at_least: boolean; since: string };
  decision?: { line: string; count: number; ids: string[]; first?: { id: string; what: string } };
  /** Urgent work on hold: it waits for an event or a date, not for a ruling. */
  held?: { count: number; first: { id: string; what: string } };
  /** Notes left here from other clones that nobody has triaged, the newest first. */
  messages?: { line: string; count: number; latest: { from: string; at: string; text: string } };
  trunk?: { line: string; status: string };
  /** Register files that could not be read: what is said of items is of the rest. */
  partial?: { source: string; why: string; restore: string }[];
  lines: string[];
}

/** The mission for the head of another report: null when missions are not configured, or no single mission is active. */
export async function missionHead(ctx: RunContext, items?: Item[]): Promise<import("./missions.ts").MissionView | null> {
  if (!ctx.config.missions) return null;
  try {
    const M = await import("./missions.ts");
    const all = items ?? (await (await import("./register.ts")).readRegister(ctx.root, ctx.config.register)).items;
    return (await M.missionReport(ctx, all)).mission;
  } catch {
    return null;
  }
}

const PRI = (p?: string) => (/^P(\d)$/i.exec(p ?? "")?.[1] ? Number(/^P(\d)$/i.exec(p!)![1]) : 9);
const cut = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Work on hold that is urgent: it waits for an event or a date, not for a ruling, so it is said beside the questions and never among them (NS-757). */
export const heldUrgent = (items: Item[]) => items.filter((i) => i.kind !== "initiative" && i.state === "held" && PRI(i.pri) <= 1);

/**
 * The standing deltas (NS-437), judged over the running sprint the way sprint close judges them: how many are met,
 * missed and unknown, and the words for the first one that is not met. Undefined when none are declared.
 */
export function initiativesOf(
  config: HaystackConfig,
  sprint: SprintLike | undefined,
  rs: ReadingLike[],
): { line: string; declared: number; met: string[]; missed: string[]; unknown: string[] } | undefined {
  const names = Object.keys(config.initiative ?? {});
  if (!names.length) return undefined;
  if (!sprint) return { declared: names.length, met: [], missed: [], unknown: names, line: `initiatives: ${names.length} declared; no sprint is running, so none is judged (hs sprint plan --apply starts one)` };
  const js = judgeAll(config, sprint, rs);
  const by = (v: string) => js.filter((j) => j.verdict === v).map((j) => j.initiative);
  const [met, missed, unknown] = [by("met"), by("missed"), by("unknown")];
  const first = js.find((j) => j.verdict === "missed") ?? js.find((j) => j.verdict === "unknown");
  const counts = [`${met.length} met`, missed.length && `${missed.length} missed`, unknown.length && `${unknown.length} unknown`].filter(Boolean).join(", ");
  return { declared: names.length, met, missed, unknown, line: `initiatives in ${sprint.id} so far: ${counts}${first ? `; ${cut(describe(first), 110)}` : ""}` };
}

export async function gatherNews(ctx: RunContext, o: { since?: Date; label?: string; now?: Date } = {}): Promise<News> {
  const now = o.now ?? new Date();
  const since = o.since ?? new Date(now.getTime() - 86_400_000);
  const { readRegister } = await import("./register.ts");
  const { items, partial } = await readRegister(ctx.root, ctx.config.register);
  const news: News = { lines: [], ...(partial.length ? { partial } : {}) };

  if (ctx.config.missions) {
    const m = await missionHead(ctx, items);
    news.mission = m ? { line: m.line, view: m } : { line: "mission: unknown (no single active mission)", view: null };
  }

  const D = await import("./domains.ts");
  const all = ctx.config.boundary ?? {};
  const pick = D.pickBoundary(all, undefined);
  if (pick) news.riskiest = { line: D.riskiestLine(await D.domainReport(ctx.root, pick.name, pick.chosen, all[pick.name]!, items, { sized: false })) };

  const { currentSprint, readSprints } = await import("./sprint.ts");
  const { readings } = await import("./measure.ts");
  const running = Object.keys(ctx.config.initiative ?? {}).length
    ? (currentSprint(ctx.root, ctx.config) ?? readSprints(ctx.root, ctx.config).filter((x) => !x.closed).at(-1))
    : undefined;
  const ini = initiativesOf(ctx.config, running, running ? readings(ctx.root) : []);
  if (ini) news.initiatives = ini;

  const { landingHistory } = await import("./landing-history.ts");
  const { closedOf } = await import("./landing-record.ts");
  const landed = (await landingHistory(ctx.root, since)).filter((l) => l.status === "landed");
  const closed = [...new Set(landed.flatMap((l) => closedOf(l)))];
  const label = o.label ?? "the last day";
  if (landed.length) news.landed = { count: landed.length, closed, since: since.toISOString(), line: `landed ${label}: ${landed.length} landing${landed.length === 1 ? "" : "s"}, ${closed.length} item${closed.length === 1 ? "" : "s"} closed${closed.length ? ` (${closed.slice(0, 6).join(", ")}${closed.length > 6 ? ", …" : ""})` : ""}` };

  else {
    const row = (await (await import("./asking.ts")).askPlan(ctx, "moved", { since: since.toISOString() }))?.since.rows[0];
    if (row?.commits) {
      const moved = { commits: row.commits, named: row.named, closed: row.closed, ids: JSON.parse(row.ids) as string[], at_least: !row.exact, since: since.toISOString() };
      news.moved = { ...moved, line: `landed ${label}: ${movedParts(moved).join(", ")}` };
    }
  }

  const qs = await (await import("./decide.ts")).awaiting(ctx.root, ctx.config.register, items);
  const held = heldUrgent(items);
  const first = qs[0] && { id: qs[0].kind === "item" ? qs[0].where : qs[0].id, what: qs[0].question };
  if (held.length) news.held = { count: held.length, first: { id: held[0]!.id, what: held[0]!.what } };
  if (qs.length || held.length)
    news.decision = { count: qs.length, ids: qs.map((q) => q.where), ...(first ? { first } : {}), line: [qs.length ? `needs a ruling: ${qs.length}; first ${first!.id} ${cut(first!.what)} (hs decide)` : "", held.length ? `held P0/P1: ${held.length}; first ${held[0]!.id} ${cut(held[0]!.what)}` : ""].filter(Boolean).join(" · ") };

  const { readNotes } = await import("./notes.ts");
  const { senderOf } = await import("./neighbours.ts");
  const left = (await readNotes(ctx.root, ctx.config.register)).filter((n) => !n.triaged && senderOf(n)).sort((a, b) => b.at.localeCompare(a.at));
  if (left[0]) {
    const latest = { from: senderOf(left[0])!, at: left[0].at, text: left[0].text };
    news.messages = { count: left.length, latest, line: `messages: ${left.length}; latest from ${latest.from}: ${cut(latest.text)} (hs notes)` };
  }

  const trunk = ctx.config.landing?.trunk_status;
  if (typeof trunk === "string" && trunk.trim()) news.trunk = { status: trunk, line: `trunk: ${trunk}` };

  news.lines = [news.mission, news.riskiest, news.initiatives, news.landed, news.moved, news.decision, news.messages, news.trunk].filter((s): s is { line: string } => !!s).map((s) => s.line).slice(0, NEWS_MAX);
  return news;
}

const n_ = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** What reached the trunk, in words. Nothing seen closed, by a history that may not hold it, is not said as none. */
const movedParts = (m: Omit<NonNullable<News["moved"]>, "line">): string[] => [
  n_(m.commits, "commit"), ...(m.named ? [`${n_(m.named, "item")} named`] : []),
  ...(m.closed || !m.at_least ? [`${m.at_least ? "at least " : ""}${n_(m.closed, "item")} closed${m.ids.length ? `: ${m.ids.join(" ")}${m.closed > m.ids.length ? " …" : ""}` : ""}`] : []),
];

/** hs news for a person: only what moved or waits. A part that is as it should be is left out. */
export function newsFrame(n: News, about: string): Frame {
  const aspects: Aspect[] = [];
  const add = (name: string, value: string | string[]) => aspects.push({ name, value });
  if (n.mission) add("mission", n.mission.view ? missionParts(n.mission.view) : "unknown: no single active mission");
  if (n.landed) add("landed", [`${n.landed.count} landing${n.landed.count === 1 ? "" : "s"}`, `${n.landed.closed.length} item${n.landed.closed.length === 1 ? "" : "s"} closed`]);
  if (n.moved) add("landed", movedParts(n.moved));
  if (n.decision?.first) add("ruling", `${n.decision.count} wait${n.decision.count === 1 ? "s" : ""}; first ${n.decision.first.id} ${clause(n.decision.first.what, 80)}`);
  if (n.held) add("held", `${n.held.count} urgent, set aside on purpose; first ${n.held.first.id} ${clause(n.held.first.what, 80)}`);
  if (n.messages) add("messages", [`${n.messages.count} left by other clones`, `latest from ${n.messages.latest.from}: ${clause(n.messages.latest.text, 80)}`]);
  if (n.riskiest && !/\(ok\)/.test(n.riskiest.line)) add("domains", n.riskiest.line.replace(/^most pressed domain: ([^,]+), pressure [\d.]+ \(\w+\)/, "the most pressed is $1"));
  if (n.initiatives) add("initiatives", n.initiatives.line.replace(/^initiatives:? /, ""));
  if (n.trunk) add("trunk", n.trunk.status);
  return { name: "NEWS", about: `${about}${aspects.length ? "" : ": nothing moved and nothing waits"}`, aspects };
}
