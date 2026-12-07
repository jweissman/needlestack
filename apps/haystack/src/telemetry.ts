// Haystack phones home without depending on anyone answering. Direct runs leave
// receipts for Space Needle: posted to a live `needle serve` when one is
// configured, otherwise appended to a local spool that `needle` ingests later.
// Queued telemetry keeps its observation time; a missing Space Needle is not an error.

import { isPure } from "./state.ts";
import { appendFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import type { Receipt } from "../../../packages/protocol/src/index.ts";

export interface Telemetry {
  type: "telemetry";
  source: "haystack";
  observed_at: string;
  receipt: Receipt;
  /** Set by HAYSTACK_SESSION (e.g. an agent job): lets Space Needle show who is running what. */
  session?: string;
}

export function spoolPath(root: string): string {
  return `${root}/.needle/spool.ndjson`;
}

/** Where telemetry should go, or undefined when nobody is listening. */
export function telemetryTarget(root: string): string | undefined {
  // A pure run leaves no trace, the spool included (NS-297).
  if (isPure()) return undefined;
  const configured = process.env.HAYSTACK_TELEMETRY;
  if (configured === "off") return undefined;
  if (configured) return configured;
  return existsSync(`${root}/.needle`) ? spoolPath(root) : undefined;
}

export async function report(root: string, receipt: Receipt): Promise<string | undefined> {
  const target = telemetryTarget(root);
  if (!target) return undefined;
  const record: Telemetry = { type: "telemetry", source: "haystack", observed_at: receipt.finished_at, receipt, session: process.env.HAYSTACK_SESSION };
  if (/^https?:/.test(target)) {
    try {
      const res = await fetch(target, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(record),
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) return target;
    } catch {
      // Fall through to the spool: partition tolerance over delivery.
    }
    if (!existsSync(`${root}/.needle`)) return undefined;
  }
  const path = /^https?:/.test(target) ? spoolPath(root) : target;
  await appendFile(path, `${JSON.stringify(record)}\n`);
  return path;
}
