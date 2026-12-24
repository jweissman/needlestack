import { basename } from "node:path";
import { catalog } from "../../capabilities.ts";
import { listed, show } from "../../frame.ts";
import type { Call, Command } from "../registry.ts";

/** 1 was never printed: before NS-469 --json was a bare array. */
const CAPABILITIES_SCHEMA = 1;

async function capabilitiesRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  const all = catalog(ctx.config);
  if (json) return console.log(JSON.stringify({ schema: CAPABILITIES_SCHEMA, capabilities: all }, null, 2)), 0;
  const word = call.action;
  // A word lists them, one a line with what each may do; alone, their names by where they come from (NS-749).
  const groups = { "built-in": all.filter((c) => !c.name.startsWith("repo:")), repository: all.filter((c) => c.name.startsWith("repo:")) };
  if (word !== undefined) {
    const of = word === "all" ? all : groups[word as keyof typeof groups];
    return show({ name: `CAPABILITIES ${word}`, place: basename(ctx.root), about: `${of.length}, each with what it may do`, aspects: [], after: of.map((c) => `${c.name.padEnd(16)} ${c.permissions.join(",").padEnd(36)} ${c.description}`) });
  }
  return show({
    name: "CAPABILITIES",
    about: `${basename(ctx.root)} · ${all.length} tasks that hs can run here by name`,
    aspects: Object.entries(groups).flatMap(([name, of]) => (of.length ? [{ name, value: listed(of, (c) => c.name, `capabilities ${name}`, { most: 6 }) }] : [])),
    after: ["Each with what it may do: hs capabilities all. What one runs: hs explain NAME."],
  }, command);
}

export const command: Command = {
  name: "capabilities",
  group: "plumbing",
  family: "programs",
  order: 40,
  ids: { "": "capabilities.name" },
  mode: "show",
  summary: "the tasks hs can run here by name: its own, and the repository's",
  usage: ["capabilities [--json]", "capabilities all|built-in|repository      one a line, with what each may do", "capabilities profile [--json]             the repository's profile"],
  aspects: { "built-in": "here", repository: "here", all: "here" },
  plumbing: { schema: CAPABILITIES_SCHEMA, json: "object", exits: { 0: "the list was written", 2: "not a use of the command, or hs failed (a message on stderr)" } },
  reads: ["config"],
  examples: ["capabilities", "capabilities --json"],
  see: ["explain", "run", "support"],
  run: capabilitiesRun,
};
