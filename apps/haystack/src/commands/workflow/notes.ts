// hs notes (NS-295: one file per command, NS-382: the directory is the registry).

import { readRegister } from "../../register.ts";
import { need } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function notesRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  const { readNotes, planTriage, applyTriage } = await import("../../notes.ts");
  if (action === "triage") {
    const id = need(o, "to");
    if (/^[A-Za-z][\w-]*-\d+$/.test(id) && !(await readRegister(ctx.root, ctx.config.register)).items.some((i) => i.id === id)) throw new Error(`no item ${id}`);
    const plan = await planTriage(ctx.root, ctx.config.register ?? {}, need(o, "match"), id);
    for (const n of plan.marked) console.log(`${n.at.slice(0, 10)}  ${n.author.padEnd(12)} ${n.text.slice(0, 90)}  → ${id}`);
    if (!plan.marked.length) console.log("no untriaged note matches");
    else if (o.flags.has("apply")) console.log(`triaged ${(await applyTriage(ctx.root, ctx.config.register ?? {}, need(o, "match"), id)).marked.length} note(s)`);
    else console.log(`dry run: ${plan.marked.length} note(s); re-run with --apply`);
    return 0;
  }
  const all = await readNotes(ctx.root, ctx.config.register ?? {});
  const shown = o.flags.has("all") ? all : all.filter((n) => !n.triaged);
  if (json) console.log(JSON.stringify(shown, null, 2));
  else if (!shown.length) console.log(all.length ? "every note is triaged" : "no notes yet — haystack note -m \"…\"");
  else for (const n of shown) console.log(`${n.at.slice(0, 10)}  ${n.author.padEnd(12)} ${n.text}${n.triaged ? `  → ${n.triaged}` : ""}`);
  return 0;
}

export const command: Command = {
  name: "notes",
  group: "workflow",
  order: 20,
  mode: "plan",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["all"],
  summary: "untriaged notes; notes triage marks the ones an item carries",
  usage: ["notes [--all] [--json]                untriaged notes (--all: every note)", "notes triage --match TEXT --to ID|none [--apply]", "                                      mark the notes that say TEXT as carried by an item (or none: REASON)"],
  reads: ["notes"],
  run: notesRun,
};
