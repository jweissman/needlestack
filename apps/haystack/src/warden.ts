// The burnzone and the fire warden.
//
// The burnzone is the tranche of the register an agent may work with nobody watching. An item is in it when:
//   - an agent owns it and it is ready (its needs are closed, nothing works it);
//   - it is not a P0 (a stop-the-line item gets a person's eye) and not a decision (kind direction);
//   - its capability is not protected ([burnzone] protect, default security);
//   - it says enough to check: it names a file or a place, or its capability has pins, or a judge waits for it.
// Everything else is "near", with the one thing that keeps it out, so grooming knows what to fix.
// There are no flags in the burnzone: an item lands behind the same gates as any other, or not at all.
//
// The fire warden keeps the work moving. One round reads what is already there and says, in order, what to do next
// (hs warden). With --apply it does the first few itself, all of them hs commands:
//   1. the base must be green (verify), or nothing else happens;
//   2. a sprint must be running (hs sprint plan --apply), and an ended one cycled (hs sprint cycle);
//   3. lanes that carry work land oldest first, highest priority first; lanes far behind trunk are named;
//   4. each stream keeps `per` lanes going, from the burnzone, sprint items first.
// It is a composition of hs's own views: doctor, sprint, lanes, burnzone. A local model can run it from one line.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { RunContext } from "./execute.ts";
import { facetOf } from "./health.ts";
import { listLanes, type LaneView } from "./lanes.ts";
import { plan } from "./plan.ts";
import { readNominations } from "./intake.ts";
import { readRegister, type Item } from "./register.ts";
import { currentSprint, readSprints, sprintLift, streamOf, streamsOf } from "./sprint.ts";
import { localState } from "./ledger.ts";

export interface Burnable {
  id: string;
  what: string;
  pri: string;
  stream: string;
  score: number;
  /** Why it is in: what makes it checkable. */
  checkable: string[];
  inSprint: boolean;
}

export interface Near {
  id: string;
  what: string;
  /** The one thing that keeps it out. */
  out: string;
}

const NAMES_A_PLACE = /\b[\w./-]+\.(ts|tsx|js|md|toml|json)\b|\b(apps|packages|src|test|docs)\/[\w./-]+/;
const HAS_EXAMPLE = /["'`][^"'`]{3,}["'`]|→|->|e\.g\.|for example|so '[^']+'/i;

export async function burnzone(ctx: RunContext): Promise<{ in: Burnable[]; near: Near[] }> {
  const { items } = await readRegister(ctx.root, ctx.config.register);
  const protect = new Set((ctx.config as { burnzone?: { protect?: string[] } }).burnzone?.protect ?? ["security"]);
  const lanes = await listLanes(ctx.root).catch(() => [] as LaneView[]);
  const worked = new Set(lanes.map((l) => l.item ?? l.id));
  const lift = sprintLift(ctx.root, ctx.config);
  const p = plan(items, undefined, readNominations(ctx.root), lift);
  const pinned = await pinnedCapabilities(ctx, items);
  const which = streamOf(streamsOf(ctx.config), ctx.config.health);
  const judges = localState(ctx.root, "judges");
  const inZone: Burnable[] = [];
  const near: Near[] = [];
  const consider = (i: Item, score: number, ready: string | null) => {
    const out =
      ready ??
      (i.kind === "direction"
        ? "a decision, not work"
        : i.owner !== "agent"
          ? `owned by ${i.owner || "nobody"}`
          : worked.has(i.id)
            ? "a lane already works it"
            : /^P0$/i.test(i.pri)
              ? "P0: a person watches stop-the-line items"
              : i.capability && protect.has(i.capability)
                ? `in protected capability ${i.capability}`
                : null);
    const checkable = [
      NAMES_A_PLACE.test(i.what) ? "names a place" : "",
      HAS_EXAMPLE.test(i.what) ? "has an example" : "",
      i.capability && pinned.has(i.capability) ? `${i.capability} has pins` : "",
      existsSync(join(judges, `${i.id}.test.ts`)) ? "a judge waits" : "",
    ].filter(Boolean);
    if (out) return near.push({ id: i.id, what: i.what, out });
    // Confident enough to leave alone: it says where (a file, or a judge waits), and how to tell (an example, or pins).
    const where = checkable.includes("names a place") || checkable.includes("a judge waits");
    const how = checkable.includes("has an example") || checkable.some((c) => c.endsWith("has pins"));
    if (!where || !how) return near.push({ id: i.id, what: i.what, out: !where ? "says not where: name the file it changes" : "says not how to tell: give an example" });
    // One change, not several: an item that runs past a few sentences is a story to split first.
    if (i.what.length > 320 && !checkable.includes("a judge waits")) return near.push({ id: i.id, what: i.what, out: "too big for one lane: split it" });
    inZone.push({ id: i.id, what: i.what, pri: i.pri, stream: which(i), score: score + 5 * checkable.length, checkable, inSprint: !!lift?.ids.has(i.id) });
  };
  for (const c of p.next) consider(c.item as Item, c.score, c.for === "human" && c.item.owner === "agent" ? "a failed attempt waits for a person" : null);
  for (const b of p.blocked) near.push({ id: b.item.id, what: b.item.what, out: `waits on ${b.on.join(", ")}` });
  inZone.sort((a, b) => Number(b.inSprint) - Number(a.inSprint) || b.score - a.score);
  return { in: inZone, near };
}

async function pinnedCapabilities(ctx: RunContext, items: Item[]): Promise<Set<string>> {
  try {
    const { allCapabilities } = await import("./atlas.ts");
    const { readAtlas } = await import("./facts.ts");
    const { atlas } = await readAtlas(ctx.root, ctx.config, items);
    return new Set([...allCapabilities(atlas).values()].filter(({ cap }) => (cap.pins ?? []).length || (cap.provided ?? []).length).map(({ cap }) => cap.id));
  } catch {
    return new Set();
  }
}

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
  const { verify } = await import("./execute.ts");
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

export function renderBurnzone(z: { in: Burnable[]; near: Near[] }, all = false): string {
  const out = [`BURNZONE  ${z.in.length} item(s) an agent may work unattended · ${z.near.length} near`, ""];
  for (const b of z.in) out.push(`  ${b.inSprint ? "★" : " "} ${b.id.padEnd(8)} ${b.pri.padEnd(3)} ${b.stream.padEnd(13)} ${b.what.slice(0, 70)}`, `${" ".repeat(16)}${b.checkable.join(" · ")}`);
  const groups = new Map<string, string[]>();
  for (const n of z.near) groups.set(n.out.replace(/ [A-Z]+-\d+.*$/, "").replace(/waits on .*/, "waits on other items"), [...(groups.get(n.out.replace(/ [A-Z]+-\d+.*$/, "").replace(/waits on .*/, "waits on other items")) ?? []), n.id]);
  out.push("", "  near, and what keeps them out:");
  for (const [why, ids] of [...groups].sort((a, b) => b[1].length - a[1].length)) out.push(`    ${String(ids.length).padStart(3)}  ${why}${all ? `: ${ids.join(" ")}` : `  (${ids.slice(0, 5).join(" ")}${ids.length > 5 ? " …" : ""})`}`);
  out.push("", "  ★ in the running sprint · no flags: each lands behind the same gates as any change, or not at all");
  return out.join("\n");
}

export { facetOf };
