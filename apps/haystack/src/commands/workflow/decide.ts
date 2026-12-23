// hs decide (NS-492): the questions that need a person's ruling, one line each; hs decide ID --ruling TEXT records one.

import { grepOf, matches, need, partialWords } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const DECIDE_SCHEMA = 1;
const also = (n: number) => `and ${n} more that nobody waits for: hs decide --all`;

async function decideRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  const { readRegister } = await import("../../register.ts");
  const { readNotes } = await import("../../notes.ts");
  const D = await import("../../decide.ts");
  const { items, partial } = await readRegister(ctx.root, ctx.config.register);
  const all = await D.questions(ctx.root, ctx.config.register ?? {}, items, await readNotes(ctx.root, ctx.config.register ?? {}));
  const grep = grepOf(o);
  const found = all.filter((q) => matches(grep, q.id, q.question, q.where));
  // What nobody waits for is counted, and shown when it is asked for (NS-731: Kyrie has 462 directions, and none holds anything up).
  const qs = grep || o.flags.has("all") ? found : found.filter((q) => !q.idle);
  const idle = found.length - qs.length;
  if (action) {
    const q = D.find(all, action);
    if (!q) throw new Error(`no open question ${action}: hs decide lists them`);
    const ruling = need(o, "ruling");
    const apply = o.flags.has("apply");
    if (q.kind === "notes") throw new Error("notes are triaged one by one: hs notes triage --grep TEXT --to ID");
    if (q.kind === "item") {
      const item = items.find((i) => i.id === q.where)!;
      const fields = item.kind === "direction" ? { state: "closed", reason: ruling } : { what: `${item.what} — ruled ${new Date().toISOString().slice(0, 10)}: ${ruling}` };
      const change = { op: "set" as const, id: item.id, fields };
      const { planChange } = await import("../../adapters.ts");
      const { seeRegister, commitChange } = await import("../../register-write.ts");
      const seen = await seeRegister(ctx.root, ctx.config);
      const plan = await planChange(ctx.root, ctx.config, change);
      if (apply) console.log((await commitChange(ctx.root, ctx.config, change, plan, seen)).description);
      else console.log(`dry run: ${plan.description}\nre-run with --apply`);
      return 0;
    }
    const r = await D.ruleDoc(ctx.root, q, ruling);
    if (apply) {
      await Bun.write(`${ctx.root}/${r.path}`, r.next);
      console.log(`ruled ${q.id}: ${r.description}`);
    } else console.log(`dry run: ${r.description}\nre-run with --apply`);
    return 0;
  }
  if (json) console.log(JSON.stringify({ schema: DECIDE_SCHEMA, questions: qs.map(({ id, kind, question, where, age_days, holds }) => ({ id, kind, question, where, age_days, holds })), idle, ...(partial.length ? { partial } : {}) }, null, 2));
  else if (!qs.length) console.log(`${partial.length ? "?" : "✓"} nothing needs a ruling${partialWords(partial)}${idle ? `\n  ${also(idle)}` : ""}`);
  else {
    const w = Math.max(...qs.map((q) => q.where.length));
    for (const q of qs) console.log(`  ${q.id.padEnd(4)} ${q.question}\n       ${q.where.padEnd(w)}  ${q.age_days === null ? "age unknown" : `${q.age_days}d`}${q.holds.length ? `  holds ${q.holds.join(" ")}` : ""}`);
    if (partial.length) console.log(`\n  these are not all${partialWords(partial)}`);
    if (idle) console.log(`\n  ${also(idle)}`);
    console.log(`\n  hs decide ID --ruling TEXT [--apply]   (ID is ${qs[0]!.id}, an item, or a doc path)`);
  }
  return 0;
}

export const command: Command = {
  name: "decide",
  group: "workflow",
  family: "sprint",
  order: 21,
  mode: "plan",
  summary: "every open question that needs a person's ruling, one line each; record a ruling (hs decisions is the log)",
  usage: ["decide [--all] [--grep PATTERN] [--json]  the questions: what, where it lives, age, what it holds (reads only);", "                                  --all: also what nobody waits for (a direction with no owner, an open point in a document)", "decide ID --ruling TEXT [--apply]  record a ruling (dry run unless --apply); ID is D1, an item ID, a doc path or path:line", "                                  an item: a direction item is closed with the ruling as reason, else the ruling is appended", "                                  a proposed design doc: its status line becomes accepted; an Open bullet: ruled DATE: TEXT"],
  plumbing: { schema: DECIDE_SCHEMA, json: "object", exits: { 0: "the questions were written (or a ruling planned or applied)", 2: "not a use of the command, or hs failed (a message on stderr)" } },
  examples: ["decide", "decide D1 --ruling \"ship it\" --apply"],
  see: ["decisions"],
  reads: ["items"],
  facts: ["note", "decision", "question"],
  run: decideRun,
};
