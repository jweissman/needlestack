// The local project store. One SQLite file under .needle/; the cloud store
// should implement the same logical interface later. Derived views (orientation)
// are computed from these rows and never stored as truth.

import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import type { Hello, Receipt, RunEvent } from "../../../packages/protocol/src/index.ts";
import { mintName, roleOf, type Agent } from "./agents.ts";
import { alliterates, nameWithAnimal } from "../../../packages/postbox/src/names.ts";

type AgentRow = Omit<Agent, "role">;
const withRole = (a: AgentRow): Agent => ({ ...a, role: roleOf(a.profile) });

/** refused: the harness declined to start (red base, day's cap), which says nothing about the item (NS-184). */
export type JobStatus = "queued" | "running" | "done" | "failed" | "needs-decision" | "cancelled" | "refused";
export type JobKind = "task" | "ask" | "run" | "agent";

export interface Job {
  id: number;
  goal: string;
  kind: JobKind;
  status: JobStatus;
  /** The pilot, or for agent jobs the agent profile (e.g. "claude"). */
  pilot: string | null;
  runner: string | null;
  origin: string;
  /** The register item this job serves, when there is one. */
  subject: string | null;
  /** The named agent doing the job. Every job has one. */
  agent_id: number | null;
  summary: string | null;
  created_at: string;
  updated_at: string;
}

export interface TraceEntry {
  id: number;
  job_id: number;
  at: string;
  actor: string;
  kind: "plan" | "call" | "receipt" | "held" | "finish" | "ask" | "error" | "dispatch" | "claim" | "apply" | "reject" | "steer" | "friction" | "clear" | "stall";
  body: string;
  data: unknown;
}

export interface RunRecord {
  id: string;
  job_id: number | null;
  capability: string;
  runner: string;
  status: string;
  revision: string;
  origin: string;
  started_at: string;
  finished_at: string;
  received_at: string;
  receipt: Receipt;
}

export interface Message {
  id: number;
  at: string;
  author: string;
  subject: string | null;
  body: string;
}

export interface RunnerSeen {
  id: string;
  project: string;
  revision: string;
  capabilities: string[];
  seen_at: string;
}

const SCHEMA = `
create table if not exists jobs (
  id integer primary key, goal text not null, kind text not null, status text not null,
  pilot text, runner text, origin text not null, summary text,
  created_at text not null, updated_at text not null);
create table if not exists trace (
  id integer primary key, job_id integer not null, at text not null, actor text not null,
  kind text not null, body text not null, data text);
create table if not exists runs (
  id text primary key, job_id integer, capability text not null, runner text not null,
  status text not null, revision text not null, origin text not null,
  started_at text not null, finished_at text not null, received_at text not null, receipt text not null);
create table if not exists events (
  run_id text not null, seq integer not null, kind text not null, message text, data text, at text not null,
  primary key (run_id, seq));
create table if not exists messages (
  id integer primary key, at text not null, author text not null, subject text, body text not null);
create table if not exists runners (
  id text primary key, project text not null, revision text not null, capabilities text not null, seen_at text not null);
create table if not exists sessions (
  id text primary key, kind text not null, name text not null, client text, job_id integer,
  started_at text not null, last_seen text not null, ended_at text, calls integer not null default 0, last_call text);
create table if not exists agents (
  id integer primary key, name text not null unique, emoji text not null, profile text not null,
  status text not null, job_id integer, created_at text not null, last_seen text not null);
create table if not exists schedules (
  name text primary key, first_seen_at text not null, last_run_at text, last_job_id integer);
create table if not exists observations (
  source text primary key, observed_at text not null, data text not null);
`;

const now = () => new Date().toISOString();

export class Store {
  readonly db: Database;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(path.replace(/\/[^/]+$/, ""), { recursive: true });
    this.db = new Database(path, { create: true });
    this.db.exec("pragma journal_mode = wal; pragma busy_timeout = 5000;");
    this.db.exec(SCHEMA);
    // Additive migrations for stores created by earlier versions.
    const columns = (this.db.query("pragma table_info(jobs)").all() as { name: string }[]).map((c) => c.name);
    if (!columns.includes("subject")) this.db.exec("alter table jobs add column subject text");
    if (!columns.includes("agent_id")) this.db.exec("alter table jobs add column agent_id integer");
    this.backfillAgents();
    this.alliterate();
  }

  /** Names alliterate (🦋 breezy-butterfly). Older stores' names are renamed once, keeping each agent's animal and face. */
  private alliterate() {
    const rows = this.db.query("select id, name, profile from agents").all() as { id: number; name: string; profile: string }[];
    const taken = new Set(rows.map((r) => r.name));
    for (const r of rows) {
      if (alliterates(r.name)) continue;
      const animal = r.name.split("-").at(-1)!;
      try {
        const { name } = nameWithAnimal(animal, taken, r.profile);
        this.db.query("update agents set name = ? where id = ?").run(name, r.id);
        taken.add(name);
      } catch {
        // an animal we no longer know: leave the name as it is
      }
    }
  }

  static at(root: string): Store {
    return new Store(`${root}/.needle/needle.db`);
  }

  close() {
    this.db.close();
  }

  // ---- jobs ----

  /**
   * Creates a job and gives it an agent: an idle agent of `agentProfile` when
   * there is one (names persist and build a record), otherwise a new one.
   */
  createJob(j: { goal: string; kind: JobKind; pilot?: string; runner?: string; origin: string; status?: JobStatus; subject?: string; agentProfile: string }): Job {
    const at = now();
    return this.db.transaction(() => {
      const job = this.db
        .query(
          `insert into jobs (goal, kind, status, pilot, runner, origin, subject, created_at, updated_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?) returning *`,
        )
        .get(j.goal, j.kind, j.status ?? "running", j.pilot ?? null, j.runner ?? null, j.origin, j.subject ?? null, at, at) as Job;
      const agent = this.assignAgent(j.agentProfile, job.id);
      this.db.query("update jobs set agent_id = ? where id = ?").run(agent.id, job.id);
      return { ...job, agent_id: agent.id };
    })();
  }

  /** Jobs from before agents existed get one, in order, so history has names too. */
  private backfillAgents() {
    const orphans = this.db.query("select * from jobs where agent_id is null order by id").all() as Job[];
    if (!orphans.length) return;
    this.db.transaction(() => {
      for (const j of orphans) {
        const profile = j.kind === "agent" ? `agent:${j.pilot}` : j.kind === "run" ? `runner:${j.runner?.startsWith("local") ? "local" : (j.runner ?? "local")}` : (j.pilot ?? "pilot:test");
        const agent = this.assignAgent(profile, j.id);
        this.db.query("update jobs set agent_id = ? where id = ?").run(agent.id, j.id);
        if (!["queued", "running"].includes(j.status))
          this.db.query("update agents set status = 'idle', job_id = null, last_seen = ? where id = ?").run(j.updated_at, agent.id);
      }
    })();
  }

  private assignAgent(profile: string, jobId: number): Agent {
    const at = now();
    const idle = this.db.query("select * from agents where profile = ? and status = 'idle' order by last_seen limit 1").get(profile) as AgentRow | null;
    if (idle) {
      this.db.query("update agents set status = 'working', job_id = ?, last_seen = ? where id = ?").run(jobId, at, idle.id);
      return withRole({ ...idle, status: "working", job_id: jobId });
    }
    const taken = new Set((this.db.query("select name from agents").all() as { name: string }[]).map((r) => r.name));
    const { name, emoji } = mintName(profile, taken);
    return withRole(
      this.db
        .query("insert into agents (name, emoji, profile, status, job_id, created_at, last_seen) values (?, ?, ?, 'working', ?, ?, ?) returning *")
        .get(name, emoji, profile, jobId, at, at) as AgentRow,
    );
  }

  agent(id: number | null): Agent | null {
    const row = id === null ? null : (this.db.query("select * from agents where id = ?").get(id) as AgentRow | null);
    return row && withRole(row);
  }

  /** Every named identity: agents (model sessions) and workers (runners, pilots). */
  agents(): Agent[] {
    return (this.db.query("select * from agents order by status desc, last_seen desc").all() as AgentRow[]).map(withRole);
  }

  jobsOf(agentId: number, limit = 50): Job[] {
    return this.db.query("select * from jobs where agent_id = ? order by id desc limit ?").all(agentId, limit) as Job[];
  }

  /** Agent jobs that finished with a patch nobody has applied or rejected yet. */
  awaitingReview(): Job[] {
    const done = this.db
      .query(
        `select * from jobs j where kind = 'agent' and status = 'done'
         and not exists (select 1 from trace t where t.job_id = j.id and t.kind in ('apply', 'reject'))
         order by id`,
      )
      .all() as Job[];
    return done.filter((j) => {
      const run = this.runs({ jobId: j.id, limit: 50 }).find((r) => r.capability.startsWith("agent:"));
      return ((run?.receipt.outputs as { files?: number })?.files ?? 0) > 0;
    });
  }

  /**
   * The newest job per register item. A rejected patch reads as "rejected" and holds the item for a person like a failed
   * attempt (NS-203); a failed or rejected attempt a person cleared reads as "cleared", so it no longer holds the item.
   */
  workBySubject(): Map<string, { job: number; status: string; awaitingReview: boolean }> {
    const review = new Set(this.awaitingReview().map((j) => j.id));
    const rows = this.db
      .query(
        `select id, subject, case
           when exists (select 1 from trace t where t.job_id = j.id and t.kind = 'clear') then 'cleared'
           when exists (select 1 from trace t where t.job_id = j.id and t.kind = 'reject') then 'rejected'
           else status end as status
         from jobs j where subject is not null order by id`,
      )
      .all() as { id: number; subject: string; status: string }[];
    return new Map(rows.map((r) => [r.subject, { job: r.id, status: r.status, awaitingReview: review.has(r.id) }]));
  }

  /** Why people rejected patches for a register item, oldest first, verbatim. */
  rejectionsOf(subject: string): { job: number; actor: string; body: string }[] {
    return this.db
      .query("select t.job_id as job, t.actor, t.body from trace t join jobs j on j.id = t.job_id where j.subject = ? and t.kind = 'reject' order by t.id")
      .all(subject) as { job: number; actor: string; body: string }[];
  }

  updateJob(id: number, patch: Partial<Pick<Job, "status" | "summary" | "runner">>) {
    const job = this.job(id);
    if (!job) throw new Error(`no job ${id}`);
    const next = { ...job, ...patch, updated_at: now() };
    this.db
      .query("update jobs set status = ?, summary = ?, runner = ?, updated_at = ? where id = ?")
      .run(next.status, next.summary, next.runner, next.updated_at, id);
    // A finished job frees its agent for the next one.
    if (job.agent_id !== null && !["queued", "running"].includes(next.status))
      this.db.query("update agents set status = 'idle', job_id = null, last_seen = ? where id = ? and job_id = ?").run(next.updated_at, job.agent_id, id);
    else if (job.agent_id !== null) this.db.query("update agents set last_seen = ? where id = ?").run(next.updated_at, job.agent_id);
  }

  /** Atomically hands the oldest queued agent job for one of `agents` to `runner`. */
  claimAgentJob(runner: string, agents: string[]): Job | null {
    if (!agents.length) return null;
    const marks = agents.map(() => "?").join(", ");
    return this.db
      .query(
        `update jobs set status = 'running', runner = ?, updated_at = ?
         where id = (select id from jobs where status = 'queued' and kind = 'agent' and pilot in (${marks}) order by id limit 1)
         returning *`,
      )
      .get(runner, now(), ...agents) as Job | null;
  }

  job(id: number): Job | null {
    return this.db.query("select * from jobs where id = ?").get(id) as Job | null;
  }

  jobs(limit = 20): Job[] {
    return this.db.query("select * from jobs order by id desc limit ?").all(limit) as Job[];
  }

  trace(jobId: number, actor: string, kind: TraceEntry["kind"], body: string, data?: unknown) {
    this.db
      .query("insert into trace (job_id, at, actor, kind, body, data) values (?, ?, ?, ?, ?, ?)")
      .run(jobId, now(), actor, kind, body, data === undefined ? null : JSON.stringify(data));
  }

  traceOf(jobId: number): TraceEntry[] {
    return (this.db.query("select * from trace where job_id = ? order by id").all(jobId) as TraceEntry[]).map((t) => ({
      ...t,
      data: t.data ? JSON.parse(t.data as string) : null,
    }));
  }

  // ---- runs, events, receipts ----

  /** Idempotent: a receipt seen twice (spool and HTTP, or replay) is recorded once. */
  recordReceipt(r: Receipt, jobId: number | null, receivedAt = now()): boolean {
    const result = this.db
      .query(
        `insert or ignore into runs (id, job_id, capability, runner, status, revision, origin, started_at, finished_at, received_at, receipt)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        r.run,
        jobId,
        r.capability.name,
        r.runner,
        r.status,
        r.revision,
        r.origin ?? "requested",
        r.started_at,
        r.finished_at,
        receivedAt,
        JSON.stringify(r),
      );
    return result.changes > 0;
  }

  recordEvent(e: RunEvent) {
    this.db
      .query("insert or ignore into events (run_id, seq, kind, message, data, at) values (?, ?, ?, ?, ?, ?)")
      .run(e.run, e.seq, e.kind, e.message ?? null, e.data === undefined ? null : JSON.stringify(e.data), e.at);
  }

  runs(opts: { limit?: number; jobId?: number; capability?: string } = {}): RunRecord[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (opts.jobId !== undefined) where.push("job_id = ?"), args.push(opts.jobId);
    if (opts.capability) where.push("capability = ?"), args.push(opts.capability);
    const sql = `select * from runs ${where.length ? `where ${where.join(" and ")}` : ""} order by finished_at desc limit ?`;
    return (this.db.query(sql).all(...args, opts.limit ?? 20) as (RunRecord & { receipt: string })[]).map((r) => ({
      ...r,
      receipt: JSON.parse(r.receipt) as Receipt,
    }));
  }

  events(runId: string): RunEvent[] {
    return (this.db.query("select * from events where run_id = ? order by seq").all(runId) as Record<string, unknown>[]).map(
      (e) => ({
        type: "event",
        run: e.run_id as string,
        seq: e.seq as number,
        kind: e.kind as RunEvent["kind"],
        at: e.at as string,
        message: (e.message as string) ?? undefined,
        data: e.data ? JSON.parse(e.data as string) : undefined,
      }),
    );
  }

  /** Events of an agent job's run(s), in order; agent runs are named agent-<job>-*. */
  agentEvents(jobId: number, afterSeq = 0): RunEvent[] {
    const runs = this.db.query("select distinct run_id from events where run_id like ?").all(`agent-${jobId}-%`) as { run_id: string }[];
    return runs.flatMap((r) => this.events(r.run_id)).filter((e) => e.seq > afterSeq);
  }

  /** What an agent is doing right now: its newest non-output event. */
  latestEvent(jobId: number): { message: string | null; at: string } | null {
    return this.db
      .query("select message, at from events where run_id like ? and kind != 'output' order by seq desc limit 1")
      .get(`agent-${jobId}-%`) as { message: string | null; at: string } | null;
  }

  // ---- runners ----

  sawRunner(h: Hello) {
    this.db
      .query(
        `insert into runners (id, project, revision, capabilities, seen_at) values (?, ?, ?, ?, ?)
         on conflict(id) do update set project = excluded.project, revision = excluded.revision,
           capabilities = excluded.capabilities, seen_at = excluded.seen_at`,
      )
      .run(h.runner, h.project, h.revision, JSON.stringify(h.capabilities.map((c) => c.name)), now());
  }

  touchRunner(id: string) {
    this.db.query("update runners set seen_at = ? where id = ?").run(now(), id);
  }

  runners(): RunnerSeen[] {
    return (this.db.query("select * from runners order by seen_at desc").all() as (RunnerSeen & { capabilities: string })[]).map(
      (r) => ({ ...r, capabilities: JSON.parse(r.capabilities) as string[] }),
    );
  }

  // ---- provider observations: the latest snapshot per source, with its observation time ----

  recordObservation(source: string, observedAt: string, data: unknown) {
    this.db
      .query(
        `insert into observations (source, observed_at, data) values (?, ?, ?)
         on conflict(source) do update set observed_at = excluded.observed_at, data = excluded.data`,
      )
      .run(source, observedAt, JSON.stringify(data));
  }

  observation<T>(source: string): T | null {
    const row = this.db.query("select data from observations where source = ?").get(source) as { data: string } | null;
    return row ? (JSON.parse(row.data) as T) : null;
  }

  // ---- sessions: MCP clients and hs runs that identify themselves ----

  touchSession(s: { id: string; kind: "mcp" | "hs"; name: string; client?: string; job?: number | null; call?: string }) {
    const at = now();
    this.db
      .query(
        `insert into sessions (id, kind, name, client, job_id, started_at, last_seen, calls, last_call)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?)
         on conflict(id) do update set last_seen = excluded.last_seen,
           calls = sessions.calls + excluded.calls, last_call = coalesce(excluded.last_call, sessions.last_call),
           client = coalesce(excluded.client, sessions.client), ended_at = null`,
      )
      .run(s.id, s.kind, s.name, s.client ?? null, s.job ?? null, at, at, s.call ? 1 : 0, s.call ?? null);
  }

  endSession(id: string) {
    this.db.query("update sessions set ended_at = ? where id = ?").run(now(), id);
  }

  sessions(opts: { activeWithinMs?: number; limit?: number } = {}): {
    id: string; kind: string; name: string; client: string | null; job_id: number | null;
    started_at: string; last_seen: string; ended_at: string | null; calls: number; last_call: string | null; active: boolean;
  }[] {
    const window = opts.activeWithinMs ?? 15 * 60_000;
    const rows = this.db.query("select * from sessions order by last_seen desc limit ?").all(opts.limit ?? 30) as any[];
    return rows.map((r) => ({ ...r, active: !r.ended_at && Date.now() - Date.parse(r.last_seen) < window }));
  }

  // ---- messages ----

  postMessage(body: string, author: string, subject?: string): Message {
    return this.db
      .query("insert into messages (at, author, subject, body) values (?, ?, ?, ?) returning *")
      .get(now(), author, subject ?? null, body) as Message;
  }

  messages(limit = 20, subject?: string): Message[] {
    const rows = subject
      ? this.db.query("select * from messages where subject = ? or subject is null order by id desc limit ?").all(subject, limit)
      : this.db.query("select * from messages order by id desc limit ?").all(limit);
    return (rows as Message[]).reverse();
  }

  // ---- schedules (definitions live in the Needlefile; only state lives here) ----

  scheduleState(name: string, seenAt = now()): { first_seen_at: string; last_run_at: string | null; last_job_id: number | null } {
    this.db.query("insert or ignore into schedules (name, first_seen_at) values (?, ?)").run(name, seenAt);
    return this.db.query("select first_seen_at, last_run_at, last_job_id from schedules where name = ?").get(name) as {
      first_seen_at: string;
      last_run_at: string | null;
      last_job_id: number | null;
    };
  }

  markScheduleRun(name: string, at: string, jobId: number) {
    this.db.query("update schedules set last_run_at = ?, last_job_id = ? where name = ?").run(at, jobId, name);
  }
}
