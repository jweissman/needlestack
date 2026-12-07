// The stall watchdog (NS-175): a job that has shown no progress for longer than the declared limit is stopped and
// handed to a person, not left "running" for hours. Its runner learns on its next report that the job is no longer
// running and stops; a late receipt does not overwrite the hand-off.

import type { Coordinator } from "./coordinator.ts";
import type { Job } from "./store.ts";

/** The declared limit: [space_needle] stall_minutes, 60 when unset. */
export const stallLimitMs = (c: Coordinator) => (c.config.space_needle?.stall_minutes ?? 60) * 60_000;

/** Running jobs with no progress (no event, no claim, no update) for longer than the limit. */
export function stalled(c: Coordinator, now = new Date()): Job[] {
  const limit = stallLimitMs(c);
  return c.store.jobs(200).filter((j) => j.status === "running" && now.getTime() - Date.parse(j.updated_at) > limit);
}

/** Stops each stalled job and hands it to a person, in words: what stalled, since when, and what to do. */
export function sweepStalls(c: Coordinator, now = new Date()): Job[] {
  const swept: Job[] = [];
  for (const j of stalled(c, now)) {
    const minutes = Math.round((now.getTime() - Date.parse(j.updated_at)) / 60_000);
    const summary = `stalled: no progress for ${minutes} min (the limit is ${stallLimitMs(c) / 60_000}); stopped and handed to you. Re-run it, or close or hold the item.`;
    c.store.updateJob(j.id, { status: "needs-decision", summary });
    c.store.trace(j.id, "needle", "stall", summary);
    swept.push(c.store.job(j.id)!);
  }
  return swept;
}
