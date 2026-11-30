// Orientation: what is happening here? A projection over the store, rebuilt on
// every call. Every line carries its source and observation time.

import type { NeedleConfig } from "../../../packages/protocol/src/index.ts";
import { schedules, type ScheduleView } from "./schedules.ts";
import type { Coordinator } from "./coordinator.ts";
import type { Job, RunnerSeen } from "./store.ts";

export interface Fact {
  text: string;
  source: string;
  at: string;
  ref?: string;
}

export interface AttentionItem {
  id: string;
  what: string;
  pri: string;
  kind: string;
  source: string;
}

export interface Orientation {
  project: { id: string; mode: string; posture: string; revision: string | null };
  observed_at: string;
  in_flight: (Job & { doing: string | null; doing_at: string | null })[];
  attention: Fact[];
  recent: Fact[];
  register: { observed_at: string; source: string; stats: Record<string, number>; attention: AttentionItem[] } | null;
  runners: RunnerSeen[];
  schedules: ScheduleView[];
}

export function gitRevision(root: string): string | null {
  const r = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: root, stderr: "ignore" });
  return r.exitCode === 0 ? r.stdout.toString().trim() : null;
}

const STALE_JOB_MS = 30 * 60_000;

export function orient(c: Coordinator, now = new Date()): Orientation {
  const config: NeedleConfig = c.config;
  const jobs = c.store.jobs(50);
  const runs = c.store.runs({ limit: 50 });
  const attention: Fact[] = [];

  for (const j of jobs.filter((j) => j.status === "needs-decision").slice(0, 5))
    attention.push({ text: `job ${j.id} needs a decision: ${j.summary ?? j.goal}`, source: `job:${j.id}`, at: j.updated_at, ref: `job:${j.id}` });
  for (const j of jobs.filter((j) => j.status === "running" && now.getTime() - Date.parse(j.updated_at) > STALE_JOB_MS))
    attention.push({ text: `job ${j.id} has been running without progress since ${j.updated_at}`, source: `job:${j.id}`, at: j.updated_at });

  // The latest receipt per capability is the current word on it.
  const latest = new Map<string, (typeof runs)[number]>();
  for (const r of runs) if (!latest.has(r.capability)) latest.set(r.capability, r);
  for (const r of latest.values()) {
    if (r.status === "passed") continue;
    const failures = (r.receipt.outputs as { failures?: string[] }).failures ?? [];
    attention.push({
      text: `${r.capability} ${r.status} at ${r.revision}${failures.length ? `: ${failures.slice(0, 2).join("; ")}` : ""}`,
      source: `receipt:${r.id} (${r.runner}, ${r.origin})`,
      at: r.finished_at,
      ref: r.job_id ? `job:${r.job_id}` : `run:${r.id}`,
    });
  }

  const verify = latest.get("verify");
  const register = verify
    ? {
        observed_at: verify.finished_at,
        source: `receipt:${verify.id}`,
        stats: (verify.receipt.outputs as { stats?: Record<string, number> }).stats ?? {},
        attention: (verify.receipt.outputs as { attention?: AttentionItem[] }).attention ?? [],
      }
    : null;
  for (const item of register?.attention ?? [])
    attention.push({ text: `${item.id} ${item.pri} ${item.kind}: ${item.what}`, source: item.source, at: register!.observed_at });

  const sched = schedules(c, now);
  for (const s of sched.filter((s) => s.due))
    attention.push({ text: `schedule ${s.name} is due (${s.action}); nothing is ticking — run \`needle tick\` or \`needle serve\``, source: "Needlefile", at: s.next_at ?? now.toISOString() });
  for (const s of sched.filter((s) => s.error)) attention.push({ text: `schedule ${s.name}: ${s.error}`, source: "Needlefile", at: now.toISOString() });

  const hiddenRecentJobIds = new Set(jobs.filter((j) => j.kind === "run" && j.origin.startsWith("mcp:")).map((j) => j.id));
  const recent: Fact[] = [
    ...runs.filter((r) => !r.job_id || !hiddenRecentJobIds.has(r.job_id)).slice(0, 8).map((r) => ({
      text: `${r.status === "passed" ? "✓" : "✗"} ${r.capability} ${r.status} at ${r.revision}`,
      source: `${r.runner} · ${r.job_id ? `job ${r.job_id}` : r.origin}`,
      at: r.finished_at,
      ref: `run:${r.id}`,
    })),
    ...jobs
      .filter((j) => !hiddenRecentJobIds.has(j.id) && (j.status === "done" || j.status === "failed" || j.status === "cancelled"))
      .slice(0, 5)
      .map((j) => ({ text: `job ${j.id} ${j.status}: ${j.summary ?? j.goal}`, source: `${j.pilot ?? "no pilot"} · ${j.origin}`, at: j.updated_at, ref: `job:${j.id}` })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 8);

  return {
    project: {
      id: config.repository.id,
      mode: config.space_needle?.mode ?? "local",
      posture: config.space_needle?.posture ?? "observe",
      revision: gitRevision(c.root),
    },
    observed_at: now.toISOString(),
    in_flight: jobs
      .filter((j) => j.status === "running" || j.status === "queued")
      .map((j) => {
        const latest = j.kind === "agent" ? c.store.latestEvent(j.id) : null;
        return { ...j, doing: j.status === "queued" ? "waiting for a listening runner" : (latest?.message?.split("\n")[0] ?? null), doing_at: latest?.at ?? null };
      }),
    attention,
    recent,
    register,
    runners: c.store.runners(),
    schedules: sched,
  };
}

export function ago(iso: string | null, now = new Date()): string {
  if (!iso) return "never";
  const s = Math.round((now.getTime() - Date.parse(iso)) / 1000);
  if (s < 0) return `in ${ago(now.toISOString(), new Date(Date.parse(iso)))}`.replace(" ago", "");
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function render(o: Orientation, now = new Date()): string {
  const lines: string[] = [];
  const rev = o.project.revision ?? o.runners[0]?.revision ?? "no revision";
  lines.push(`${o.project.id} · ${rev} · ${o.project.mode} · ${o.project.posture} · observed ${ago(o.observed_at, now)}`, "");
  const section = (title: string, rows: string[], empty: string) => {
    lines.push(title, ...(rows.length ? rows : [`  ${empty}`]), "");
  };
  section(
    "IN FLIGHT",
    o.in_flight.flatMap((j) => [
      `  job ${String(j.id).padEnd(4)} ${j.status.padEnd(8)} ${j.goal.slice(0, 44).padEnd(44)} ${(j.kind === "agent" ? `agent:${j.pilot}` : (j.pilot ?? "")).padEnd(18)} ${(j.runner ?? "").padEnd(12)} ${ago(j.created_at, now)}`,
      ...(j.doing ? [`           ↳ ${j.doing.slice(0, 100)}${j.doing_at ? ` (${ago(j.doing_at, now)})` : ""}`] : []),
    ]),
    "nothing in flight",
  );
  const line = (text: string, width: number) => {
    const first = text.split("\n")[0]!.trim();
    return first.length > width ? `${first.slice(0, width - 1)}…` : first.padEnd(width);
  };
  section("NEEDS ATTENTION", o.attention.map((f) => `  ${line(f.text, 140).trimEnd()}`), "nothing needs attention");
  section("RECENT", o.recent.map((f) => `  ${line(f.text, 72)} ${f.source.padEnd(24)} ${ago(f.at, now)}`), "no activity recorded yet — try `needle run verify`");
  if (o.register) {
    const s = o.register.stats;
    lines.push(`REGISTER  ${s.items ?? 0} items · ${s.open ?? 0} open · ${s.openDefects ?? 0} open defects   (verify, ${ago(o.register.observed_at, now)})`);
  } else lines.push("REGISTER  not yet observed — `needle run verify`");
  for (const s of o.schedules)
    lines.push(`SCHEDULE  ${s.name.padEnd(16)} ${s.cron.padEnd(12)} ${s.action.padEnd(14)} last ${ago(s.last_run_at, now)} · next ${s.next_at ?? "—"}`);
  for (const r of o.runners) lines.push(`RUNNER    ${r.id.padEnd(16)} ${r.revision.padEnd(12)} ${r.capabilities.length} capabilities · seen ${ago(r.seen_at, now)}`);
  return lines.join("\n").trimEnd();
}
