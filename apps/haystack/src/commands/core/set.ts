import type { Call, Command } from "../registry.ts";

/** `hs register set`, run from here: one implementation, two places to type it. */
async function setRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  if (o.words.length < 2 && !o.values.has("where")) throw new Error("name an item and what to change, as in: hs set ID --pri P1 (or several items, with --where)");
  const ctx = await call.context();
  return (await import("./_register.ts")).register(ctx, { ...o, words: ["register", "set", ...o.words.slice(1)] });
}

export const command: Command = {
  name: "set",
  group: "core",
  family: "register",
  order: 32,
  mode: "plan",
  summary: "change an item (hs register set); a dry run unless --apply",
  undo: { "": "none: set it back with hs set; an item is closed with a reason, never deleted" },
  usage: ["set ID [ID ...] [--where SELECTOR] [--state S] [--duplicate-of ID] [--pri P] [--capability C] [--owner O] [--what TEXT | --append TEXT] [--reason WHY] [--shown WORDS --left none|IDS] [--apply] [--json]", "                                      as hs register set: a dry run unless --apply"],
  reads: ["items", "item"],
  acts: ["write files"],
  examples: ["set NS-326 --state closed --reason \"delivered\"", "set NS-326 --pri P1 --apply"],
  see: ["show", "register"],
  run: setRun,
};
