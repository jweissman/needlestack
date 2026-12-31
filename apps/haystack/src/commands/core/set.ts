import type { Report } from "../../report.ts";
import type { Call, Command } from "../registry.ts";
import { one } from "../kit.ts";

/** An item is changed as `hs register set` changes it; anything else by its entry in settable.ts (NS-1067). */
async function setRun(call: Call): Promise<Report | number | undefined> {
  const { o } = call;
  const names = o.words.slice(1);
  if (!names.length && !o.values.has("where")) throw new Error("name what to change and how, as in: hs set ID --pri P1 (or several items, with --where)");
  const ctx = await call.context();
  const { alsoSet, settable, setThing, THINGS } = await import("../../settable.ts");
  const R = await import("./_register.ts");
  const theirs = new Set(THINGS.flatMap((t) => Object.keys(t.fields)));
  const thing = names[0] !== undefined && !(await isItem(call, names[0])) ? settable(names[0]) : undefined;
  const given = [...o.values.keys()].filter((f) => theirs.has(f) || ITEMS.has(f));
  if (!thing) {
    const strange = given.find((f) => theirs.has(f));
    if (strange) throw new Error(`--${strange} is no field of an item; hs set changes an item, or ${alsoSet()}`);
    return R.register(ctx, { ...o, words: ["register", "set", ...names] });
  }
  if (names.length > 1) throw new Error(`one ${thing.kind} at a time: ${names.join(" ")}`);
  const said = Object.fromEntries(Object.keys(thing.fields).flatMap((f) => { const v = one(o, f); return v === undefined ? [] : [[f, v] as const]; }));
  const strange = given.find((f) => !(f in thing.fields));
  if (strange || !Object.keys(said).length) throw new Error(`${strange ? `--${strange} is no field of` : "say what to change of"} a ${thing.kind}: ${Object.entries(thing.fields).map(([f, v]) => `--${f} ${v}`).join(", ")}`);
  const apply = o.flags.has("apply");
  const plan = await setThing(ctx, thing, names[0]!, said, apply);
  return {
    data: { schema: 1, applied: apply && plan.files.length > 0, id: plan.ids[0], ids: plan.ids, description: plan.description },
    page: apply || !plan.files.length ? plan.description : [...R.planLines(plan), "re-run with --apply"].join("\n"),
  };
}

/** The flags that are an item's fields, or pick items. */
const ITEMS = new Set(["where", "state", "duplicate-of", "pri", "capability", "owner", "what", "append", "reason", "shown", "left"]);

/** A register may use S- for its own ids: what is written there is an item. Only a name that could be something else costs the read. */
async function isItem(call: Call, name: string): Promise<boolean> {
  const { settable } = await import("../../settable.ts");
  if (!settable(name)) return true;
  const { root, config } = await call.context();
  return (await (await import("../../register.ts")).readRegister(root, config.register)).items.some((i) => i.id === name);
}

export const command: Command = {
  name: "set",
  group: "core",
  family: "register",
  order: 32,
  mode: "plan",
  summary: "change an item, as hs register set does, or a sprint's goal; a dry run unless --apply",
  undo: { "": "none: set it back with hs set; an item is closed with a reason, never deleted" },
  usage: [
    "set ID [ID ...] [--where SELECTOR] [--state S] [--duplicate-of ID] [--pri P] [--capability C] [--owner O] [--what TEXT | --append TEXT] [--reason WHY] [--shown WORDS --left none|IDS] [--apply] [--json]",
    "                                      as hs register set: a dry run unless --apply",
    "set S-N --goal TEXT [--apply] [--json]   what a sprint is for: the sentence hs sprint and hs show S-N say first",
  ],
  reads: ["items", "item", "sprint"],
  acts: ["write files"],
  examples: ["set NS-326 --state closed --reason \"delivered\"", "set NS-326 --pri P1 --apply", "set S-55 --goal \"fewer ways to say the same thing\""],
  see: ["show", "register", "sprint"],
  run: setRun,
};
