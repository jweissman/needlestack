// hs decisions (NS-327): the log of rulings. docs/decisions/*.md, newest first: date, title, and what a record supersedes
// when its own opening lines say so. Reads only. `hs decide` is where a ruling is recorded.

import { existsSync, readdirSync } from "node:fs";

export interface DecisionRecord {
  /** The file name without .md, e.g. 2026-12-09-haystack-alone. */
  name: string;
  /** The date its name starts with. */
  date: string;
  /** Its first heading, without the date prefix a heading repeats. */
  title: string;
  path: string;
  /** What the status paragraph says it supersedes, in its own words; absent when it says nothing. */
  supersedes?: string;
}

/** The first heading, minus a leading "DATE:" the heading repeats. */
function titleOf(text: string, fallback: string): string {
  const h = text.split("\n").find((l) => /^#\s+\S/.test(l));
  return (h ? h.replace(/^#\s+/, "").replace(/^\d{4}-\d{2}-\d{2}:\s*/, "").trim() : fallback) || fallback;
}

/** "supersedes X." from the paragraph after the title (the status line); the sentence ends at a period followed by a space or the end. */
export function supersedesOf(text: string): string | undefined {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^#\s/.test(l));
  const para: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (!l.trim()) {
      if (para.length) break;
      continue;
    }
    if (/^#/.test(l)) break;
    para.push(l.trim());
  }
  const m = para.join(" ").replace(/_/g, "").match(/\bsupersedes?\s+(.+?)(?:\.(?:\s|$)|$)/i);
  return m?.[1]?.trim().replace(/\]\([^)]*\)/g, "").replace(/\[/g, "");
}

/** Every decision record under `dir` (default docs/decisions), newest first, a name breaking a tie. */
export async function readDecisions(root: string, dir = "docs/decisions"): Promise<DecisionRecord[]> {
  if (!existsSync(`${root}/${dir}`)) return [];
  const out: DecisionRecord[] = [];
  for (const f of readdirSync(`${root}/${dir}`).filter((f) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(f))) {
    const name = f.replace(/\.md$/, "");
    const text = await Bun.file(`${root}/${dir}/${f}`).text();
    const supersedes = supersedesOf(text);
    out.push({ name, date: name.slice(0, 10), title: titleOf(text, name), path: `${dir}/${f}`, ...(supersedes ? { supersedes } : {}) });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
}

/** One record by its name, a unique part of it, or its date (several share a day: ask by name). */
export function findDecision(list: DecisionRecord[], word: string): DecisionRecord | DecisionRecord[] | undefined {
  const exact = list.find((d) => d.name === word);
  if (exact) return exact;
  const hits = list.filter((d) => d.date === word || d.name.includes(word));
  return hits.length === 1 ? hits[0] : hits.length ? hits : undefined;
}
