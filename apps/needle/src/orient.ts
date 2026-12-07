// Orientation: what is happening here? A projection over the store, rebuilt on
// every call. Every line carries its source and observation time.

import type { NeedleConfig } from "../../../packages/protocol/src/index.ts";
import { schedules, type ScheduleView } from "./schedules.ts";
import type { Coordinator } from "./coordinator.ts";
import type { Job, RunnerSeen } from "./store.ts";
import { gap, paint, who, type Agent } from "./agents.ts";
import { plan as makePlan, type Plan, type PlanItem } from "./plan.ts";
import { fresh, pullStatus, type GitHubSnapshot } from "./github.ts";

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
  /** A few plain sentences: what needs you, who is working, or that all is quiet. */
  headline: string[];
  in_flight: (Job & { doing: string | null; doing_at: string | null; agent: Agent | null })[];
  attention: Fact[];
  recent: Fact[];
  register: { observed_at: string; source: string; stats: Record<string, number>; attention: AttentionItem[] } | null;
  runners: RunnerSeen[];
  schedules: ScheduleView[];
  /** From the latest register observation; null until one exists. */
  plan: (Plan & { observed_at: string }) | null;
  review: { job: number; subject: string | null; stat: string }[];
  /** The latest GitHub observation (`needle observe github`); null until one exists. Never live: check `fresh`. */
  github: (GitHubSnapshot & { fresh: boolean }) | null;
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
  const review = c.store.awaitingReview().map((j) => ({
    job: j.id,
    subject: j.subject,
    stat: ((c.store.runs({ jobId: j.id, limit: 1 })[0]?.receipt.outputs as { stat?: string })?.stat ?? "").split("\n").at(-1)?.trim() ?? "",
  }));
  for (const r of review)
    attention.push({ text: `job ${r.job}${r.subject ? ` (${r.subject})` : ""} has a patch awaiting review: ${r.stat} — needle patch ${r.job}`, source: `job:${r.job}`, at: now.toISOString(), ref: `job:${r.job}` });

  const latest = new Map<string, (typeof runs)[number]>();
  for (const r of runs) if (r.origin !== "agent" && !latest.has(r.capability)) latest.set(r.capability, r);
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
  // Haystack's feed of what needs a person (NS-322), when it has been run: decided by rules, read as written. Without
  // one, the open P0/P1 items verify lists stand in.
  const feed = c.store.runs({ capability: "attention", limit: 1 })[0];
  const needs = feed ? ((feed.receipt.outputs as { needs?: { says: string; next?: string }[] }).needs ?? []) : undefined;
  if (needs) for (const n of needs) attention.push({ text: `${n.says}${n.next ? ` — ${n.next}` : ""}`, source: `receipt:${feed!.id}`, at: feed!.finished_at });
  else
    for (const item of register?.attention ?? [])
      attention.push({ text: `${item.id} ${item.pri} ${item.kind}: ${item.what}`, source: item.source, at: register!.observed_at });

  const latestRegister = c.store.runs({ capability: "register", limit: 1 })[0];
  const sched = schedules(c, now);
  for (const s of sched.filter((s) => s.due))
    attention.push({ text: `schedule ${s.name} is due (${s.action}); nothing is ticking — run \`needle tick\` or \`needle serve\``, source: "Needlefile", at: s.next_at ?? now.toISOString() });
  for (const s of sched.filter((s) => s.error)) attention.push({ text: `schedule ${s.name}: ${s.error}`, source: "Needlefile", at: now.toISOString() });

  const gh = c.store.observation<GitHubSnapshot>(`github:${config.repository.id}`);
  const github = gh ? { ...gh, fresh: fresh(gh, now) } : null;
  for (const p of github?.pulls ?? [])
    if (p.checks.some((x) => x.conclusion === "failure") || p.reviews.some((r) => r.state === "CHANGES_REQUESTED"))
      attention.push({ text: `PR #${p.number} ${p.title}: ${pullStatus(p)}${github!.fresh ? "" : " (stale)"}`, source: github!.source, at: github!.observed_at, ref: p.url });

  const hiddenRecentJobIds = new Set(jobs.filter((j) => j.kind === "run" && j.origin.startsWith("mcp:")).map((j) => j.id));
  const recent: Fact[] = [
    ...runs.filter((r) => r.origin !== "observation" && r.origin !== "agent" && (!r.job_id || !hiddenRecentJobIds.has(r.job_id))).slice(0, 8).map((r) => ({
      text: `${r.status === "passed" ? "✓" : "✗"} ${r.capability} ${r.status} at ${r.revision}`,
      source: `${r.runner} · ${r.job_id ? `job ${r.job_id}` : r.origin}`,
      at: r.finished_at,
      ref: `run:${r.id}`,
    })),
    ...jobs
      .filter((j) => !hiddenRecentJobIds.has(j.id) && (j.status === "done" || j.status === "failed" || j.status === "cancelled" || j.status === "refused"))
      .slice(0, 5)
      .map((j) => ({ text: `job ${j.id} ${j.status}: ${j.summary ?? j.goal}`, source: `${j.pilot ?? "no pilot"} · ${j.origin}`, at: j.updated_at, ref: `job:${j.id}` })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 8);

  const view = {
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
        return {
          ...j,
          agent: c.store.agent(j.agent_id),
          doing: j.status === "queued" ? "waiting for a listening runner" : (latest?.message?.split("\n")[0] ?? null),
          doing_at: latest?.at ?? null,
        };
      }),
    attention,
    recent,
    register,
    runners: c.store.runners(),
    schedules: sched,
    plan: latestRegister
      ? { ...makePlan((latestRegister.receipt.outputs as { items?: PlanItem[] }).items ?? [], c.store.workBySubject()), observed_at: latestRegister.finished_at }
      : null,
    review,
    github,
  };
  return { ...view, headline: headline(view, c) };
}

/** The first thing a person reads: what needs them, who is working, or that all is quiet. */
export function headline(o: Omit<Orientation, "headline">, c: Coordinator): string[] {
  const lines: string[] = [];
  for (const r of o.review.slice(0, 2)) {
    const job = c.store.job(r.job);
    const agent = job ? c.store.agent(job.agent_id) : null;
    lines.push(`🧐 ${agent ? who(agent) : `job ${r.job}`} finished ${r.subject ?? `job ${r.job}`} and is waiting for your review (needle patch ${r.job})`);
  }
  const decisions = o.plan?.next.filter((n) => n.for === "human" && n.reasons.includes("decision unblocks agent work")) ?? [];
  if (decisions.length) {
    const held = new Set(decisions.flatMap((d) => d.unblocks)).size;
    lines.push(`🤔 ${decisions.length} decision${decisions.length === 1 ? "" : "s"} wait on you (${decisions.map((d) => d.item.id).join(" ")}), holding ${held} items of agent work`);
  }
  for (const j of o.in_flight.slice(0, 3)) {
    const name = j.agent ? who(j.agent) : `job ${j.id}`;
    const what = j.subject ?? j.goal.split("\n")[0]!.slice(0, 50);
    lines.push(j.status === "queued" ? `⏳ ${name} is waiting for a runner to start ${what}` : `${name} is working on ${what}${j.doing ? `: ${j.doing.slice(0, 60)}` : ""}`);
  }
  const failing = o.attention.filter((a) => /\b(failed|regressed|error)\b/.test(a.text) && a.source.startsWith("receipt:"));
  if (failing.length) lines.push(`🔥 ${failing[0]!.text.split("\n")[0]!.slice(0, 90)}${failing.length > 1 ? ` (+${failing.length - 1} more)` : ""}`);
  return lines.length ? lines.slice(0, 4) : ["☀️  All quiet: nothing needs you, and nobody is working."];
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
  for (const h of o.headline) lines.push(h);
  lines.push("");
  const section = (title: string, rows: string[], empty: string) => {
    lines.push(title, ...(rows.length ? rows : [`  ${empty}`]), "");
  };
  section(
    "IN FLIGHT",
    o.in_flight.flatMap((j) => [
      `  ${j.agent ? paint(j.agent) + gap(j.agent, 20) : "".padEnd(20)} job ${String(j.id).padEnd(4)} ${j.status.padEnd(8)} ${(j.subject ?? j.goal.split("\n")[0]!).slice(0, 44).padEnd(44)} ${(j.runner ?? "").padEnd(12)} ${ago(j.created_at, now)}`,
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
    lines.push(`REGISTER  ${s.items ?? 0} work items · ${s.open ?? 0} open · ${s.openDefects ?? 0} open defects and friction   (verify, ${ago(o.register.observed_at, now)})`);
  } else lines.push("REGISTER  not yet observed — `needle run verify`");
  if (o.plan) {
    lines.push("", `PLAN  (register observed ${ago(o.plan.observed_at, now)})`);
    for (const i of o.plan.initiatives.filter((i) => i.state !== "closed")) {
      const bar = i.total ? "█".repeat(Math.round((i.closed / i.total) * 10)).padEnd(10, "·") : "··········";
      lines.push(`  ${i.id.padEnd(4)} ${bar} ${`${i.closed}/${i.total}`.padEnd(6)} ${i.what.slice(0, 60).padEnd(60)} ${i.waitingOn.length ? `waits on ${i.waitingOn.join(" ")}` : `${i.ready.length} ready${i.inProgress.length ? ` · ${i.inProgress.length} in progress` : ""}`}`);
    }
    lines.push("NEXT");
    for (const n of o.plan.next.slice(0, 3)) lines.push(`  ${n.item.id.padEnd(6)} ${n.for.padEnd(6)} ${n.item.what.slice(0, 70).padEnd(70)} ${n.reasons.join("; ")}`);
    lines.push("");
  }
  if (o.github) {
    lines.push(`GITHUB  ${o.github.pulls.length} open PRs   (${o.github.source}, observed ${ago(o.github.observed_at, now)}${o.github.fresh ? "" : " — stale, `needle observe github`"})`);
    for (const p of o.github.pulls.slice(0, 8)) lines.push(`  #${String(p.number).padEnd(5)} ${p.title.slice(0, 60).padEnd(60)} ${pullStatus(p)}`);
    lines.push("");
  }
  for (const s of o.schedules)
    lines.push(`SCHEDULE  ${s.name.padEnd(16)} ${s.cron.padEnd(12)} ${s.action.padEnd(14)} last ${ago(s.last_run_at, now)} · next ${s.next_at ?? "—"}`);
  for (const r of o.runners) lines.push(`RUNNER    ${r.id.padEnd(16)} ${r.revision.padEnd(12)} ${r.capabilities.length} capabilities · seen ${ago(r.seen_at, now)}`);
  return lines.join("\n").trimEnd();
}
