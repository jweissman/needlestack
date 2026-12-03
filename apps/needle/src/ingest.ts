// Haystack telemetry arrives by spool (offline-friendly) or HTTP (needle serve).
// Both paths land here; receipts are idempotent by run id.

import { existsSync, renameSync, unlinkSync } from "node:fs";
import type { Receipt } from "../../../packages/protocol/src/index.ts";
import type { Store } from "./store.ts";

export interface Telemetry {
  type: "telemetry";
  source: string;
  observed_at: string;
  receipt: Receipt;
  session?: string;
}

export function accept(store: Store, record: unknown): boolean {
  const t = record as Partial<Telemetry>;
  if (t?.type !== "telemetry" || !t.receipt?.run || !t.receipt.capability?.name) throw new Error("not a telemetry record");
  const job = t.session ? /^job-(\d+)$/.exec(t.session)?.[1] : undefined;
  if (t.session)
    store.touchSession({ id: `hs-${t.session}`, kind: "hs", name: job ? `hs in job ${job}` : `hs ${t.session}`, job: job ? Number(job) : null, call: t.receipt.capability.name });
  // A run inside an agent's copy is evidence about that job, not about the project.
  if (job) return store.recordReceipt({ ...t.receipt, origin: "agent" }, Number(job));
  return store.recordReceipt({ ...t.receipt, origin: t.receipt.origin ?? "direct" }, null);
}

/** Drains .needle/spool.ndjson. A crash mid-ingest leaves the claimed file for the next pass. */
export async function ingestSpool(root: string, store: Store): Promise<{ accepted: number; rejected: number }> {
  const spool = `${root}/.needle/spool.ndjson`;
  const claimed = `${spool}.ingesting`;
  if (!existsSync(claimed)) {
    if (!existsSync(spool)) return { accepted: 0, rejected: 0 };
    renameSync(spool, claimed);
  }
  let accepted = 0;
  let rejected = 0;
  for (const line of (await Bun.file(claimed).text()).split("\n")) {
    if (!line.trim()) continue;
    try {
      if (accept(store, JSON.parse(line))) accepted++;
    } catch {
      rejected++;
    }
  }
  unlinkSync(claimed);
  return { accepted, rejected };
}
