// hs landing (NS-362): the durable queue of changes waiting to land. `hs land` is the one-shot; this is the line.

import { need, one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function landingRun(call: Call): Promise<number | undefined> {
  const { o, root, json, action, name } = call;
  const q = await import("../../landing-queue.ts");
  const apply = o.flags.has("apply");
  const note = (verb: string) => (apply ? "" : `\n(dry run: nothing written; --apply to ${verb})`);
  if (!action || action === "queue") {
    const queue = q.readQueue(root);
    console.log(json ? JSON.stringify(queue, null, 2) : q.renderQueue(queue, { all: o.flags.has("all") }));
    return queue.faults.length ? 1 : 0;
  }
  if (action === "enqueue" && name) {
    const ctx = await call.context();
    const names = o.words.slice(2).flatMap((w) => w.split(",")).filter(Boolean);
    const r = await q.enqueue(root, names, { batch: o.flags.has("batch"), tags: o.values.get("tag"), reason: one(o, "reason"), trunk: ctx.config.land?.trunk, apply });
    if (json) console.log(JSON.stringify(r, null, 2));
    else {
      for (const e of r.entries) console.log(`${apply ? "queued" : "would queue"} ${e.id}: ${e.refs.map((x) => `${x.name}@${x.sha.slice(0, 8)}`).join(" → ")} onto ${e.trunk}${e.tags.length ? ` [${e.tags.join(", ")}]` : ""}`);
      if (!apply) console.log("(dry run: nothing written; --apply to enqueue)");
    }
    return 0;
  }
  if ((action === "hold" || action === "resume") && name) {
    const t = q.transition(root, name, action === "hold" ? "held" : "queued", { reason: action === "hold" ? need(o, "reason") : one(o, "reason"), apply });
    console.log(json ? JSON.stringify({ transition: t, applied: apply }, null, 2) : `${apply ? "" : "would "}${action} ${t.id}: ${t.from} → ${t.to}${t.reason ? ` (${t.reason})` : ""}${note(action)}`);
    return 0;
  }
  if (action === "history") {
    const h = await import("../../landing-history.ts");
    const { closedOf, proposedOf } = await import("../../land.ts");
    const since = o.values.get("since")?.[0];
    const days = Number(one(o, "days") ?? 7);
    if (!Number.isFinite(days) || days < 0) throw new Error("--days wants a number of days");
    const from = since ? h.refTime(root, since) : new Date(Date.now() - days * 86_400_000);
    const ls = await h.landingHistory(root, from);
    const view = ls.map((l) => ({ at: l.at, status: l.status, id: l.id, head: l.head, trunk: l.trunk, stacked: l.changes.filter((c) => c.status === "stacked").map((c) => c.lane ?? c.name), closed: closedOf(l), proposed: proposedOf(l), gate: l.gate ? { name: l.gate.name, passed: l.gate.passed } : undefined, gateRuns: l.gateRuns }));
    console.log(json ? JSON.stringify(view, null, 2) : h.renderHistory(ls));
    return 0;
  }
  return undefined;
}

export const command: Command = {
  name: "landing",
  group: "workflow",
  order: 135,
  mode: "plan",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["batch", "all"],
  summary: "the queue of changes waiting to land: queue, enqueue, hold, resume, history",
  usage: [
    "landing queue [--all] [--json]        the queue in order: id, state, refs at exact SHAs, tags, age, reason",
    "landing enqueue REF[,REF...] [--batch] [--tag T] [--reason R] [--apply]",
    "                                      lane ids, branches or SHAs, resolved to commits now; --batch is one ordered entry",
    "landing hold ID --reason R [--apply]  keep an entry out of the run until resumed",
    "landing history [--days N | --since REF] [--json]",
    "                                      what landed, newest first (default 7 days): status, lanes stacked, items closed, gate, head",
    "landing resume ID [--apply]           put a held (or failed, or remote-red) entry back in the queue",
  ],
  beyond: ["git"],
  run: landingRun,
};
