import { stateIn } from "../../effective.ts";
import { readRegister } from "../../register.ts";
import { one, READS_SCHEMA } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function atlasRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const word = call.action;
  if (word !== undefined && json) throw new Error("--json takes no word here: hs atlas --json is the whole map");
  const ctx = await call.context();
  const { atlasView, renderAtlas } = await import("../../atlas.ts");
  const { readAtlas } = await import("../../facts.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  // Read-only: the accepted provider results, their capabilities and pins, and a word when they are stale (NS-317).
  const read = await readAtlas(ctx.root, ctx.config, facts.items);
  const view = { ...atlasView(read.atlas, facts.items, ctx.config.atlas?.aliases), ...(read.stale ? { stale: read.stale } : {}) };
  if (json) return console.log(JSON.stringify({ schema: READS_SCHEMA, ...view }, null, 2)), 0;
  if (o.flags.has("short")) {
    const { ICONS, short } = await import("../../frame.ts");
    const t = view.totals;
    console.log(short(`${t.closed - t.refused} of ${t.items - t.refused} delivered`, `${ICONS.defects} ${t.defects}`, `${ICONS.features} ${t.wanted}`, `${ICONS.capabilities} ${t.capabilities}`));
    return 0;
  }
  const L = await import("../../lists.ts");
  const found = word === undefined || L.ATLAS_WORDS.includes(word) ? undefined : L.atlasFind(view, word);
  if (word !== undefined && !L.ATLAS_WORDS.includes(word) && !found) {
    const { nearest } = await import("../../requirements.ts");
    const near = nearest(word, L.atlasWords(view));
    throw new Error(`hs atlas does not take "${word}"${near ? ` (did you mean ${near}?)` : ""}\n  it takes: ${L.ATLAS_WORDS.join(" · ")}, a part of the map or a capability (hs atlas --all lists them)`);
  }
  // The whole map, as it was before it was one screen: asked for by --all, or by a flag that says what of it to print.
  const whole = o.flags.has("all") || o.flags.has("items") || o.flags.has("open") || one(o, "depth") !== undefined;
  const opts = { items: o.flags.has("items"), open: o.flags.has("open"), depth: one(o, "depth") ? Number(one(o, "depth")) : undefined, state: stateIn(facts.items) };
  if (whole && !found && word === undefined) return console.log(renderAtlas(view, opts)), 0;
  // One part of the map, the same way: its headings and capabilities, without the line about the whole.
  if (whole && found && "node" in found) return console.log(renderAtlas({ ...view, stale: undefined, nodes: [found.node], unmapped: [] }, opts).split("\n").slice(2).join("\n")), 0;
  const { show } = await import("../../frame.ts");
  const page = word === undefined ? L.atlasFrame(view, ctx.root) : found ? L.atlasPart(view, ctx.root, found) : L.atlasWord(view, ctx.root, word, o.flags.has("all"));
  // A part of the map is a word to type, as the three the command declares are.
  return show(page, { name: "atlas", aspects: { ...command.aspects, ...Object.fromEntries(page.aspects.filter((a) => a.name !== "more").map((a) => [a.name, "here"])) } });
}

export const command: Command = {
  name: "atlas",
  group: "core",
  family: "proof",
  order: 50,
  ids: { "": "nodes.**.capabilities.id" },
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["items", "open", "all", "short"],
  aspects: { unfiled: "here", unpinned: "here", unmapped: "here" },
  summary: "the feature map with the register rolled up onto it",
  usage: [
    "atlas [--short | --json]              where the work is on the feature map: each part's delivered and open items (--short: one line)",
    "atlas [NAME] [--all]                  one part of the map, or unfiled (no item filed), unpinned (no test proves a claim), unmapped",
    "atlas [--all] [--items] [--open] [--depth N]   the whole map, every heading and capability; --items with their items and pins",
  ],
  plumbing: { schema: READS_SCHEMA, json: "object", exits: { 0: "the map was written", 2: "not a use of the command, or hs failed (a message on stderr)" } },
  reads: ["atlas", "items"],
  examples: ["atlas", "atlas --all", "atlas --items --depth 2"],
  see: ["pins", "register", "lint"],
  run: atlasRun,
};
