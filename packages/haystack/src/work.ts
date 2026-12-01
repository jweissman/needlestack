// hs work (NS-133): Haystack runs its own repository's agent lifecycle, with no
// person handing off context. Pick the next item, pick a free worker, brief it
// from what the repository knows, land the result, send it back when landing
// fails, and escalate (a note for a person) when attempts or budget run out.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { agentRun, type ActorIO } from "./actor.ts";
import type { RunContext } from "./execute.ts";
import { land } from "./land.ts";
import { newLane, readLanes, removeLane } from "./lanes.ts";
import { addNote, readNotes } from "./notes.ts";
import { brief, plan } from "./plan.ts";
import { gatherPointers, renderPointers } from "./pointers.ts";
import { readRegister } from "./register.ts";

export interface WorkOptions {
  /** Work on this item instead of the next best one. */
  item?: string;
  profile?: string;
  /** Runs per item, the first included (default 2). */
  attempts?: number;
  /** Measured agent cost, in USD, past which work waits for a person (default 5, the frontier budget). */
  budget?: number;
  /** Where design docs live (default docs/design and docs/decisions). */
  designDirs?: string[];
}

export interface Attempt {
  run: string;
  status: string;
  cost?: number;
  landing?: string;
  reason?: string;
}

export interface WorkResult {
  status: "landed" | "escalated" | "idle";
  item?: string;
  worker?: string;
  attempts: Attempt[];
  cost: number;
  reason?: string;
}

/** Design docs that name the item: the design and decisions behind it, by path. */
export function designDocs(root: string, id: string, dirs = ["docs/design", "docs/decisions"]): string[] {
  const word = new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  const found: string[] = [];
  for (const dir of dirs) {
    let names: string[] = [];
    try {
      names = readdirSync(join(root, dir)).filter((n) => n.endsWith(".md")).sort();
    } catch {
      continue;
    }
    for (const n of names) if (word.test(readFileSync(join(root, dir, n), "utf8"))) found.push(`${dir}/${n}`);
  }
  return found;
}

/** The brief Haystack writes from its own knowledge: the item in its plan, pointers, design docs and recent notes. */
export async function workBrief(ctx: RunContext, id: string, designDirs?: string[]): Promise<string> {
  const items = (await readRegister(ctx.root, ctx.config.register)).items;
  const item = items.find((i) => i.id === id);
  if (!item) throw new Error(`no register item ${id}`);
  const ptrs = renderPointers(await gatherPointers(ctx.root, ctx.config.atlas?.source, item));
  const docs = designDocs(ctx.root, id, designDirs);
  const notes = (await readNotes(ctx.root, ctx.config.register)).slice(-5);
  return [
    brief(items, id, ptrs),
    docs.length ? `Design docs that name ${id}: ${docs.join(", ")}.` : "",
    notes.length ? `Recent friction notes:\n${notes.map((n) => `- ${n.text}`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
}

/** hs work: one item through the whole lifecycle. */
export async function work(ctx: RunContext, opts: WorkOptions, io: ActorIO): Promise<WorkResult> {
  const attempts: Attempt[] = [];
  const maxAttempts = opts.attempts ?? 2;
  const budget = opts.budget ?? 5;
  const lanes = await readLanes(ctx.root);
  // 1. The next item: the plan's best agent-owned item that no lane is already working on.
  const items = (await readRegister(ctx.root, ctx.config.register)).items;
  const busy = new Set(lanes.map((l) => l.item ?? l.id));
  const id = opts.item ?? plan(items).next.find((c) => c.for === "agent" && !busy.has(c.item.id))?.item.id;
  if (!id) return { status: "idle", attempts, cost: 0, reason: "no ready agent item" };
  // 2. A free worker: the named agent profile, else the first declared one.
  const worker = opts.profile ?? Object.keys(ctx.config.agent ?? {})[0];
  if (!worker) throw new Error("no agent profiles in .haystack ([agent.NAME])");
  // 3. The brief, and a lane to work in (reused when the item already has one).
  const goal = await workBrief(ctx, id, opts.designDirs);
  const lane = lanes.find((l) => l.id === id) ?? (await newLane(ctx.root, id, { item: id, trunk: ctx.config.land?.trunk, cloneUnderMb: ctx.config.land?.clone_under_mb }));
  let cost = 0;
  let sendBack = "";
  const escalate = async (reason: string): Promise<WorkResult> => {
    // 6. Escalate: a note a person triages; the lane stays for them to look at.
    await addNote(ctx.root, ctx.config.register ?? {}, `hs work escalated ${id} (lane ${lane.id}, ${worker}): ${reason}`, "haystack");
    return { status: "escalated", item: id, worker, attempts, cost, reason };
  };
  while (attempts.length < maxAttempts) {
    if (cost >= budget) return escalate(`spent $${cost.toFixed(2)} of a $${budget} budget`);
    const r = await agentRun(ctx, { lane: lane.id, profile: worker, goal: goal + sendBack }, io);
    const out = r.outputs as { cost_usd?: number; reason?: string; gates?: { name: string; status: string }[] };
    cost += out.cost_usd ?? 0;
    const attempt: Attempt = { run: r.run, status: r.status, cost: out.cost_usd };
    attempts.push(attempt);
    if (r.status === "passed") {
      // 4. Land it.
      const l = await land(ctx, [lane.id]);
      attempt.landing = l.status;
      if (l.status === "landed") {
        await removeLane(ctx.root, lane.id, { force: true });
        return { status: "landed", item: id, worker, attempts, cost };
      }
      const failed = l.gate?.failures ?? [];
      attempt.reason = `landing ${l.status}${failed.length ? ` (${failed.join("; ")})` : ""}${l.changes.some((c) => c.status === "conflict") ? "; conflicts with trunk" : ""}`;
    } else {
      const gates = (out.gates ?? []).filter((g) => g.status !== "passed").map((g) => g.name);
      attempt.reason = out.reason ?? `agent run ${r.status}${gates.length ? ` (${gates.join(", ")})` : ""}`;
    }
    // 5. Send it back to the agent, in the same lane, with what went wrong.
    sendBack = `\n\nSent back: your previous attempt (${attempt.run}) did not land: ${attempt.reason}. Your earlier commits are on this lane; fix what failed.`;
  }
  return escalate(`${attempts.length} attempt(s) did not land; last: ${attempts.at(-1)?.reason}`);
}

export function renderWork(w: WorkResult): string {
  return [
    `hs work ${w.status}${w.item ? ` ${w.item}` : ""}${w.worker ? ` by ${w.worker}` : ""}${w.reason ? `: ${w.reason}` : ""}`,
    ...w.attempts.map((a, i) => `  ${i + 1}. ${a.run} ${a.status}${a.landing ? `, landing ${a.landing}` : ""}${a.reason ? `: ${a.reason}` : ""}`),
    w.cost ? `  cost $${w.cost.toFixed(2)}` : "",
  ].filter(Boolean).join("\n");
}
