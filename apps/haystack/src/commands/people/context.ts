import { show } from "../../frame.ts";
import { memoUntilRun } from "../../gitmemo.ts";
import { colourOn } from "../../style.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

/** One look at the repository: git is asked for its status and its trunk once, and again only after something ran. */
const contextRun = (call: Call) => memoUntilRun(() => brief(call));

async function brief(call: Call): Promise<number | undefined> {
  const top = one(call.o, "top");
  if (top !== undefined && !/^[1-9]\d*$/.test(top)) throw new Error("--top wants a whole number: how many rows of each part");
  const { contextOf, itemHere, renderContext } = await import("../../context.ts");
  const ctx = await call.context();
  let words = call.o.words.slice(1);
  if (!words.length) {
    const item = await itemHere(ctx);
    if (!item) {
      if (call.json) return console.log(JSON.stringify({ schema: 1, about: null, parts: [], notes: ["no item is under way here"] }, null, 2)), 0;
      return show({ name: "CONTEXT", about: "no item is under way here: hs context ITEM, PATH or WORDS; hs next says what to take up", aspects: [] });
    }
    words = [item];
  }
  const c = await contextOf(ctx, words, top === undefined ? undefined : Number(top));
  if (!c) {
    console.error("hs context: not a git repository, so hs keeps no history here");
    return 1;
  }
  console.log(call.json ? JSON.stringify(c, null, 2) : renderContext(c, { colour: colourOn(), columns: process.stdout.isTTY ? process.stdout.columns : undefined }));
  return 0;
}

export const command: Command = {
  name: "context",
  group: "people",
  family: "status",
  order: 5,
  mode: "show",
  aspects: {},
  summary: "the brief before work on an item, a path or some words: its proofs, the files it will likely touch, earlier attempts, what names it, each with its source",
  usage: [
    "context [ITEM|PATH|WORDS...] [--top N] [--json]   the brief before work: what an item needs and what proves it, the files it will",
    "                                      likely touch, earlier attempts, what names it; each line with its source",
    "                                      (alone: the item this lane is for, or its commits lead with)",
  ],
  reads: ["items", "atlas", "pins"],
  asks: ["item", "item_commit", "pin", "proves", "file", "file_change", "import", "reads", "landing", "landing_change", "lane", "doc", "term"],
  examples: ["context NS-366", "context apps/haystack/src/land.ts", "context landing refused config"],
  see: ["register", "facts", "assess"],
  run: contextRun,
};
