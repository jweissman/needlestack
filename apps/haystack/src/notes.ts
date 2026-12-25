// Notes: raw intake. A complaint, an observation, a "this felt wrong" —
// written down at once, without deciding what it is. Notes are bronze: one
// line each in a Markdown file of their own, so the register stays clean until
// triage turns a note into an item. That file is a log beside the receipts, under
// git's own directory, so that a note is no change to commit and every lane writes to
// the same one (docs/design/2026-12-24-five-verbs.md). A repository that has a
// docs/notes.md, or names a file in [register] intake, keeps its notes there.

import { dayOf } from "./calendar.ts";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { commonDirOf } from "./gitmemo.ts";
import { withLock, writeAtomic } from "./lock.ts";
import { isPure } from "./state.ts";
import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";

export interface Note {
  line: number;
  at: string;
  author: string;
  text: string;
  /** Set once triage has turned the note into a register item: "→ NS-62". */
  triaged?: string;
}

/** Where a repository's notes are: from its root, or in full where that is outside it, as in a lane. crates/hsr/src/intake.rs answers the same. A pure run
 * reads nothing under git's directory. */
export function notesPath(root: string, config: RegisterConfig = {}): string {
  const kept = (config as { intake?: string }).intake ?? "docs/notes.md";
  if ((config as { intake?: string }).intake || existsSync(join(root, kept)) || isPure()) return kept;
  const common = commonDirOf(root);
  if (!common) return kept;
  const log = join(realpathSync(common), "haystack", "notes.md");
  const near = relative(realpathSync(root), log);
  return near.startsWith("..") ? log : near;
}

const HEADER = `# Notes

Raw intake, waiting for triage. \`haystack note -m "…"\` adds one; triage turns
a note into a register item and marks it \`→ ID\`.

`;

// Triage metadata is a trailing "→ ID" where ID is a register id or "none" / "none:REASON" (NS-425). Any other
// trailing arrow ("Tokenizer → EOF") is part of the note's words. crates/hsr/src/intake.rs holds the same shape.
const MARK = String.raw`[A-Za-z][A-Za-z0-9_-]*-\d+|none(?::\S*)?`;
const LINE = new RegExp(String.raw`^- (\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?) ([^:]+): (.*?)(?: → (${MARK}))?$`);
const MARK_TAIL = new RegExp(String.raw` → (?:${MARK})$`);

export async function readNotes(root: string, config: RegisterConfig = {}): Promise<Note[]> {
  const file = Bun.file(resolve(root, notesPath(root, config)));
  if (!(await file.exists())) return [];
  return (await file.text()).split("\n").flatMap((l, i) => {
    const m = LINE.exec(l);
    return m ? [{ line: i + 1, at: m[1]!, author: m[2]!.trim(), text: m[3]!.trim(), triaged: m[4] }] : [];
  });
}

/** Appends a note. Intake is immediate: writing it down should never wait on a decision. */
export async function addNote(root: string, config: RegisterConfig, text: string, author: string, now = new Date()): Promise<{ path: string; note: Note }> {
  return withLock(root, "notes", () => addNoteLocked(root, config, text, author, now));
}

async function addNoteLocked(root: string, config: RegisterConfig, text: string, author: string, now: Date): Promise<{ path: string; note: Note }> {
  let clean = text.replace(/\s+/g, " ").trim();
  // Words that end like a triage mark would read as triaged: the writer keeps the marker its own by writing "->" there.
  if (MARK_TAIL.test(clean)) clean = clean.replace(/ → (\S+)$/, " -> $1");
  if (!clean) throw new Error("a note needs some text (-m \"…\")");
  const path = notesPath(root, config);
  const full = resolve(root, path);
  if (!existsSync(dirname(full))) mkdirSync(dirname(full), { recursive: true });
  const prior = existsSync(full) ? await Bun.file(full).text() : HEADER;
  const at = now.toISOString().slice(0, 19) + "Z";
  // The same words again, the same day, before anyone triaged them: counted on the first, not a new line (NS-313).
  const same = (await readNotes(root, config)).find((n) => !n.triaged && dayOf(n.at) === dayOf(at) && repeated(n.text).text === clean);
  if (same) {
    const lines = prior.split("\n");
    const times = repeated(same.text).times + 1;
    lines[same.line - 1] = lines[same.line - 1]!.replace(same.text, `${clean} (×${times}, last at ${at.slice(11, 16)})`);
    await writeAtomic(full, lines.join("\n"));
    const notes = await readNotes(root, config);
    return { path, note: notes.find((n) => n.line === same.line)! };
  }
  const line = `- ${at} ${author.replace(/:/g, "")}: ${clean}`;
  await writeAtomic(full, `${prior.trimEnd()}\n${line}\n`);
  const notes = await readNotes(root, config);
  return { path, note: notes.at(-1)! };
}

const COUNTED = / \(×(\d+), last at \d\d:\d\d\)$/;
/** A note's words without its repeat count, and how many times it was written. */
export const repeated = (text: string) => {
  const m = COUNTED.exec(text);
  return m ? { text: text.slice(0, m.index), times: Number(m[1]) } : { text, times: 1 };
};

/**
 * Triage: untriaged notes whose text contains `match` are marked `→ ID`, the item that now carries them (or
 * `→ none` with a reason: "→ none: stale, the ladder was broken"). Returns the file as it would be; writes nothing.
 */
export async function planTriage(root: string, config: RegisterConfig, match: string, to: string): Promise<{ path: string; next: string; marked: Note[] }> {
  if (!match.trim()) throw new Error("say which notes: --match TEXT");
  if (!/^[A-Za-z][\w-]*-\d+$|^none(:.*)?$/.test(to)) throw new Error(`--to takes an item id, or none: REASON (got ${to})`);
  const path = notesPath(root, config);
  const text = await Bun.file(resolve(root, path)).text();
  const notes = await readNotes(root, config);
  const marked = notes.filter((n) => !n.triaged && n.text.toLowerCase().includes(match.toLowerCase()));
  const lines = text.split("\n");
  for (const n of marked) lines[n.line - 1] = `${lines[n.line - 1]!.trimEnd()} → ${to.replace(/\s+/g, "-")}`;
  return { path, next: lines.join("\n"), marked };
}

/** Marks one note as carried by an item, under the notes lock and from a fresh read: the note itself, not every note that says the same. */
export async function markNote(root: string, config: RegisterConfig, note: Note, to: string): Promise<void> {
  await withLock(root, "notes", async () => {
    const path = notesPath(root, config);
    const now = (await readNotes(root, config)).find((n) => !n.triaged && n.at === note.at && n.text === note.text && n.author === note.author);
    if (!now) throw new Error(`${to} is written, but the note it came from is no longer there untriaged; mark it by hand if it still is (hs notes)`);
    const lines = (await Bun.file(resolve(root, path)).text()).split("\n");
    lines[now.line - 1] = `${lines[now.line - 1]!.trimEnd()} → ${to}`;
    await writeAtomic(resolve(root, path), lines.join("\n"));
  });
}

/** Applies a triage under the notes lock, from a fresh read: the notes marked are the ones there now (NS-423). */
export async function applyTriage(root: string, config: RegisterConfig, match: string, to: string): Promise<{ path: string; marked: Note[] }> {
  return withLock(root, "notes", async () => {
    const plan = await planTriage(root, config, match, to);
    if (plan.marked.length) await writeAtomic(resolve(root, plan.path), plan.next);
    return { path: plan.path, marked: plan.marked };
  });
}
