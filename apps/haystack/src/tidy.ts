// Tidying to do in the register, by plain arithmetic (no model): open items that read alike, open items with no
// owner, open items in no capability. Published as haystack/<project>/tidy for the mouse (and anyone) to read.
// Look-alikes are a shortlist to look at, not a verdict: embeddings or a person decide (NS-199).

import { stateIn } from "./effective.ts";
import { ownerless } from "./register-item.ts";
import type { Item } from "./register.ts";

const STOP = new Set(
  "a an the and or but so of to in on at for with by from as is are was be been it its it's this that these those there what when which who how not no yes do does did have has had can could should would will may might must one each every any all more most other into than then them they their our we you your i".split(" "),
);
export const words = (t: string) => new Set((t.toLowerCase().replace(/[‐-―]/g, "-").match(/[a-z][a-z0-9'-]{2,}/g) ?? []).filter((w) => !STOP.has(w)));

/** How much two texts share: common meaningful words over the smaller set's size. */
export function overlap(a: string, b: string): number {
  const x = words(a), y = words(b);
  if (x.size < 3 || y.size < 3) return 0;
  return [...x].filter((w) => y.has(w)).length / Math.min(x.size, y.size);
}

/** NS-417: the items most like TEXT by shared words, best first (score above 0 only). Initiatives are not compared. */
export function similar(text: string, items: Item[], top = 5): { id: string; what: string; state: string; score: number }[] {
  return items
    .filter((i) => !i.id.startsWith("I-") && i.kind !== "initiative")
    .map((i) => ({ id: i.id, what: i.what, state: i.state, score: Math.round(overlap(text, i.what) * 100) / 100 }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || Number(a.state === "closed") - Number(b.state === "closed"))
    .slice(0, top);
}

/**
 * The items worth asking a model about: the `most` that share the most words with TEXT. Embedding all of this register's 670 items took 5.8 s of every
 * `register add`; 80 take 0.6 s and hold 193 of its 198 look-alike pairs. A text of one or two words shares too few to rank by: the newest are taken.
 */
export function shortlist(text: string, items: Item[], most = 80): Item[] {
  if (items.length <= most) return items;
  const close = new Set(similar(text, items, most).map((s) => s.id));
  return close.size ? items.filter((i) => close.has(i.id)) : items.slice(-most);
}

/** The bar `hs tidy` uses for "reads alike", and `hs register add` warns above. */
export const LOOKALIKE = 0.4;

export interface Tidy {
  lookalikes: { a: string; b: string; overlap: number }[];
  ownerless: string[];
  unplaced: string[];
  /** NS-375: items still open whose words say a part is done, with what to propose: the commands are for a person to edit and run. */
  mixed: { id: string; says: string; propose: string[] }[];
}

/** "Partly: …", "Partly (15 Nov): …", "partly done": the forms people write (Kyrie's register, 2026-12-22). A bare "partly" is a word like another. */
const PARTLY = /\b(?:partly|partially)(?:\s*\([^)]*\))?\s*:|\b(?:partly|partially) (?:done|built|landed|fixed|shipped)\b/i;

function mixed(i: Item): Tidy["mixed"][number] | undefined {
  const at = PARTLY.exec(i.what);
  if (!at && !(/\[x\]/i.test(i.what) && /\[ \]/.test(i.what))) return undefined;
  const says = at ? i.what.slice(at.index).replace(/\s+/g, " ") : "some boxes ticked, some not";
  const same = [`--kind ${i.kind}`, i.pri && `--pri ${i.pri}`, i.capability && `--capability ${i.capability}`].filter(Boolean).join(" ");
  return { id: i.id, says: says.length > 120 ? `${says.slice(0, 119)}…` : says, propose: [`hs register add --what "the rest of ${i.id}: …" ${same}`, `hs register set ${i.id} --what "the part that is done" --state closed --reason "the rest is its own item"`] };
}

export function tidy(items: Item[], threshold = LOOKALIKE): Tidy {
  const state = stateIn(items);
  const work = items.filter((i) => i.state !== "closed" && !i.id.startsWith("I-") && i.kind !== "initiative");
  // A held item can still be the twin of an open one; what it lacks is asked of it when it is taken up again (NS-816).
  const open = work.filter((i) => state(i) !== "held");
  const lookalikes: Tidy["lookalikes"] = [];
  // Each text is split once, and each word knows the items before this one that hold it: pairs that share nothing are never looked at (NS-725).
  const sets = work.map((i) => words(i.what));
  const holds = new Map<string, number[]>();
  const pairs: [x: number, y: number, o: number][] = [];
  for (let y = 0; y < work.length; y++) {
    const shared = new Map<number, number>();
    for (const w of sets[y]!) {
      const before = holds.get(w);
      for (const x of before ?? []) shared.set(x, (shared.get(x) ?? 0) + 1);
      if (before) before.push(y);
      else holds.set(w, [y]);
    }
    if (sets[y]!.size < 3) continue;
    for (const [x, n] of shared) {
      const o = n / Math.min(sets[x]!.size, sets[y]!.size);
      if (sets[x]!.size >= 3 && o >= threshold) pairs.push([x, y, o]);
    }
  }
  for (const [x, y, o] of pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1])) lookalikes.push({ a: work[x]!.id, b: work[y]!.id, overlap: Math.round(o * 100) / 100 });
  lookalikes.sort((p, q) => q.overlap - p.overlap);
  return {
    lookalikes: lookalikes.slice(0, 10),
    ownerless: open.filter(ownerless).map((i) => i.id),
    unplaced: open.filter((i) => !i.capability).map((i) => i.id),
    mixed: open.flatMap((i) => mixed(i) ?? []),
  };
}

/** hs tidy: grooming to do, in words. Look-alikes are a shortlist by shared words, not duplicates for sure. */
export function renderTidy(t: Tidy, items: Item[]): string {
  const what = (id: string) => items.find((i) => i.id === id)?.what ?? "";
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const out = [`TIDY  ${t.lookalikes.length} look-alike pair${t.lookalikes.length === 1 ? "" : "s"} · ${t.ownerless.length} with no owner · ${t.unplaced.length} with no capability`];
  if (t.lookalikes.length) {
    out.push("", "  look alike (shared words; check, then merge or reword one)");
    for (const l of t.lookalikes) out.push(`    ${l.a.padEnd(8)} ${cut(what(l.a), 44).padEnd(44)}  ~ ${l.b.padEnd(8)} ${cut(what(l.b), 44)}`);
  }
  if (t.ownerless.length) out.push("", `  no owner      ${t.ownerless.slice(0, 16).join(" ")}${t.ownerless.length > 16 ? ` … ${t.ownerless.length - 16} more` : ""}`);
  if (t.unplaced.length) out.push(`  no capability ${t.unplaced.slice(0, 16).join(" ")}${t.unplaced.length > 16 ? ` … ${t.unplaced.length - 16} more` : ""}`);
  if (t.mixed.length) {
    out.push("", "  partly done (close the part that is proven, and give the rest a row of its own; nothing here is applied)");
    for (const m of t.mixed) out.push(`    ${m.id.padEnd(8)} ${m.says}`, ...m.propose.map((p) => `             ${p}`));
  }
  if (!t.lookalikes.length && !t.ownerless.length && !t.unplaced.length && !t.mixed.length) out.push("  ✓ nothing to tidy");
  return out.join("\n");
}
