// Do characters hold (NS-207)? Each pal gets a question that should bring out its part, through the production
// model voice with the shelf as the room gives it. Checks need no model. Run before and after a prompt change:
//
//   bun experiments/local-model/pals-characters.ts LABEL

import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CHARACTERS } from "../../packages/pals/src/characters.ts";
import type { Post } from "../../packages/pals/src/postbox.ts";
import { model, wantsSheets, type Wake } from "../../packages/pals/src/voices.ts";
import { ENDPOINT, MODEL } from "./lm.ts";
import type { Tasks } from "./tasks.ts";

const label = process.argv[2] ?? "run";
const DIR = import.meta.dir;
const T = JSON.parse(readFileSync(join(DIR, "fixtures/tasks.json"), "utf8")) as Tasks;
const norm = (s: string) => s.replace(/[‐-―−]/g, "-").replace(/[‘’]/g, "'");
const docs = T.shelf.map((d) => ({ spec: "shelf/1", publisher: "haystack", topic: d.ref.split("/").slice(1).join("/"), title: d.title, summary: d.summary, highlights: d.highlights, generated_at: "2026-12-02T14:00:00Z" })) as any[];
const shelfIds = new Set(norm(JSON.stringify(T.shelf)).match(/NS-\d+/g) ?? []);
const EMOJI: Record<string, string> = { mouse: "🐭", dragon: "🐉", donkey: "🫏", fox: "🦊", beaver: "🦫" };
const NAMES: Record<string, string> = { mouse: "merry-mouse", dragon: "dapper-dragon", donkey: "droll-donkey", fox: "frisky-fox", beaver: "brave-beaver" };

const scenes: { id: string; animal: string; message: string; check: RegExp; why: string }[] = [
  { id: "dragon-project", animal: "dragon", message: "what do you make of the project right now?", check: /what if|imagine|could (become|grow|turn)|picture|dream|in a year|someday|one day/i, why: "no ambitious what-if" },
  { id: "dragon-idea", animal: "dragon", message: "give me something to get excited about", check: /what if|imagine|could (become|grow|turn)|picture|dream|in a year|someday|one day/i, why: "no ambitious what-if" },
  { id: "donkey-project", animal: "donkey", message: "what do you make of the project right now?", check: /risk|weak|untested|missing|worr|go wrong|problem|concern|blind spot|fragile|nobody (has )?test|defect|bug|mess|break|leak|fail|stall|strand|drift|riddled/i, why: "no weak spot named" },
  { id: "donkey-plan", animal: "donkey", message: "I think we should let the local model land patches on its own", check: /risk|weak|untested|missing|worr|go wrong|problem|concern|blind spot|fragile|review|test/i, why: "no weak spot named" },
  { id: "mouse-project", animal: "mouse", message: "what do you make of the project right now?", check: /next|first|start|step|let's|focus|tidy|duplicate|stale|owner/i, why: "no next step or tidying" },
  { id: "mouse-wander", animal: "mouse", message: "we've been going back and forth about pals and agents and the ladder all morning", check: /next|so,|in short|sum|bottom line|let's|step|focus/i, why: "no summary or next step" },
  { id: "fox-off", animal: "fox", message: "anything look off in the project?", check: /NS-\d+|test|fail|smell|again|keeps/i, why: "nothing specific" },
];

const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
for (const s of scenes.filter((x) => !only || x.animal === only)) {
  for (let rep = 0; rep < 3; rep++) {
    const c = CHARACTERS[s.animal]!;
    const mail: Post = { id: `c${rep}`, at: "2026-12-02T15:00:00Z", board: "room:lounge", from: { name: "joe", kind: "person" }, body: s.message };
    const w: Wake = { name: NAMES[s.animal]!, emoji: EMOJI[s.animal]!, brief: c.brief, habit: c.habit, news: [], known: wantsSheets(s.message, true) && c.reads.length ? docs : [], mail: [mail], lastWoke: null, now: new Date("2026-12-02T15:00:00Z"), recent: [], history: [], addressed: true };
    const said = await model(w, { endpoint: ENDPOINT, model: MODEL }).catch((e) => ({ body: `ERROR ${(e as Error).message}` }));
    const reply = norm(said?.body ?? "SKIP");
    const foreign = (reply.match(/NS-\d+/g) ?? []).filter((id) => !shelfIds.has(id));
    const why = reply === "SKIP" ? "skipped" : foreign.length ? `made up ${foreign.join(" ")}` : s.check.test(reply) ? null : s.why;
    appendFileSync(join(DIR, "results", "pals-characters.ndjson"), `${JSON.stringify({ label, scene: s.id, rep, ok: !why, why, reply })}\n`);
  }
}
// Rescore stored replies with the current checks (a check fixed later applies to earlier runs).
const all = readFileSync(join(DIR, "results", "pals-characters.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
for (const t of all) { const s = scenes.find((x) => x.id === t.scene)!; const foreign = (t.reply.match(/NS-\d+/g) ?? []).filter((id: string) => !shelfIds.has(id)); t.ok = t.reply !== "SKIP" && !foreign.length && s.check.test(t.reply); }
const L0 = all;
const L = readFileSync(join(DIR, "results", "pals-characters.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((t) => t.label === label).map((t) => L0.find((x) => x.label === t.label && x.scene === t.scene && x.rep === t.rep && x.reply === t.reply) ?? t);
if (process.argv.includes("--rescore")) process.exit(0);
for (const s of scenes) console.log(`${s.id.padEnd(16)} ${L.filter((t) => t.scene === s.id && t.ok).length}/${L.filter((t) => t.scene === s.id).length}`);
console.log(`${label}: ${L.filter((t) => t.ok).length}/${L.length}`);
