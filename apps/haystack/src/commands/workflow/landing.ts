import { collecting } from "../../observation.ts";
// hs landing (NS-362): the durable queue of changes waiting to land. `hs land` is the one-shot; this is the line.

import { basename } from "node:path";
import { show } from "../../frame.ts";
import { behindBlock, grepOf, matches, need, one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function landingRun(call: Call): Promise<number | undefined> {
  const { o, root, json, action, name } = call;
  const q = await import("../../landing-queue.ts");
  const apply = o.flags.has("apply");
  const note = (verb: string) => (apply ? "" : `\n(dry run: nothing written; --apply to ${verb})`);
  if (!action || action === "queue") {
    const grep = grepOf(o);
    const read = q.readQueue(root);
    const queue = { ...read, items: read.items.filter((i) => matches(grep, i.id, ...i.refs.map((r) => r.name), ...i.tags, i.reason)) };
    const ctx = await call.context();
    const ext = await (await import("../../landing-external.ts")).readExternal(root, ctx.config);
    if (json) console.log(JSON.stringify(ext ? { ...queue, external: ext } : queue, null, 2));
    else {
      const waiting = q.queueLine(queue);
      show({ name: "LANDING", about: basename(root), aspects: [{ name: "queue", value: waiting || "nothing is waiting to land: hs landing enqueue REF --apply", lines: q.renderQueue(queue, { all: o.flags.has("all"), brief: !o.flags.has("all") }).split("\n").filter(Boolean) }] }, command);
      if (ext) console.log(`\n${(await import("../../landing-external.ts")).renderExternal(ext)}`);
    }
    return queue.faults.length ? 1 : 0;
  }
  if (action === "enqueue" && name) {
    const ctx = await call.context();
    const names = o.words.slice(2).flatMap((w) => w.split(",")).filter(Boolean);
    if (o.flags.has("needs-ci") && !ctx.config.land?.ci_status) throw new Error("--needs-ci reads CI through [land] ci_status, and none is declared (a [support] task given a sha: exit 0 green, 1 red, 2 running)");
    const r = await q.enqueue(root, names, { batch: o.flags.has("batch"), tags: o.values.get("tag"), reason: one(o, "reason"), acceptConfig: o.flags.has("accept-config") ? (one(o, "reason") ?? "") : undefined, needsCi: o.flags.has("needs-ci"), allowReverts: one(o, "allow-reverts"), trunk: ctx.config.land?.trunk, apply });
    if (json) console.log(JSON.stringify(r, null, 2));
    else {
      for (const e of r.entries) console.log(`${apply ? "queued" : "would queue"} ${e.id}: ${e.refs.map((x) => `${x.name}@${x.sha.slice(0, 8)}`).join(" → ")} onto ${e.trunk}${e.tags.length ? ` [${e.tags.join(", ")}]` : ""}${e.needsCi ? " [needs CI]" : ""}${e.allowReverts ? " [reverts allowed]" : ""}`);
      if (!apply) console.log("(dry run: nothing written; --apply to enqueue)");
    }
    return 0;
  }
  if ((action === "hold" || action === "resume") && name) {
    const t = q.transition(root, name, action === "hold" ? "held" : "queued", { reason: action === "hold" ? need(o, "reason") : one(o, "reason"), apply });
    console.log(json ? JSON.stringify({ transition: t, applied: apply }, null, 2) : `${apply ? "" : "would "}${action} ${t.id}: ${t.from} → ${t.to}${t.reason ? ` (${t.reason})` : ""}${note(action)}`);
    return 0;
  }
  if (action === "retire" && name) {
    const reason = need(o, "reason");
    // Every id given is checked before any is written: a refusal leaves the log as it was.
    const ids = [...new Set(o.words.slice(2).flatMap((w) => w.split(",")).filter(Boolean))];
    const ts = ids.map((id) => q.transition(root, id, "retired", { reason }));
    if (apply) for (const id of ids) q.transition(root, id, "retired", { reason, apply });
    console.log(json ? JSON.stringify({ transitions: ts, applied: apply }, null, 2) : `${ts.map((t) => `${apply ? "" : "would "}retire ${t.id}: ${t.from} → ${t.to} (${t.reason})`).join("\n")}${note("retire")}`);
    return 0;
  }
  if (action === "run") {
    const ctx = collecting(await call.context());
    const run = await import("../../landing-run.ts");
    const { landsOn } = await import("../../git-trunk.ts");
    const idle = Number(one(o, "idle") ?? 30);
    if (!Number.isFinite(idle) || idle < 0) throw new Error("--idle wants a number of seconds");
    // The gate says what it runs as it runs it (NS-518), in this process only: the command turns it on, not runQueue,
    // so a library caller (a test) never leaves it on for the rest of its process.
    (await import("../../gate-times.ts")).showGateProgress();
    const began = new Date().toISOString();
    const report = await run.runQueue(ctx, landsOn(root, ctx.config.land?.trunk), { apply, watch: o.flags.has("watch"), verbose: o.flags.has("verbose"), idleMs: idle * 1000, say: json ? undefined : (l) => console.log(l) });
    console.log(json ? JSON.stringify(report, null, 2) : [run.renderRun(report), ...(await behindBlock(ctx, report.failed ?? [], began))].join("\n"));
    if (report.code) return report.code;
    return report.status === "drained" || report.status === "idle" ? (report.partly || report.steps.some((s) => s.outcome === "failed") ? 1 : 0) : 1;
  }
  if (action === "batches") {
    const B = await import("../../landing-batches.ts");
    const b = await B.suggestBatches(root, (await call.context()).config);
    console.log(json ? JSON.stringify({ schema: 1, ...b }, null, 2) : B.renderBatches(b));
    return 0;
  }
  if (action === "history") {
    const h = await import("../../landing-history.ts");
    const { closedOf, proposedOf } = await import("../../landing-record.ts");
    const since = o.values.get("since")?.[0];
    const days = Number(one(o, "days") ?? 7);
    if (!Number.isFinite(days) || days < 0) throw new Error("--days wants a number of days");
    const from = since ? h.refTime(root, since) : new Date(Date.now() - days * 86_400_000);
    const ls = await h.landingHistory(root, from);
    const recovered = h.recoveredClosures(root, from, await h.landingHistory(root, new Date(0)));
    const view = ls.map((l) => ({ source: "local" as const, at: l.at, status: l.status, id: l.id, head: l.head, trunk: l.trunk, stacked: l.changes.filter((c) => c.status === "stacked").map((c) => c.lane ?? c.name), closed: closedOf(l), proposed: proposedOf(l), gate: l.gate ? { name: l.gate.name, passed: l.gate.passed } : undefined, gateRuns: l.gateRuns }));
    const fromGit = recovered.map((r) => ({ source: "git" as const, at: r.at, status: "landed", head: r.sha, closed: r.closed }));
    console.log(json ? JSON.stringify([...view, ...fromGit], null, 2) : h.renderHistory(ls, recovered));
    return 0;
  }
  return undefined;
}

export const command: Command = {
  name: "landing",
  group: "workflow",
  family: "landing",
  order: 135,
  ids: { "": "items.id", queue: "items.id", history: "id" },
  mode: "plan",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["batch", "all", "watch", "accept-config", "needs-ci"],
  summary: "the queue of changes waiting to land: queue, enqueue, batches, hold, resume, retire, run, history",
  undo: { enqueue: "landing retire: takes it out of the queue for good", hold: "landing resume: puts it back in the queue" },
  words: ["enqueue REF..."], // with spaces as well as commas
  usage: [
    "landing queue [--all] [--grep PATTERN] [--json]        the queue in order: id, state, refs at exact SHAs, tags, age, reason",
    "                                      with [landing.external] declared, also the queue kept elsewhere and what needs a person (read only)",
    "landing enqueue REF[,REF...] [--batch] [--tag T] [--reason R] [--accept-config] [--needs-ci] [--allow-reverts WHY] [--apply]",
    "                                      lane ids, branches or SHAs, resolved to commits now; --batch is one ordered entry",
    "                                      --accept-config (needs --reason R) records your approval of a .haystack loosening with the entry",
    "                                      --needs-ci: the entry gates only once CI is green on each ref's sha ([land] ci_status); it waits with a reason, fails when red",
    "                                      --allow-reverts WHY names the files it deletes that trunk touched recently (the reverts guard, exit 5)",
    "landing hold ID --reason R [--apply]  keep an entry out of the run until resumed",
    "landing batches [--json]             which waiting changes could land together: git merges them with trunk and each other (a suggestion; you order and approve)",
    "landing history [--days N | --since REF] [--json]",
    "                                      what landed, newest first (default 7 days): status, lanes stacked, items closed, gate, head",
    "landing run [--watch] [--idle SECONDS] [--apply] [--json]",
    "                                      the one runner for trunk, under a lease: lands queued entries in order (declared [land] queue_support, else hs land),",
    "                                      reads [land] trunk_status first (red stops it, except entries tagged mend), resumes from evidence; --apply to run",
    "                                      [land] ci_status waits for CI on trunk before an entry and on the pushed sha after it; exit 3 trunk red before, 4 red after landing, 6 CI still running at ci_timeout, 5 a landing refused by the reverts guard",
    "                                      then [land] publish = \"push\" pushes trunk to its upstream, [land] tidy = true removes the landed lane",
    "landing resume ID [--apply]           put a held (or failed, remote-red or unpublished) entry back in the queue",
    "landing retire ID [ID...] --reason R [--apply]",
    "                                      give up a queued, held, failed, remote-red or unpublished entry for good: it leaves the view (--all shows it), the log keeps it",
  ],
  facts: ["queue_event", "landing", "lane", "item"],
  acts: ["write files", "run what .haystack declares", "make worktrees", "move branches"],
  examples: ["landing queue", "landing history --days 3", "landing run"],
  aspects: { queue: "", history: "", batches: "", run: "", lanes: "lane list" },
  see: ["land", "lane", "gate"],
  run: landingRun,
};
