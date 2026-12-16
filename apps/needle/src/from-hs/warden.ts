// The fire warden keeps the work moving. One round reads what is already there and says, in order, what to do next
// (hs warden). With --apply it does the first few itself, all of them hs commands:
//   1. the base must be green (verify), or nothing else happens;
//   2. a sprint must be running (hs sprint plan --apply), and an ended one cycled (hs sprint cycle);
//   3. lanes that carry work land oldest first, highest priority first; lanes far behind trunk are named;
//   4. each stream keeps `per` lanes going, from the burnzone, sprint items first.
// It is a composition of hs's own views: doctor, sprint, lanes, burnzone. A local model can run it from one line.

import type { RunContext } from "../../../haystack/src/execute.ts";
import { listLanes, type LaneView } from "../../../haystack/src/lanes.ts";
import { readRegister } from "../../../haystack/src/register.ts";
import { currentSprint, readSprints, streamOf, streamsOf } from "../../../haystack/src/sprint.ts";
import { burnzone } from "../../../haystack/src/warden.ts";

export interface Step {
  /** What it is for, in a few words. */
  why: string;
  /** The hs command, as argv after `hs`. */
  argv: string[];
  /** Safe to run unattended (reads, or work behind the gates). */
  auto: boolean;
}

export interface Round {
  base: "green" | "red" | "unknown";
  sprint?: string;
  lanes: { id: string; ahead: number; behind: number; item?: string }[];
  steps: Step[];
  notes: string[];
}

/** One round of the fire warden: what to do next, in order. Nothing runs here. */
export async function round(ctx: RunContext, o: { per?: number; profile?: string; now?: Date } = {}): Promise<Round> {
  const notes: string[] = [];
  const steps: Step[] = [];
  const { verify } = await import("../../../haystack/src/execute.ts");
  const v = await verify(ctx);
  const base = v.failures.length ? "red" : "green";
  if (base === "red") {
    steps.push({ why: `the base is red: ${v.failures[0]}`, argv: ["verify"], auto: true });
    notes.push("Nothing else starts until verify passes: a red base makes every agent's attempt look like its own failure.");
    return { base, lanes: [], steps, notes };
  }
  const today = (o.now ?? new Date()).toISOString().slice(0, 10);
  const sp = currentSprint(ctx.root, ctx.config, o.now);
  const last = readSprints(ctx.root, ctx.config).filter((s) => !s.closed).at(-1);
  if (!sp && last && last.end < today) steps.push({ why: `${last.id} ended ${last.end}`, argv: ["sprint", "cycle", "--apply"], auto: false });
  else if (!sp && streamsOf(ctx.config).length) steps.push({ why: "no sprint is running", argv: ["sprint", "plan", "--apply"], auto: false });

  // Traffic: lanes carrying work land one at a time, highest priority first, then oldest; far-behind lanes are named.
  const { items } = await readRegister(ctx.root, ctx.config.register);
  const pri = (id?: string) => Number(/\d/.exec(items.find((i) => i.id === id)?.pri ?? "")?.[0] ?? 9);
  const lanes = (await listLanes(ctx.root).catch(() => [] as LaneView[])).filter((l) => l.claimed !== false && !l.missing);
  const STALE = 20;
  const evolution = (l: LaneView) => /-c\d+-v\d+$/.test(l.id);
  const stale = (l: LaneView) => (l.behind ?? 0) > STALE;
  const leftover: string[] = [];
  const old: string[] = [];
  const trials: string[] = [];
  const carrying = lanes.filter((l) => (l.ahead ?? 0) > 0).sort((a, b) => pri(a.item) - pri(b.item) || a.created.localeCompare(b.created));
  for (const l of lanes) {
    const item = items.find((i) => i.id === l.item);
    if (evolution(l)) trials.push(l.id);
    else if (item?.state === "closed" || (l.item && !item)) leftover.push(l.id);
    else if (stale(l) && (l.ahead ?? 0) > 0) old.push(`${l.id} (+${l.ahead} −${l.behind})`);
  }
  // Fresh lanes that carry work land first, one at a time; the gate decides each.
  for (const l of carrying.filter((l) => !evolution(l) && !stale(l) && !leftover.includes(l.id)))
    steps.push({ why: `land ${l.id} (${l.ahead} commit(s), ${items.find((i) => i.id === l.item)?.pri ?? "no item"}): the gate decides`, argv: ["land", l.id, "--dry-run"], auto: true });
  for (const id of leftover) steps.push({ why: `${id}'s item is closed or gone: the lane is leftover`, argv: ["lane", "remove", id, "--force", "--delete-branch"], auto: false });
  if (old.length) notes.push(`${old.length} lane(s) carry work but are more than ${STALE} commits behind trunk; a person rebases or drops each: ${old.slice(0, 6).join(", ")}${old.length > 6 ? " …" : ""}`);
  if (trials.length) notes.push(`${trials.length} evolution worktree(s) wait for review, not landing: ${trials.join(", ")} (hs evolve history)`);

  // Work: each stream keeps `per` lanes going, from the burnzone, sprint items first.
  const zone = await burnzone(ctx);
  const per = o.per ?? 1;
  const busy = new Map<string, number>();
  const which = streamOf(streamsOf(ctx.config), ctx.config.health);
  // A lane holds its stream's slot only while it can still land: stale, leftover and trial lanes do not.
  for (const l of lanes) {
    const i = items.find((x) => x.id === l.item);
    if (i && i.state !== "closed" && !stale(l) && !evolution(l)) busy.set(which(i), (busy.get(which(i)) ?? 0) + 1);
  }
  const started = new Set<string>();
  for (const b of zone.in) {
    if ((busy.get(b.stream) ?? 0) >= per || started.has(b.id)) continue;
    busy.set(b.stream, (busy.get(b.stream) ?? 0) + 1);
    started.add(b.id);
    steps.push({ why: `${b.stream}: ${b.id} ${b.pri}${b.inSprint ? ", in the sprint" : ""} (${b.checkable.join(", ")})`, argv: ["work", b.id, "--profile", o.profile ?? "local"], auto: true });
  }
  if (!zone.in.length) notes.push(`The burnzone is empty: ${zone.near.length} item(s) are near; hs burnzone says what keeps each out.`);
  return { base, sprint: sp?.id, lanes: lanes.map((l) => ({ id: l.id, ahead: l.ahead ?? 0, behind: l.behind ?? 0, item: l.item })), steps, notes };
}

export function renderRound(r: Round): string {
  const out = [`WARDEN  base ${r.base}${r.sprint ? ` · sprint ${r.sprint}` : " · no sprint"} · ${r.lanes.length} lane(s)`, ""];
  r.steps.forEach((s, k) => out.push(`  ${k + 1}. hs ${s.argv.join(" ")}`, `     ${s.why}${s.auto ? "" : "  (a person's call)"}`));
  if (!r.steps.length) out.push("  nothing to do: every stream has its lane, and nothing waits to land");
  if (r.notes.length) out.push("", ...r.notes.map((n) => `  · ${n}`));
  out.push("", "  hs warden --apply runs the first steps marked safe (--max N, default 1); the rest are for a person");
  return out.join("\n");
}
