// hs decide (NS-492): the questions that need a person's ruling, one line each; hs decide ID --ruling TEXT records one.

import { dayOf } from "../../calendar.ts";
import { basename } from "node:path";
import type { RunContext } from "../../run-context.ts";
import { clause, listed, show } from "../../frame.ts";
import type { Report } from "../../report.ts";
import { grepOf, matches, need, one, partialWords } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const DECIDE_SCHEMA = 1;

/** How old an item with no written date is: from when git first saw it, as hs stats dates items; "≥" where it was there when the history read began. */
async function firstSeen(ctx: RunContext, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { transitions } = await import("../../history.ts");
  const { pastOf } = await import("../../item-history.ts");
  const { items } = transitions(await pastOf(ctx.root, ctx.config));
  return new Map(ids.flatMap((id) => {
    const h = items.get(id);
    return h ? [[id, `${h.preexisting ? "≥" : ""}${Math.max(0, Math.floor((Date.now() - Date.parse(h.firstSeen)) / 86_400_000))}d`] as const] : [];
  }));
}
const also = (n: number) => `and ${n} more that nobody waits for: hs decide --all`;

async function decideRun(call: Call): Promise<Report | number | undefined> {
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
    // A sentence is a decision nobody had asked about. One word is an id that is none, and a ruling is on a question.
    if (!q && !o.values.has("ruling") && o.words.slice(1).join(" ").trim().split(/\s+/).length > 2) {
      const settles = one(o, "settles");
      const item = settles ? items.find((i) => i.id === settles) : undefined;
      if (settles && !item) throw new Error(`--settles ${settles}: no item has that id`);
      if (item?.state === "closed") throw new Error(`--settles ${settles}: it is closed already${item.said ? ` (${item.said})` : ""}`);
      return (await import("./_decided.ts")).decided(call, settles);
    }
    if (!q) throw new Error(`no open question ${action}: hs decide lists them; hs decide "a sentence", of three words or more, records a decision of its own`);
    const ruling = need(o, "ruling");
    const apply = o.flags.has("apply");
    if (q.kind === "notes") throw new Error("notes are triaged one by one: hs notes triage --grep TEXT --to ID");
    if (q.kind === "item") {
      const item = items.find((i) => i.id === q.where)!;
      const fields = item.kind === "direction" ? { state: "closed", reason: ruling } : { what: `${item.what} — ruled ${dayOf()}: ${ruling}` };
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
  else {
    // Alone, the first few; --all and --grep were asked for, and are whole.
    const whole = !!grep || o.flags.has("all");
    const since = await firstSeen(ctx, qs.filter((q) => q.kind === "item" && q.age_days === null).map((q) => q.where));
    const w = Math.max(0, ...qs.map((q) => q.where.length));
    const row = (q: (typeof qs)[number]) => {
      const age = q.age_days === null ? (since.get(q.where) ?? "age unknown") : `${q.age_days}d`;
      return `${q.id.padEnd(4)} ${clause(q.question, 72)}\n     ${q.where.padEnd(w)}  ${age}${q.holds.length ? `  holds ${q.holds.join(" ")}` : ""}`;
    };
    const n = qs.length;
    const waits = qs.filter((q) => !q.idle).length;
    show({
      name: "DECIDE",
      place: basename(ctx.root),
      ...(waits ? {} : { mark: partial.length ? ("?" as const) : ("✓" as const) }),
      about: `${[waits ? `${waits} question${waits === 1 ? " waits" : "s wait"} for a ruling` : "nothing needs a ruling", ...(n > waits ? [`${n - waits} ${waits ? "more " : "question" + (n - waits === 1 ? " " : "s ")}that nobody waits for`] : [])].join(" · ")}${partialWords(partial)}`,
      lede: listed(qs, row, "decide --all", { most: 5, whole }).flatMap((x) => x.split("\n")),
      aspects: [],
      after: [
        ...(n && partial.length ? [`These are not all${partialWords(partial)}`] : []),
        ...(idle ? [also(idle)] : []),
        ...(n ? [`Record one: hs decide ${qs[0]!.id} --ruling TEXT [--apply]`] : []),
      ],
    });
  }
  return 0;
}

export const command: Command = {
  name: "decide",
  group: "workflow",
  family: "sprint",
  order: 21,
  mode: "plan",
  summary: "write a decision down, with why; or rule on what waits for a person (hs decisions is the log)",
  usage: ["decide [--all] [--grep PATTERN] [--json]  the questions: what, where it lives, age, what it holds (reads only);", "                                  --all: also what nobody waits for (a direction with no owner, an open point in a document)", "decide TEXT [--because TEXT] [--settles ID] [--apply]  a decision nobody had asked about: a new record in docs/decisions (dry run unless --apply)", "    --settles ID                      closes that item, with the record as its reason", "decide ID --ruling TEXT [--apply]  record a ruling (dry run unless --apply); ID is D1, an item ID, a doc path or path:line", "                                  an item: a direction item is closed with the ruling as reason, else the ruling is appended", "                                  a proposed design doc: its status line becomes accepted; an Open bullet: ruled DATE: TEXT"],
  plumbing: { schema: DECIDE_SCHEMA, json: "object", exits: { 0: "the questions were written (or a ruling planned or applied)", 2: "not a use of the command, or hs failed (a message on stderr)" } },
  examples: ["decide", "decide \"Lamps are brass\" --because \"tin rusts in the hall\" --apply", "decide D1 --ruling \"ship it\" --apply"],
  see: ["decisions"],
  reads: ["items"],
  facts: ["note", "decision", "question"],
  acts: ["write files"],
  run: decideRun,
};
