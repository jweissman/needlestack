// System one: decisions with no chat model at all. Local embeddings (nomic-embed-text) plus plain arithmetic.
//
// 1. Classify kind and capability by k-nearest neighbours and by nearest centroid, leave-one-out over every
//    labelled register item (the label of an item is predicted from all the others).
// 2. A similarity sweep over the whole register: near-duplicate pairs (to tell an agent "this reads like
//    NS-x; write it differently or merge") and first-order groups.
//
//   bun experiments/local-model/system-one.ts

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cosine, embed, EMBED } from "./lm.ts";
import type { Tasks } from "./tasks.ts";

const DIR = import.meta.dir;
const T = JSON.parse(readFileSync(join(DIR, "fixtures/tasks.json"), "utf8")) as Tasks;
mkdirSync(join(DIR, "results"), { recursive: true });

const items = T.items;
const started = performance.now();
const V = await embed(items.map((i) => `classification: ${i.what}`));
const S = await embed(items.map((i) => `clustering: ${i.what}`));
const embedMs = performance.now() - started;

// ---------- 1. classification, leave-one-out ----------

type Label = "kind" | "capability";
const labelled = (l: Label) => items.map((i, k) => ({ i, k })).filter(({ i }) => (l === "kind" ? ["defect", "friction", "requirement"].includes(i.kind) : !!i.capability));

function knn(l: Label, k: number) {
  const pool = labelled(l);
  let ok = 0;
  const miss: string[] = [];
  for (const q of pool) {
    const near = pool.filter((p) => p.k !== q.k).map((p) => ({ label: p.i[l]!, s: cosine(V[q.k]!, V[p.k]!) })).sort((a, b) => b.s - a.s).slice(0, k);
    const votes = new Map<string, number>();
    for (const n of near) votes.set(n.label, (votes.get(n.label) ?? 0) + n.s);
    const guess = [...votes].sort((a, b) => b[1] - a[1])[0]![0];
    if (guess === q.i[l]) ok++;
    else miss.push(`${q.i.id} ${q.i[l]}→${guess}`);
  }
  return { ok, n: pool.length, miss };
}

function centroid(l: Label) {
  const pool = labelled(l);
  let ok = 0;
  for (const q of pool) {
    const sums = new Map<string, { v: number[]; n: number }>();
    for (const p of pool) {
      if (p.k === q.k) continue;
      const s = sums.get(p.i[l]!) ?? { v: new Array(V[0]!.length).fill(0), n: 0 };
      V[p.k]!.forEach((x, d) => (s.v[d] += x));
      s.n++;
      sums.set(p.i[l]!, s);
    }
    const guess = [...sums].map(([label, s]) => ({ label, sim: cosine(V[q.k]!, s.v) })).sort((a, b) => b.sim - a.sim)[0]!.label;
    if (guess === q.i[l]) ok++;
  }
  return { ok, n: pool.length };
}

const majority = (l: Label) => {
  const pool = labelled(l);
  const counts = new Map<string, number>();
  for (const p of pool) counts.set(p.i[l]!, (counts.get(p.i[l]!) ?? 0) + 1);
  const top = Math.max(...counts.values());
  return { ok: top, n: pool.length };
};

const pct = (r: { ok: number; n: number }) => `${r.ok}/${r.n} (${Math.round((100 * r.ok) / r.n)}%)`;
const rows: string[] = ["| label | always the most common label | nearest centroid | 1-NN | 5-NN |", "| --- | --- | --- | --- | --- |"];
const misses: Record<string, string[]> = {};
for (const l of ["kind", "capability"] as Label[]) {
  const k5 = knn(l, 5);
  misses[l] = k5.miss;
  rows.push(`| ${l} | ${pct(majority(l))} | ${pct(centroid(l))} | ${pct(knn(l, 1))} | ${pct(k5)} |`);
}

// The 24 tasks the chat model sees (fixtures), scored the same way, for a like-for-like comparison.
const idx = new Map(items.map((i, k) => [i.id, k]));
let kindOk = 0, capOk = 0;
for (const c of T.classify) {
  const k = idx.get(c.id)!;
  const vote = (l: Label) => {
    const pool = labelled(l).filter((p) => p.k !== k);
    const near = pool.map((p) => ({ label: p.i[l]!, s: cosine(V[k]!, V[p.k]!) })).sort((a, b) => b.s - a.s).slice(0, 5);
    const votes = new Map<string, number>();
    for (const n of near) votes.set(n.label, (votes.get(n.label) ?? 0) + n.s);
    return [...votes].sort((a, b) => b[1] - a[1])[0]![0];
  };
  if (vote("kind") === c.kind) kindOk++;
  if (vote("capability") === c.capability) capOk++;
  appendFileSync(join(DIR, "results", "system-one.ndjson"), `${JSON.stringify({ task: "classify-24", case: c.id, kind: vote("kind"), capability: vote("capability"), expected: `${c.kind}/${c.capability}` })}\n`);
}
rows.push(`| on the 24 chat-model tasks (5-NN) | | | | kind ${kindOk}/24 · capability ${capOk}/24 |`);

// ---------- 2. similarity sweep ----------

const pairs: { a: string; b: string; s: number }[] = [];
for (let x = 0; x < items.length; x++)
  for (let y = x + 1; y < items.length; y++) pairs.push({ a: items[x]!.id, b: items[y]!.id, s: cosine(S[x]!, S[y]!) });
pairs.sort((p, q) => q.s - p.s);
const known = new Set(["NS-178|NS-108", "NS-108|NS-178", "NS-179|NS-79", "NS-79|NS-179", "NS-160|NS-50", "NS-50|NS-160", "NS-174|NS-147", "NS-147|NS-174"]);
const rank = (a: string, b: string) => pairs.findIndex((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a)) + 1;
const what = (id: string) => items.find((i) => i.id === id)!.what.slice(0, 90);

// Single-link groups above a threshold: first-order grouping, not a taxonomy.
function groups(threshold: number) {
  const parent = new Map(items.map((i) => [i.id, i.id]));
  const find = (x: string): string => (parent.get(x) === x ? x : find(parent.get(x)!));
  for (const p of pairs) if (p.s >= threshold) parent.set(find(p.a), find(p.b));
  const g = new Map<string, string[]>();
  for (const i of items) g.set(find(i.id), [...(g.get(find(i.id)) ?? []), i.id]);
  return [...g.values()].filter((x) => x.length > 1).sort((a, b) => b.length - a.length);
}

const out = [
  `# System one: embeddings only (${EMBED})`,
  "",
  `${items.length} register items embedded in ${(embedMs / 1000).toFixed(1)}s; everything else is arithmetic.`,
  "",
  "## Classification, leave-one-out over the whole register",
  "",
  ...rows,
  "",
  `5-NN kind misses: ${misses.kind!.slice(0, 20).join(", ")}`,
  "",
  "## The four known duplicates: where they rank among all pairs",
  "",
  ...[["NS-178", "NS-108"], ["NS-179", "NS-79"], ["NS-160", "NS-50"], ["NS-174", "NS-147"]].map(([a, b]) => `- ${a} ~ ${b}: rank ${rank(a!, b!)} of ${pairs.length}, similarity ${pairs[rank(a!, b!) - 1]!.s.toFixed(3)}`),
  "",
  "## The 25 most similar pairs",
  "",
  "| similarity | pair | known duplicate | a | b |",
  "| --- | --- | --- | --- | --- |",
  ...pairs.slice(0, 25).map((p) => `| ${p.s.toFixed(3)} | ${p.a} ~ ${p.b} | ${known.has(`${p.a}|${p.b}`) ? "yes" : ""} | ${what(p.a)} | ${what(p.b)} |`),
  "",
  // Single link chains everything together at 0.80 (one group of 160); 0.86 gives small, readable groups.
  "## First-order groups (single link at 0.86)",
  "",
  ...groups(0.86).slice(0, 20).map((g) => `- ${g.join(", ")}: ${g.slice(0, 3).map((id) => what(id).slice(0, 50)).join(" / ")}`),
];
writeFileSync(join(DIR, "results", "system-one.md"), `${out.join("\n")}\n`);
console.log(out.join("\n"));
