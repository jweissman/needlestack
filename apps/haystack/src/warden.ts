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
