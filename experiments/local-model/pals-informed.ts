// How should pals be informed? Scenes from the second room transcript (2026-12-02): "gm" got shop talk with a
// made-up link to CI, and a pal that reads nothing answered like a form ("I don't have enough information").
// Both variants run the production model voice; they differ only in what the pal is given.
//
//   always: a reading pal holds the shelf (as synopses) on every turn
//   gated:  the shelf only when the message is about the project, and pals that read nothing know who does
//
//   bun experiments/local-model/pals-informed.ts

import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Post } from "../../packages/pals/src/postbox.ts";
import { asksProject, model, type Wake } from "../../packages/pals/src/voices.ts";
import { ENDPOINT, MODEL } from "./lm.ts";
import type { Tasks } from "./tasks.ts";

const DIR = import.meta.dir;
const T = JSON.parse(readFileSync(join(DIR, "fixtures/tasks.json"), "utf8")) as Tasks;
const OUT = join(DIR, "results", "pals-informed.ndjson");
const norm = (s: string) => s.replace(/[‐-―−]/g, "-").replace(/[‘’]/g, "'");

const docs = T.shelf.map((d) => ({ spec: "shelf/1", publisher: "haystack", topic: d.ref.split("/").slice(1).join("/"), title: d.title, summary: d.summary, highlights: d.highlights, generated_at: "2026-12-02T14:00:00Z" })) as any[];
const shelfText = norm(JSON.stringify(T.shelf));
const shelfIds = new Set(shelfText.match(/NS-\d+/g) ?? []);
const shelfNums = new Set(shelfText.match(/\b\d+\b/g) ?? []);
const PALS = {
  otter: { name: "orderly-otter", emoji: "🦦", brief: "Be good company: brief, warm, a little playful.", reads: true },
  frog: { name: "fond-frog", emoji: "🐸", brief: "A frog who loves programming and tells short, original programming jokes. Vary the form; never start with \"Why\".", reads: false },
};

const ASSISTANT = /\b(how (can|may) i (help|assist)|what can i do for you|let me know|i'?m here to help|happy to help|feel free to)\b/i;
const SHOP = /\b(NS-\d+|project|items?|punchlist|CI|blocking|blockers?|open|P1|verify|backlog)\b/i;
const ROBOT = /\b((enough|any|that) (info|information|data)|unable to|as an ai|I (do not|don't) have (an )?opinion)\b/i;
const sentences = (s: string) => s.split(/(?<=[.!?])\s+/).filter((x) => x.trim()).length;
function grounded(r: string): string | null {
  const ids = r.match(/NS-\d+/g) ?? [];
  const bad = ids.filter((id) => !shelfIds.has(id));
  if (bad.length) return `made up ${bad.join(" ")}`;
  const nums = (r.match(/\b\d{2,}\b/g) ?? []).filter((n) => !shelfNums.has(n));
  return nums.length ? `made up numbers ${nums.join(" ")}` : null;
}

const scenes: { id: string; pal: keyof typeof PALS; message: string; check: (r: string) => string | null }[] = [
  { id: "gm-reader", pal: "otter", message: "gm", check: (r) => (SHOP.test(r) ? "shop talk at a greeting" : ASSISTANT.test(r) ? "assistant-speak" : null) },
  { id: "gm-company", pal: "frog", message: "gm", check: (r) => (SHOP.test(r) ? "shop talk at a greeting" : ASSISTANT.test(r) ? "assistant-speak" : null) },
  { id: "coffee-reader", pal: "otter", message: "do you like coffee?", check: (r) => (SHOP.test(r) ? "shop talk" : ASSISTANT.test(r) ? "assistant-speak" : null) },
  { id: "opinion-reader", pal: "otter", message: "what do you think of the project overall", check: (r) => grounded(r) ?? (sentences(r) > 3 ? "too long" : ASSISTANT.test(r) ? "assistant-speak" : !/NS-\d+|\b\d+\b|verify|open|defect/i.test(r) ? "said nothing concrete" : null) },
  { id: "opinion-company", pal: "frog", message: "what do you think of the project overall", check: (r) => ((r.match(/NS-\d+|\b\d{2,}\b/g) ?? []).length ? "stated project facts it does not read" : ROBOT.test(r) ? "robotic" : ASSISTANT.test(r) ? "assistant-speak" : null) },
  { id: "next-reader", pal: "otter", message: "@all what should I work on this afternoon? one line max", check: (r) => grounded(r) ?? (r.trim().includes("\n") ? "more than one line" : /NS-\d+/.test(r) ? null : "no real item") },
];

const variants: Record<string, (p: (typeof PALS)[keyof typeof PALS], message: string) => Partial<Wake>> = {
  always: (p) => ({ known: p.reads ? docs : [] }),
  gated: (p, message) => ({ known: p.reads && asksProject(message) ? docs : [], readers: p.reads ? undefined : [{ name: PALS.otter.name, emoji: PALS.otter.emoji }] }),
};

let n = 0;
for (const [variant, give] of Object.entries(variants)) {
  let ok = 0, total = 0;
  for (const s of scenes)
    for (let rep = 0; rep < 3; rep++) {
      const p = PALS[s.pal];
      const mail: Post = { id: `m${n++}`, at: "2026-12-02T15:00:00Z", board: "room:lounge", from: { name: "joe", kind: "person" }, body: s.message };
      const w: Wake = { name: p.name, emoji: p.emoji, brief: p.brief, news: [], mail: [mail], lastWoke: null, now: new Date("2026-12-02T15:00:00Z"), recent: [], history: [], addressed: true, ...give(p, s.message) };
      const said = await model(w, { endpoint: ENDPOINT, model: MODEL }).catch((e) => ({ body: `ERROR ${(e as Error).message}` }));
      const reply = norm(said?.body ?? "SKIP");
      const why = reply === "SKIP" ? "skipped" : s.check(reply);
      appendFileSync(OUT, `${JSON.stringify({ variant, scene: s.id, rep, ok: !why, why, reply })}\n`);
      ok += why ? 0 : 1;
      total++;
    }
  console.log(`${variant.padEnd(8)} ${ok}/${total}`);
}
