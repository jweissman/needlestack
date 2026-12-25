import { userInfo } from "node:os";
import { readRegister } from "../../register.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

async function noteRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { addNote } = await import("../../notes.ts");
  const text = one(o, "m") ?? o.words.slice(1).filter((w) => w !== "-m").join(" ");
  const { path, note } = await addNote(ctx.root, ctx.config.register ?? {}, text, one(o, "as") ?? userInfo().username);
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
  usage: ["note [-m] TEXT [--as NAME]              write it down; nothing else to fill in"],
  acts: ["write files"],
  examples: ["note -m \"lint is slow on a large register\""],
  see: ["notes", "register"],
  run: noteRun,
};
