import { userInfo } from "node:os";
import { readRegister } from "../../register.ts";
import type { Report } from "../../report.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Words that ask for the notes, as an action of `hs notes` or of another command: alone they are no note (NS-1010). */
const ASKS: Record<string, string> = { list: "hs notes", ls: "hs notes", show: "hs notes", all: "hs notes --all", triage: "hs notes triage", handoffs: "hs notes handoffs" };

async function noteRun(call: Call): Promise<Report | number> {
  const { o, json } = call;
  const ctx = await call.context();
  const { addNote } = await import("../../notes.ts");
  const text = one(o, "m") ?? o.words.slice(1).filter((w) => w !== "-m").join(" ");
  const [to, author] = [one(o, "to"), one(o, "as") ?? userInfo().username];
  const asked = one(o, "m") === undefined && !o.words.includes("-m") && to === undefined ? ASKS[text.trim().toLowerCase()] : undefined;
  if (asked) throw new Error(`nothing is written: "${text.trim()}" alone asks for the notes, which is ${asked}. To keep the word as a note: hs note -m "${text.trim()}"`);
  if (to !== undefined) {
    const left = await (await import("../../neighbours.ts")).leaveNote(ctx.root, ctx.config, to, text, author);
    return { data: left.note, page: `left with ${to}, in ${left.path}:${left.note.line}${left.tracked ? " (a file that clone commits)" : ""}: hs notes and hs news show it there; nothing in it is run` };
  }
  const { path, note } = await addNote(ctx.root, ctx.config.register ?? {}, text, author);
  console.log(json ? JSON.stringify(note) : `noted in ${path}:${note.line} — triage will turn it into an item`);
  // NS-431: by shared words alone, from this machine's register: a note is raw, and nothing of it is sent to a model until someone triages it.
  const { similar, LOOKALIKE } = await import("../../tidy.ts");
  for (const s of similar(text, (await readRegister(ctx.root, ctx.config.register)).items, 3).filter((s) => s.score >= LOOKALIKE)) console.error(`reads like ${s.id} (${s.state}): ${cut(s.what, 90)}`);
  return 0;
}

export const command: Command = {
  name: "note",
  group: "workflow",
  family: "register",
  order: 10,
  mode: "write",
  summary: "write anything down, in your own words; hs notes triage turns the ones that matter into items",
  undo: { "": "notes triage: takes it off the intake, onto an item or none" },
  flags: ["m"],
  usage: ["note [-m] TEXT [--as NAME]              write it down; nothing else to fill in", "note --to NEIGHBOUR [-m] TEXT           leave it in another clone on this machine, [neighbour.NAME] path in .haystack: shown there, never run"],
  acts: ["write files"],
  examples: ["note -m \"lint is slow on a large register\"", "note --to lamp \"your export dropped a column\""],
  see: ["notes", "register"],
  run: noteRun,
};
