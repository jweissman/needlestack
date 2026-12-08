// The dashboard's data: one snapshot, gathered over one runner connection and
// cached briefly. Everything the page shows comes from here, already shaped
// for display — the page does no arithmetic.

import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { AtlasView } from "../../haystack/src/atlas.ts";
import type { Punch } from "../../haystack/src/punchlist.ts";
import type { Stats } from "../../haystack/src/stats.ts";
import type { Role } from "./agents.ts";
import { agentResult, observeMany, type Coordinator } from "./coordinator.ts";
import { orient } from "./orient.ts";

export interface Tile {
  key: string;
  label: string;
  value: string;
  note?: string;
  series?: number[];
  tone?: "good" | "warn" | "bad";
}

export interface Dashboard {
  at: string;
  project: { id: string; branch: string | null; head: string | null; dirty: number };
  headline: string[];
  tiles: Tile[];
  atlas: {
    label: string; title: string; emoji?: string; closed: number; items: number; open: number; defects: number; wanted: number; urgent: number;
    sections: { label: string; path: string; title: string; emoji?: string; closed: number; items: number; open: number; defects: number; wanted: number; urgent: number;
      entries: { id: string; what: string; state: string; pri: string; kind: string; capability?: string }[] }[];
  }[];
  agents: { name: string; emoji: string; profile: string; role: Role; working: boolean; job?: { id: number; subject: string | null; doing: string | null } }[];
  review: { job: number; subject: string | null; agent: { name: string; emoji: string } | null; summary: string | null; stat: string; gates: { name: string; status: string }[] }[];
  actions: { capability: string; label: string; running: number | null; last: { status: string; at: string } | null }[];
  defects: { id: string; what: string; pri: string; where: string | null; score: number }[];
  next: { id: string; what: string; for: string }[];
  activity: { text: string; at: string; tone?: "good" | "bad" }[];
  room: { id: number; at: string; author: string; body: string; subject: string | null }[];
}

const LABELS: Record<string, string> = { "repo:test": "Tests", "repo:check": "Typecheck", "repo:live": "Live pilot", verify: "Verify", measure: "Measure", publish: "Publish" };

let cache: { at: number; key: string; data: Dashboard } | null = null;

/** Forget the cached snapshot (after a job changes, a run starts, a message arrives). */
export function invalidate() {
  cache = null;
}

export async function dashboard(c: Coordinator, maxAgeMs = 10_000): Promise<Dashboard> {
  if (cache && Date.now() - cache.at < maxAgeMs && cache.key === c.root) return cache.data;
  const obs = await observeMany(c, [{ capability: "stats" }, { capability: "atlas" }, { capability: "punchlist" }]);
  const stats = obs.stats!.outputs as unknown as Stats;
  const atlas = obs.atlas!.outputs as unknown as AtlasView;
  const punch = ((obs.punchlist!.outputs as { punchlist?: Punch[] }).punchlist ?? []) as Punch[];
  const o = orient(c);

  const open = stats.register.total - (stats.register.by_state.closed ?? 0);
  const openDefects = punch.length;
  const p0 = punch.filter((p) => /^P0$/i.test(p.item.pri)).length;
  const p1 = punch.filter((p) => /^P1$/i.test(p.item.pri)).length;
  const tests = summed(stats.ratchets, "tests");
  const typeErrors = summed(stats.ratchets, "type_errors");
  const verify = stats.gates.find((g) => g.capability === "verify");
  const working = c.store.agents().filter((a) => a.role === "agent" && a.status === "working");
  const review = c.store.awaitingReview();

  const tiles: Tile[] = [
    { key: "open", label: "Open", value: String(open), note: `${stats.flow.closed.length} closed this week`, series: stats.open_series.map((s) => s.value) },
    { key: "defects", label: "Defects and friction", value: String(openDefects), note: p0 ? `${p0} P0` : p1 ? `${p1} P1` : openDefects ? "none urgent" : "", tone: p0 ? "bad" : p1 ? "warn" : "good" },
    ...(tests ? [{ key: "tests", label: "Tests", value: String(tests.reading ?? "—"), note: tests.baseline !== undefined ? `floor ${tests.baseline}` : undefined, series: tests.values } as Tile] : []),
    ...(typeErrors ? [{ key: "types", label: "Type errors", value: String(typeErrors.reading ?? "—"), tone: (typeErrors.reading ?? 0) > 0 ? "bad" : "good", series: typeErrors.values } as Tile] : []),
    { key: "health", label: "Verify", value: verify ? (verify.status === "passed" ? "Passing" : "Failing") : "—", note: verify ? (verify.behind_head ? "not at HEAD" : `at ${verify.revision}`) : "not run yet", tone: verify ? (verify.status === "passed" ? "good" : "bad") : undefined },
    { key: "agents", label: "Agents", value: String(working.length), note: review.length ? `${review.length} to review` : working.length ? "working" : "idle", tone: review.length ? "warn" : undefined },
    { key: "decisions", label: "Decisions", value: String(stats.decisions.waiting), note: stats.decisions.waiting ? `holding ${stats.decisions.unblock}` : "", tone: stats.decisions.waiting ? "warn" : undefined },
    ...stats.measures.filter((m) => m.value !== undefined).map((m) => ({ key: `measure:${m.name}`, label: m.name.replace(/_/g, " "), value: m.value!.toLocaleString(), note: m.unit, series: m.values })),
  ];

  const roll = (r: { closed: number; items: number; open: number; defects: number; wanted: number; urgent: number }) => ({ closed: r.closed, items: r.items, open: r.open, defects: r.defects, wanted: r.wanted, urgent: r.urgent });
  type Node = AtlasView["nodes"][number];
  const itemsUnder = (n: Node): Dashboard["atlas"][number]["sections"][number]["entries"] => [
    ...n.capabilities.flatMap((cap) => cap.items.map((i) => ({ id: i.id, what: i.what, state: i.state, pri: i.pri, kind: i.kind, capability: i.capability }))),
    ...n.children.flatMap(itemsUnder),
  ];
  const atlasRows = atlas.nodes.map((a) => ({
    label: a.label, title: a.title, emoji: a.emoji, ...roll(a.rollup),
    sections: a.children.map((s) => ({ label: s.label, path: s.path, title: s.title, emoji: s.emoji, ...roll(s.rollup), entries: itemsUnder(s) })),
  }));

  const supports = Object.keys((await readHaystackConfig(c.root).catch(() => ({ support: {} }))).support ?? {}).map((n) => `repo:${n}`);
  const running = c.store.jobs(50).filter((j) => j.kind === "run" && (j.status === "running" || j.status === "queued"));
  const actions = [...supports, "verify", "measure"].map((capability) => {
    const last = c.store.runs({ capability, limit: 5 }).find((r) => r.origin !== "agent");
    const run = running.find((j) => j.goal === `run ${capability}`);
    return { capability, label: LABELS[capability] ?? capability.replace(/^repo:/, "").replace(/^./, (ch) => ch.toUpperCase()), running: run?.id ?? null, last: last ? { status: last.status, at: last.finished_at } : null };
  });

  const data: Dashboard = {
    at: new Date().toISOString(),
    project: { id: c.config.repository.id, branch: stats.project.branch, head: stats.project.head, dirty: stats.project.dirty },
    headline: o.headline,
    tiles,
    atlas: atlasRows,
    agents: c.store.agents().map((a) => {
      const job = a.job_id ? c.store.job(a.job_id) : null;
      return { name: a.name, emoji: a.emoji, profile: a.profile, role: a.role, working: a.status === "working", job: job ? { id: job.id, subject: job.subject, doing: c.store.latestEvent(job.id)?.message?.split("\n")[0] ?? null } : undefined };
    }),
    review: review.map((j) => {
      const r = agentResult(c, j.id);
      const agent = c.store.agent(j.agent_id);
      return { job: j.id, subject: j.subject, agent: agent ? { name: agent.name, emoji: agent.emoji } : null, summary: r?.summary?.split("\n")[0] ?? null, stat: r?.stat.split("\n").at(-1)?.trim() ?? "", gates: r?.gates ?? [] };
    }),
    actions,
    defects: punch.slice(0, 6).map((p) => ({ id: p.item.id, what: p.item.what, pri: p.item.pri, where: p.where, score: p.score })),
    next: stats.next.slice(0, 5).map((n) => ({ id: n.id, what: n.what, for: n.for })),
    activity: o.recent.map((f) => ({ text: f.text.split("\n")[0]!, at: f.at, tone: f.text.startsWith("✓") ? "good" : f.text.startsWith("✗") || / failed/.test(f.text) ? "bad" : undefined })),
    room: c.store.messages(60).map((m) => ({ id: m.id, at: m.at, author: m.author, body: m.body, subject: m.subject })),
  };
  cache = { at: Date.now(), key: c.root, data };
  return data;
}

type RatchetLine = { name: string; reading?: number; baseline?: number; values?: number[] };

/** A ratchet by name, or the sum of its per-app parts (tests_haystack, tests_pals, …) when a repository splits it. */
export function summed<R extends RatchetLine>(ratchets: R[], name: string): RatchetLine | undefined {
  const whole = ratchets.find((r) => r.name === name);
  if (whole) return whole;
  const parts = ratchets.filter((r) => r.name.startsWith(`${name}_`));
  if (!parts.length) return undefined;
  const add = (xs: (number | undefined)[]) => (xs.every((x) => x !== undefined) ? xs.reduce<number>((t, x) => t + x!, 0) : undefined);
  const n = Math.min(...parts.map((p) => p.values?.length ?? 0));
  return { name, reading: add(parts.map((p) => p.reading)), baseline: add(parts.map((p) => p.baseline)), values: n ? Array.from({ length: n }, (_, k) => parts.reduce((t, p) => t + p.values!.at(k - n)!, 0)) : undefined };
}
