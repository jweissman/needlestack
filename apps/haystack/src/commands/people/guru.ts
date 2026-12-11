// hs guru (NS-295: one file per command, NS-382: the directory is the registry).

import { basename } from "node:path";
import { readRegister } from "../../register.ts";
import { one, need } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function guruRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // The project lead (guru.ts): critical paths for free; --sketch asks a frontier model for a plan over them.
  const { criticalPaths, renderPaths, sketch } = await import("../../guru.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const paths = criticalPaths(facts.items, Number(one(o, "limit") ?? 5));
  if (json && !o.flags.has("sketch")) return console.log(JSON.stringify(paths, null, 2)), 0;
  if (!o.flags.has("sketch")) return console.log(renderPaths(paths)), 0;
  const { projectHealth } = await import("../../health.ts");
  const { plan } = await import("../../plan.ts");
  const { readNominations } = await import("../../intake.ts");
  const S = await import("../../sprint.ts");
  const { items: _, ...health } = await projectHealth(ctx.root, ctx.config);
  const sp = S.currentSprint(ctx.root, ctx.config);
  const next = plan(facts.items, undefined, readNominations(ctx.root), S.sprintLift(ctx.root, ctx.config)).next.slice(0, 8).map((c) => ({ id: c.item.id, what: c.item.what, for: c.for, reasons: c.reasons }));
  console.log(renderPaths(paths));
  let text: string;
  try {
    text = await sketch({ project: basename(ctx.root), paths, health, sprint: sp && { id: sp.id, progress: S.progress(sp, facts.items) }, next, ask: o.words.slice(1).join(" ") || undefined }, { model: one(o, "model") });
  } catch (e) {
    const m = (e as Error).message;
    console.log(`\nSKETCH  not available: ${/authentication|api key|credentials/i.test(m) ? "no Claude credentials here (ANTHROPIC_API_KEY, or ant auth login)" : m}. The paths above need no model.`);
    return 0;
  }
  console.log(`\nSKETCH  inference by ${one(o, "model") ?? "claude-opus-5-5"}: read it, then file what you agree with\n\n${text}`);
  return 0;
}

export const command: Command = {
  name: "guru",
  group: "people",
  order: 40,
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["sketch"],
  summary: "critical paths through the register (--sketch asks a frontier model: experimental)",
  flags: ["limit"],
  usage: ["guru [--sketch [QUESTION]] [--model M] [--json]", "                                      critical paths through the register; --sketch: a frontier model's plan (inference)"],
  reads: ["items"],
  examples: ["guru", "guru --json"],
  see: ["next", "register", "recon"],
  run: guruRun,
};
