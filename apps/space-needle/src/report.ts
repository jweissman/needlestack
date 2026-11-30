// needle report: a short brief over a window — what shipped, what agents did
// and cost, how the measures moved, where the plan stands, what to watch.
// Everything is sourced from Haystack observations (stats, recon) and the
// store; an optional pilot summary is labelled as inference.

import type { Stats } from "../../../packages/haystack/src/stats.ts";
import type { Recon } from "../../../packages/haystack/src/recon.ts";
import { observe, type Coordinator } from "./coordinator.ts";
import { orient } from "./orient.ts";

export interface Report {
  window: { days: number; from: string; to: string };
  project: Stats["project"] & { id: string };
  shipped: { closed: { id: string; what: string; at: string }[]; commits: number; agent_commits: number };
  agents: {
    jobs: number; applied: number; failed: number; rejected: number; cancelled: number; awaiting_review: number;
    cost_usd: number; minutes: number; by_agent: Record<string, number>;
  };
  movement: { name: string; kind: "ratchet" | "measure"; now?: number; first?: number; trend?: string; unit?: string }[];
  plan: { initiatives: Stats["initiatives"]; decisions: Stats["decisions"]; next: Stats["next"] };
  watch: { hotspots: Recon["hotspots"]; test_ratio: number; markers: number; stale: Stats["flow"]["stale_open"]; faults: string[] };
  attention: string[];
  sessions: { active: number; names: string[] };
  summary?: { by: string; text: string };
}

export async function buildReport(c: Coordinator, days = 7, now = new Date()): Promise<Report> {
  const from = new Date(now.getTime() - days * 86_400_000).toISOString();
  const stats = (await observe(c, "stats", { days: String(days) })).outputs as unknown as Stats;
  const recon = (await observe(c, "recon", { days: String(days) })).outputs as unknown as Recon;

  const jobs = c.store.jobs(500).filter((j) => j.kind === "agent" && j.created_at >= from);
  const has = (id: number, kind: string) => c.store.traceOf(id).some((t) => t.kind === kind);
  let cost = 0;
  let ms = 0;
  const byAgent: Record<string, number> = {};
  for (const j of jobs) {
    byAgent[j.pilot ?? "?"] = (byAgent[j.pilot ?? "?"] ?? 0) + 1;
    const run = c.store.runs({ jobId: j.id, limit: 50 }).find((r) => r.capability.startsWith("agent:"));
    if (!run) continue;
    cost += Number((run.receipt.outputs as { cost_usd?: number }).cost_usd ?? 0);
    ms += Date.parse(run.finished_at) - Date.parse(run.started_at);
  }
  const sessions = c.store.sessions().filter((s) => s.active);

  return {
    window: { days, from, to: now.toISOString() },
    project: { ...stats.project, id: c.config.repository.id },
    shipped: {
      closed: stats.flow.closed.map((e) => ({ id: e.id, what: e.what, at: e.at })).reverse(),
      commits: recon.authorship.commits,
      agent_commits: recon.authorship.agent,
    },
    agents: {
      jobs: jobs.length,
      applied: jobs.filter((j) => has(j.id, "apply")).length,
      failed: jobs.filter((j) => j.status === "failed").length,
      rejected: jobs.filter((j) => has(j.id, "reject")).length,
      cancelled: jobs.filter((j) => j.status === "cancelled").length,
      awaiting_review: c.store.awaitingReview().length,
      cost_usd: +cost.toFixed(2),
      minutes: Math.round(ms / 60_000),
      by_agent: byAgent,
    },
    movement: [
      ...stats.ratchets.map((r) => ({ name: r.name, kind: "ratchet" as const, now: r.reading, first: r.baseline })),
      ...stats.measures.map((m) => ({ name: m.name, kind: "measure" as const, now: m.value, first: m.first, trend: m.trend, unit: m.unit })),
    ],
    plan: { initiatives: stats.initiatives, decisions: stats.decisions, next: stats.next },
    watch: {
      hotspots: recon.hotspots.slice(0, 5),
      test_ratio: recon.tests.ratio,
      markers: recon.markers.todo + recon.markers.fixme,
      stale: stats.flow.stale_open,
      faults: stats.register.faults,
    },
    attention: orient(c, now).attention.map((a) => a.text.split("\n")[0]!).slice(0, 6),
    sessions: { active: sessions.length, names: sessions.map((s) => s.name) },
  };
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const bar = (done: number, total: number) => (total ? "█".repeat(Math.round((done / total) * 10)).padEnd(10, "·") : "··········");

export function renderReport(r: Report): string {
  const out: string[] = [];
  const p = r.project;
  out.push(`${p.id} · last ${r.window.days}d (${r.window.from.slice(0, 10)} → ${r.window.to.slice(0, 10)}) · ${p.branch ?? "?"} @ ${p.head ?? "?"}`, "");

  const s = r.shipped;
  out.push(`SHIPPED     ${s.closed.length} item${s.closed.length === 1 ? "" : "s"} closed · ${s.commits} commits (${s.agent_commits} by agents through needle)`);
  for (const c of s.closed.slice(0, 6)) out.push(`  ✓ ${c.id.padEnd(7)} ${cut(c.what, 84)}`);
  if (s.closed.length > 6) out.push(`  … and ${s.closed.length - 6} more`);

  const a = r.agents;
  const who = Object.entries(a.by_agent).map(([k, v]) => `${k} ${v}`).join(", ");
  out.push(
    "",
    `AGENTS      ${a.jobs} job${a.jobs === 1 ? "" : "s"}: ${a.applied} applied · ${a.failed} failed · ${a.rejected} rejected · ${a.awaiting_review} awaiting review · $${a.cost_usd} · ${a.minutes} min${who ? ` (${who})` : ""}`,
  );
  if (r.sessions.active) out.push(`  now: ${r.sessions.active} active session(s): ${r.sessions.names.slice(0, 4).join(", ")}`);

  if (r.movement.length) {
    out.push("", "MOVEMENT");
    for (const m of r.movement) {
      const moved = m.now !== undefined && m.first !== undefined && m.now !== m.first;
      const delta = moved ? ` (${m.now! > m.first! ? "+" : ""}${+(m.now! - m.first!).toFixed(2)} ${m.kind === "ratchet" ? "vs baseline" : "in window"})` : "";
      out.push(`  ${m.kind.padEnd(8)} ${m.name.padEnd(16)} ${String(m.now ?? "—").padStart(7)} ${(m.unit ?? "").padEnd(6)} ${m.trend ?? ""}${delta}`);
    }
  }

  out.push("", "PLAN");
  for (const i of r.plan.initiatives.filter((i) => i.state !== "closed").slice(0, 7))
    out.push(`  ${i.id.padEnd(5)} ${bar(i.closed, i.total)} ${`${i.closed}/${i.total}`.padEnd(6)} ${cut(i.what, 64)}`);
  if (r.plan.decisions.waiting)
    out.push(`  ${r.plan.decisions.waiting} decision(s) waiting on a person (${r.plan.decisions.ids.join(" ")}) hold ${r.plan.decisions.unblock} items of work`);
  out.push(`  next: ${r.plan.next.slice(0, 3).map((n) => `${n.id} (${n.for})`).join(" · ")}`);

  out.push("", "WATCH");
  if (r.watch.hotspots.length) out.push(`  hotspots   ${r.watch.hotspots.map((h) => `${h.path} ×${h.commits}`).join(" · ")}`);
  out.push(`  tests      ${r.watch.test_ratio} test files per source file · ${r.watch.markers} TODO/FIXME markers`);
  if (r.watch.stale.length) out.push(`  stale      ${r.watch.stale.map((x) => `${x.id} (${x.days_since_change}d)`).join(" · ")}`);
  for (const f of r.watch.faults.slice(0, 3)) out.push(`  ✗ ${f}`);

  if (r.attention.length) {
    out.push("", "ATTENTION");
    for (const t of r.attention) out.push(`  ${cut(t, 110)}`);
  }
  if (r.summary) out.push("", `SUMMARY     by ${r.summary.by}; inference over the data above`, ...r.summary.text.split("\n").map((l) => `  ${l}`));
  return out.join("\n");
}

/** Puts a report on the postbox shelf as needle/<project>/report. */
export async function publishReport(r: Report, text: string): Promise<string> {
  const { publish } = await import("../../../packages/pals/src/postbox.ts");
  const fence = "`".repeat(3);
  return publish(
    {
      publisher: "needle",
      topic: `${r.project.id.replace(/[^A-Za-z0-9._/-]/g, "-")}/report`,
      title: `${r.project.id}: the last ${r.window.days} day(s)`,
      summary: [
        `${r.shipped.closed.length} item(s) closed, ${r.agents.jobs} agent job(s) (${r.agents.applied} applied, ${r.agents.cost_usd} USD).`,
        r.plan.decisions.waiting ? `${r.plan.decisions.waiting} decision(s) wait on a person.` : "",
        r.agents.awaiting_review ? `${r.agents.awaiting_review} patch(es) await review.` : "",
      ].filter(Boolean).join(" "),
      highlights: [...r.shipped.closed.slice(0, 3).map((c) => `closed ${c.id}: ${c.what}`), ...r.attention.slice(0, 3)],
      data: r,
    },
    `${fence}text\n${text}\n${fence}\n`,
  );
}
