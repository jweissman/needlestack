// Schedules are declared in the Needlefile (reviewable authority); the store
// only remembers when each last ran. `needle tick` and `needle serve` run what is due.

import type { ScheduleConfig } from "../../../packages/protocol/src/index.ts";
import { runCapability, runTask, steer, type Coordinator, type JobOptions } from "./coordinator.ts";
import { isDue, nextAfter, parseCron } from "./cron.ts";
import type { Job } from "./store.ts";

export interface ScheduleView {
  name: string;
  cron: string;
  action: string;
  last_run_at: string | null;
  last_job_id: number | null;
  next_at: string | null;
  due: boolean;
  error?: string;
}

function action(s: ScheduleConfig): string {
  return s.run ? `run ${s.run}` : s.task ? `task "${s.task}"` : s.steer ? `steer ${s.steer}` : s.report ? `report ${s.report}d` : "nothing";
}

export function schedules(c: Coordinator, now = new Date()): ScheduleView[] {
  return Object.entries(c.config.schedule ?? {}).map(([name, s]) => {
    const state = c.store.scheduleState(name, now.toISOString());
    const since = new Date(state.last_run_at ?? state.first_seen_at);
    const base = { name, cron: s.cron, action: action(s), last_run_at: state.last_run_at, last_job_id: state.last_job_id };
    try {
      const cron = parseCron(s.cron);
      return { ...base, next_at: nextAfter(cron, since)?.toISOString() ?? null, due: isDue(cron, since, now) };
    } catch (e) {
      return { ...base, next_at: null, due: false, error: (e as Error).message };
    }
  });
}

export async function runSchedule(c: Coordinator, name: string, at: Date, opts: JobOptions = {}): Promise<Job | null> {
  const s = c.config.schedule?.[name];
  if (!s) throw new Error(`no schedule "${name}" in Needlefile`);
  const origin = `schedule:${name}`;
  if (s.report) {
    const { buildReport, publishReport, renderReport } = await import("./report.ts");
    const report = await buildReport(c, s.report);
    const text = renderReport(report);
    c.store.postMessage(text, "needle:report", "report");
    if (c.config.postbox?.publish_reports) await publishReport(report, text);
    c.store.markScheduleRun(name, at.toISOString(), 0);
    return null;
  }
  if (s.steer) {
    const r = await steer(c, { agent: s.steer, maxInFlight: s.max_in_flight, maxReview: s.max_review });
    c.store.markScheduleRun(name, at.toISOString(), r.dispatched?.id ?? 0);
    // Say why it held, once per distinct reason, so a frequent schedule does not flood the room.
    const said = `steer held: ${r.held}`;
    const last = c.store.messages(50).filter((m) => m.author === origin).at(-1);
    if (!r.dispatched && last?.body !== said) c.store.postMessage(said, origin);
    return r.dispatched ?? null;
  }
  // Scheduled work never carries more than read authority: nobody is there to approve it.
  const job = s.run
    ? await runCapability(c, s.run, {}, { ...opts, origin, allow: [] })
    : s.task
      ? await runTask(c, s.task, { ...opts, origin, pilot: s.pilot ?? "test", allow: [] })
      : (() => {
          throw new Error(`schedule "${name}" has neither run nor task`);
        })();
  c.store.markScheduleRun(name, at.toISOString(), job.id);
  return job;
}

export async function tick(c: Coordinator, now = new Date(), opts: JobOptions = {}): Promise<{ name: string; job: Job | null }[]> {
  const ran: { name: string; job: Job | null }[] = [];
  for (const s of schedules(c, now)) {
    if (s.due) ran.push({ name: s.name, job: await runSchedule(c, s.name, now, opts) });
  }
  return ran;
}
