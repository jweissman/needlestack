import { dayOf } from "../../calendar.ts";
import { readRegister } from "../../register.ts";
import type { Item } from "../../register.ts";
import type { Report } from "../../report.ts";
import { grepOf, matches, need, one, warnNearby } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

/** One note becomes one item, and says which (NS-431): a dry run shows the row; --apply writes it and marks the note. */
async function noteToItem(call: Call, items: Item[]): Promise<number> {
  const { o } = call;
  const ctx = await call.context();
  const { readNotes, markNote } = await import("../../notes.ts");
  const register = ctx.config.register ?? {};
  const match = need(o, "grep");
  const found = (await readNotes(ctx.root, register)).filter((n) => !n.triaged && n.text.toLowerCase().includes(match.toLowerCase()));
  if (found.length !== 1) throw new Error(found.length ? `${found.length} notes say "${match}": an item is made of one, so say more of it` : `no untriaged note says "${match}"`);
  const note = found[0]!;
  const change = { op: "add" as const, item: { id: "", what: `${one(o, "what") ?? note.text} (note, ${dayOf(note.at)})`, kind: one(o, "kind"), pri: one(o, "pri"), capability: one(o, "capability") } };
  const { shell } = await import("../../shell.ts");
  const run = (command: string, env: Record<string, string>, timeout?: number) => shell(command, ctx.root, env, undefined, undefined, timeout);
  if (!o.flags.has("apply")) {
    const { planChange } = await import("../../adapters.ts");
    const plan = await planChange(ctx.root, ctx.config, change, run);
    console.log(`dry run: ${plan.description}, and the note marked → ${plan.ids[0]}`);
    for (const d of plan.diff) for (const l of d.added) console.log(`  + ${l}`);
    await warnNearby(ctx.root, note.text, items);
    console.log("re-run with --apply");
    return 0;
  }
  const { commitChange, seeRegister } = await import("../../register-write.ts");
  const written = await commitChange(ctx.root, ctx.config, change, undefined, await seeRegister(ctx.root, ctx.config), run);
  await markNote(ctx.root, register, note, written.ids[0]!);
  console.log(`${written.description}; the note is marked → ${written.ids[0]}`);
  return 0;
}

async function notesRun(call: Call): Promise<Report | number> {
  const { o, action } = call;
  const ctx = await call.context();
  const { readNotes, planTriage, applyTriage } = await import("../../notes.ts");
  if (action === "triage") {
    const { items } = await readRegister(ctx.root, ctx.config.register);
    if (o.flags.has("new")) return noteToItem(call, items);
    if (!one(o, "to")) {
      // Triage is where a model may be asked (NS-431): each note that matches, what it reads like, and the two ways on.
      const match = need(o, "grep");
      const waiting = (await readNotes(ctx.root, ctx.config.register ?? {})).filter((n) => !n.triaged && n.text.toLowerCase().includes(match.toLowerCase()));
      if (!waiting.length) console.log("no untriaged note matches");
      for (const n of waiting) {
        console.log(`${dayOf(n.at)}  ${n.author.padEnd(12)} ${n.text}`);
        await warnNearby(ctx.root, n.text, items);
      }
      if (waiting.length) console.log("an item carries it: --to ID; it is a new one: --new [--kind K] [--pri P] [--capability C]; neither: --to none");
      return 0;
    }
    const id = need(o, "to");
    if (/^[A-Za-z][\w-]*-\d+$/.test(id) && !items.some((i) => i.id === id)) throw new Error(`no item ${id}`);
    const plan = await planTriage(ctx.root, ctx.config.register ?? {}, need(o, "grep"), id);
    for (const n of plan.marked) console.log(`${dayOf(n.at)}  ${n.author.padEnd(12)} ${n.text.slice(0, 90)}  → ${id}`);
    if (!plan.marked.length) console.log("no untriaged note matches");
    else if (o.flags.has("apply")) console.log(`triaged ${(await applyTriage(ctx.root, ctx.config.register ?? {}, need(o, "grep"), id)).marked.length} note(s)`);
    else console.log(`dry run: ${plan.marked.length} note(s); re-run with --apply`);
    return 0;
  }
  const all = await readNotes(ctx.root, ctx.config.register ?? {});
  const grep = grepOf(o);
  const shown = (o.flags.has("all") ? all : all.filter((n) => !n.triaged)).filter((n) => matches(grep, n.author, n.text, n.triaged));
  const lines = shown.map((n) => `${dayOf(n.at)}  ${n.author.padEnd(12)} ${n.text}${n.triaged ? `  → ${n.triaged}` : ""}`);
  return { data: shown, page: lines.join("\n") || (all.length ? "every note is triaged" : "no notes yet: hs note -m \"…\" keeps one") };
}

export const command: Command = {
  name: "notes",
  group: "workflow",
  family: "register",
  order: 20,
  mode: "plan",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["all", "new"],
  summary: "untriaged notes; notes triage marks the ones an item carries",
  usage: ["notes [--all] [--grep PATTERN] [--json]  untriaged notes (--all: every note; --grep: those that match)", "notes handoffs [--json|--count]          times a person stepped in on an agent's work, per agent and task kind", "notes triage --grep TEXT                 the untriaged notes that say TEXT, and what each reads like (asks the local model)", "notes triage --grep TEXT --new [--what W] [--kind K] [--pri P] [--capability C] [--apply]", "                                      make the one note that says TEXT an item, and mark it so", "notes triage --grep TEXT --to ID|none [--apply]", "                                      mark the notes that say TEXT as carried by an item (or none: REASON)"],
  reads: ["notes"],
  examples: ["notes", "notes --all --json"],
  see: ["note", "register", "tidy"],
  acts: ["write files"],
  run: notesRun,
};
