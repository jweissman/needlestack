// The library: what a pal may look things up in before it answers. The project's own README and docs (found where
// the shelf's sheets say the project lives), and the pals manual, so "how do I open the page?" gets the real
// command, not a guess. Reading only: files are read, never written, and nothing here can run anything.
//
// Retrieval is BM25 over sections (a heading and what follows it): deterministic, instant, no model needed. The
// index is cached in the postbox by each file's modification time, so a changed doc is read again and nothing else.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Glob } from "bun";
import { COMMANDS, HELP } from "./manual.ts";

export interface Passage {
  /** Where it is written: a file relative to its project, and the heading it sits under. */
  source: string;
  heading: string;
  text: string;
}

interface Chunk extends Passage {
  terms: Record<string, number>;
  length: number;
}

interface Index {
  files: Record<string, number>;
  chunks: Chunk[];
}

// Words that say nothing about which passage answers a question.
const STOP = new Set(
  "a an and are as at be but by can could do does for from has have how i if in into is it its me my of on or our should so that the their them then there these they this to us was we what when where which who why will with would you your about pals pal work works working use using get make need want thing things please tell know way difference differences between differ compare compared versus vs".split(" "),
);

/** Words that carry meaning, plurals folded ("ratchets" finds "ratchet"; "hourly" stays its own word). */
export function terms(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? [])
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .map((w) => (w.length > 5 && w.endsWith("ly") ? w.slice(0, -2) : w));
}

/**
 * How much a source is worth as an answer: the manual and the room's commands are the truth about pals; guides
 * explain; decision records and designs say what was decided once, and may have moved on.
 */
export function weight(source: string): number {
  if (source === "pals help" || source === "the room's /help" || source === "who lives here") return 1.6;
  if (/^docs\/(decisions|design)\/|^docs\/\d{4}-|^docs\/atlas\.md$/.test(source)) return 0.6;
  return 1;
}

const count = (words: string[]) => words.reduce<Record<string, number>>((m, w) => ((m[w] = (m[w] ?? 0) + 1), m), {});

/** Sections of a Markdown file: each heading with what follows, long ones split at paragraphs. */
export function sections(text: string, source: string, most = 1400): Passage[] {
  const out: Passage[] = [];
  const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? source;
  let heading = title;
  let body: string[] = [];
  const flush = () => {
    const whole = body.join("\n").trim();
    body = [];
    if (!whole) return;
    let part = "";
    for (const para of whole.split(/\n{2,}/)) {
      if (part && part.length + para.length > most) (out.push({ source, heading, text: part }), (part = ""));
      part = part ? `${part}\n\n${para}` : para.slice(0, most * 2);
    }
    if (part) out.push({ source, heading, text: part });
  };
  for (const line of text.split("\n")) {
    const h = /^#{1,4}\s+(.+)$/.exec(line);
    if (h) {
      flush();
      heading = h[1]!.trim() === title ? title : `${title} › ${h[1]!.trim()}`;
    } else body.push(line);
  }
  flush();
  return out;
}

/** The manual's commands, and the room's slash commands, one passage each. */
export function manual(help = HELP, slash: [string, string][] = COMMANDS): Passage[] {
  const out: Passage[] = slash.map(([cmd, about]) => ({ source: "the room's /help", heading: cmd, text: `${cmd}  ${about} (type it in the room)` }));
  let current: string[] = [];
  const flush = () => {
    if (current.length) out.push({ source: "pals help", heading: current[0]!.trim().split(/\s{2,}/)[0]!, text: current.join("\n").trim() });
    current = [];
  };
  for (const line of help.split("\n")) {
    if (/^ {2}pals\b/.test(line)) (flush(), current.push(line));
    else if (/^ {10,}\S/.test(line) && current.length) current.push(line);
    else flush();
  }
  flush();
  return out;
}

// The docs worth reading: the README and the docs folder, not the register (items come from the items sheet) or
// raw records (cold reports, notes, sprints), which would crowd out the explanations.
const DOCS = ["README.md", "docs/**/*.md", "apps/*/README.md"];
const SKIP = /^docs\/(register|notes)\.md$|^docs\/(cold|sprints)\//;

function filesOf(root: string): string[] {
  const out = new Set<string>();
  for (const pattern of DOCS) for (const f of new Glob(pattern).scanSync({ cwd: root, dot: false })) if (!SKIP.test(f)) out.add(f);
  return [...out].sort().slice(0, 600);
}

function index(home: string, root: string): Index {
  const dir = join(home, "library");
  const file = join(dir, `${createHash("sha1").update(root).digest("hex").slice(0, 12)}.json`);
  const files = Object.fromEntries(filesOf(root).map((f) => [f, statSync(join(root, f)).mtimeMs]));
  if (existsSync(file)) {
    try {
      const cached = JSON.parse(readFileSync(file, "utf8")) as Index;
      const same = Object.keys(files).length === Object.keys(cached.files).length && Object.entries(files).every(([f, t]) => cached.files[f] === t);
      if (same) return cached;
    } catch {}
  }
  const chunks: Chunk[] = [];
  for (const f of Object.keys(files))
    for (const p of sections(readFileSync(join(root, f), "utf8"), relative(root, join(root, f)))) {
      // A heading's words count twice: "Install" under "## Install" says more than in passing.
      const words = [...terms(p.heading), ...terms(p.heading), ...terms(p.text)];
      chunks.push({ ...p, terms: count(words), length: words.length });
    }
  const built = { files, chunks };
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify(built));
  } catch {}
  return built;
}

/** BM25 over chunks: the best few for a question, and only those that score near the best. */
export function rank(chunks: Chunk[], question: string, most = 3): Passage[] {
  const q = [...new Set(terms(question))];
  if (!q.length || !chunks.length) return [];
  const avg = chunks.reduce((s, c) => s + c.length, 0) / chunks.length;
  const df = Object.fromEntries(q.map((t) => [t, chunks.filter((c) => c.terms[t]).length]));
  const idf = (t: string) => Math.log(1 + (chunks.length - df[t]! + 0.5) / (df[t]! + 0.5));
  const whole = q.reduce((s, t) => s + idf(t), 0);
  // How much of the question a passage holds, weighted by how rare each word is ("pizza" outweighs "best").
  const cover = (c: Chunk) => q.filter((t) => c.terms[t]).reduce((s, t) => s + idf(t), 0) / whole;
  const scored = chunks
    .map((c) => {
      let bm25 = 0;
      for (const t of q) {
        const f = c.terms[t] ?? 0;
        if (!f) continue;
        bm25 += (idf(t) * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (c.length / avg)));
      }
      // A passage that holds more of the question ranks above one that repeats one of its words.
      const k = cover(c);
      return { c, score: bm25 * k * k * weight(c.source), bm25, k };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  const top = scored[0];
  // Too weak a match is no answer: better "I don't know" than a passage about something else.
  if (!top || top.bm25 < 1.5 || top.k < 0.5) return [];
  const best = top.score;
  return scored
    .filter((x) => x.score >= best * 0.45)
    .slice(0, most)
    .map(({ c }) => ({ source: c.source, heading: c.heading, text: c.text.length > 900 ? `${c.text.slice(0, 897).trimEnd()}…` : c.text }));
}

const asIndexed = (ps: Passage[]): Chunk[] =>
  ps.map((p) => {
    const words = [...terms(p.heading), ...terms(p.heading), ...terms(p.text)];
    return { ...p, terms: count(words), length: words.length };
  });

/**
 * What the library says about a question: the best passages from the pals manual and every project's docs.
 * `roots` are the projects (where the shelf's sheets say they live); a root that is gone is skipped.
 */
export function consult(home: string, roots: string[], question: string, most = 3, extra: Passage[] = []): Passage[] {
  const chunks = [...asIndexed(manual()), ...asIndexed(extra)];
  for (const root of [...new Set(roots)]) {
    if (!existsSync(root)) continue;
    try {
      chunks.push(...index(home, root).chunks);
    } catch {}
  }
  return rank(chunks, question, most);
}

/** Does this message ask something the docs might answer? A question, or "how to", "where is", "explain". */
export const asksSomething = (text: string) => /\?\s*$|^\s*(how|what|where|why|when|which|who|can|could|does|do|is|are|should|explain|tell me)\b/i.test(text.trim());
