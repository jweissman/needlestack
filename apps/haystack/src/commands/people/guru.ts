import { basename } from "node:path";
import { show } from "../../frame.ts";
import { readRegister } from "../../register.ts";
import { counted, one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function guruRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // The project lead (guru.ts): critical paths for free; --sketch asks a frontier model for a plan over them.
  const all = call.action === "all" && !o.flags.has("sketch");
  if (o.words.length > 1 && !o.flags.has("sketch") && !all) return console.error("hs register paths: a question is asked with --sketch (a frontier model answers it)"), 2;
  const { criticalPaths, guruFrame, renderPaths, sketch } = await import("../../guru.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const paths = criticalPaths(facts.items, counted(o, "limit") ?? 5);
  if (json && !o.flags.has("sketch")) return console.log(JSON.stringify(paths, null, 2)), 0;
  if (all) return console.log(renderPaths(paths)), 0;
  if (!o.flags.has("sketch")) return show(guruFrame(paths, basename(ctx.root)), command);
  const { readiness, summaryOf } = await import("../../readiness.ts");
  const { plan } = await import("../../plan.ts");
  const S = await import("../../sprint.ts");
  const ready = await readiness(ctx);
  const broken = ready.capabilities.filter((c) => c.state === "failing" || c.state === "urgent").slice(0, 8).map(({ id, urgent_ids, failing_ids }) => ({ id, urgent_ids, failing_ids }));
  const sp = S.currentSprint(ctx.root, ctx.config);
  const next = plan(facts.items, undefined, S.sprintLift(ctx.root, ctx.config)).next.slice(0, 8).map((c) => ({ id: c.item.id, what: c.item.what, for: c.for, reasons: c.reasons }));
  console.log(renderPaths(paths));
  let text: string;
  try {
    text = await sketch({ project: basename(ctx.root), paths, readiness: { ...summaryOf(ready), broken_first: broken }, sprint: sp && { id: sp.id, progress: S.progress(sp, facts.items) }, next, ask: o.words.slice(1).join(" ") || undefined }, { model: one(o, "model") });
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
  family: "adoption",
  order: 40,
  mode: "show",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["sketch"],
  words: ["[QUESTION]"], // after --sketch
  hidden: true,
  gone: "register paths",
  summary: "critical paths through the register (--sketch asks a frontier model: experimental)",
  flags: ["limit"],
  aspects: { all: "here" },
  usage: ["guru all                               every step of each chain", "guru [--sketch [QUESTION]] [--model M] [--json]", "                                      critical paths through the register; --sketch: a frontier model's plan (inference)"],
  reads: ["items"],
  examples: ["guru", "guru --json"],
  see: ["next", "register", "recon"],
  run: guruRun,
};
