import { collecting } from "../../observation.ts";
import { one, RECEIPT_SCHEMA, runCapability, check } from "../kit.ts";
import { RECEIPT_EXITS, type Call, type Command } from "../registry.ts";

/** The most passing pins listed one by one. */
const SCREENFUL = 24;

async function measureRun(call: Call): Promise<number | undefined> {
  const { o, json, action, name } = call;
  const ctx = collecting(await call.context());
  if (action === "add" && name) return check(ctx, "measure", name, o, "define");
  if (action === "remove" && name) return check(ctx, "measure", name, o, "remove");
  if (action) {
    const { sectionOf } = await import("../../checks.ts");
    return check(ctx, sectionOf(ctx.config, action) ?? "measure", action, o, one(o, "command") ? "define" : "run");
  }
  // As hs ratchets: every number at once is a look, and starts no suite to read one from (NS-882).
  ctx.still = !o.flags.has("run") && !o.flags.has("fresh") && !process.env.CI;
  if (json) return runCapability(ctx, "measure", o);
  const { checkPins } = await import("../../pin-checks.ts");
  const { measureRatchets } = await import("../../ratchets.ts");
  const { ratchetMark, ratchetOutcome, ratchetsOutcome } = await import("../../ratchet-verdict.ts");
  const { takeMeasures } = await import("../../measures.ts");
  const { readings, series, sparkline } = await import("../../measure.ts");
  const trend = (kind: "ratchet" | "measure", name: string) => {
    const s = series(readings(ctx.root, { kind, name }));
    return s.length > 1 ? `${sparkline(s.map((x) => x.value))} over ${s.length} revisions` : "";
  };
  const tag = (hit?: boolean) => (hit ? " (cached)" : "");
  const pins = await checkPins(ctx);
  // A pin that could not run is unknown, not failed (the verdict verify gives it), so it is marked "?".
  const pinMark = (p: { holds: boolean; error?: string }) => (p.holds ? "✓" : p.error ? "?" : "✗");
  // A page of passes hides the one that does not: past a screenful, those that hold are counted.
  const holding = pins.filter((p) => p.holds);
  const folded = holding.length > SCREENFUL && !o.flags.has("all");
  if (folded) console.log(`✓ pin      ${holding.length} hold (--all lists them)`);
  for (const p of folded ? pins.filter((p) => !p.holds) : pins) console.log(`${pinMark(p)} pin      ${p.name.padEnd(16)} ${p.holds ? "holds" : p.error ? "unknown" : "does not hold"}${tag(p.cached)}`);
  const ratchets = await measureRatchets(ctx);
  for (const r of ratchets) {
    console.log(`${ratchetMark(r)} ratchet  ${r.name.padEnd(16)} ${String(r.reading ?? "?").padStart(6)} ${r.compare.includes("non-decreasing") || r.compare.includes("nondecreasing") ? "≥" : "≤"} ${String(r.baseline ?? "—").padEnd(6)} ${r.status.padEnd(11)} ${ratchetOutcome(r) === "holds" ? "" : `${ratchetOutcome(r)} `}${r.existence ? "existence " : ""}${trend("ratchet", r.name)}${tag(r.cached)}${ratchetOutcome(r) === "unknown" && r.detail ? `\n    ${r.detail}` : ""}`);
    if (r.failed) for (const l of r.failed.fails.slice(0, 5)) console.log(`    ${r.failed.task}: ${l.trim()}`);
  }
  const measures = await takeMeasures(ctx);
  for (const m of measures) {
    const delta = m.value !== undefined && m.previous !== undefined && m.value !== m.previous ? ` (${m.value > m.previous ? "+" : ""}${+(m.value - m.previous).toFixed(3)})` : "";
    console.log(`· measure  ${m.name.padEnd(16)} ${String(m.value ?? "?").padStart(6)} ${(m.unit ?? "").padEnd(8)}${delta.padEnd(10)} ${m.error ?? trend("measure", m.name)}${tag(m.cached)}`);
  }
  if (!pins.length && !ratchets.length && !measures.length) console.log("no pins, ratchets or measures; add one with `hs measure add NAME --command ...`");
  // Exit as the gate does: only a hold is 0; fails and unknown are both 1 (OUTCOME_TABLE).
  const { OUTCOME_TABLE, outcomeOf } = await import("../../evidence.ts");
  const outcome = outcomeOf([{ outcome: pins.every((p) => p.holds) ? "holds" : "fails" }, { outcome: ratchetsOutcome(ratchets) }]);
  return OUTCOME_TABLE[outcome].exit;
}

export const command: Command = {
  name: "measure",
  group: "core",
  family: "proof",
  order: 100,
  mode: "run",
  summary: "pins, ratchets and measures with trends (cached by inputs)",
  undo: { add: "measure remove: takes it out of .haystack; refused while a gate requires it" },
  usage: ["measure [--all] [--fresh] [--json]   (--all: every pin that holds by name, however many)", "measure --run                        also starts the task a ratchet is read from, such as the test suite; without it that number is unknown, and the last one is said", "measure NAME", "measure [NAME] --trend [--json]   its readings by revision; alone, every number in outline", "measure add NAME --command C [--unit U] [--inputs \"glob,glob\"] [--apply]", "measure remove NAME [--apply]   take it out of .haystack (dry run unless --apply); refused while a gate requires it"],
  plumbing: { schema: RECEIPT_SCHEMA, json: "ndjson", exits: RECEIPT_EXITS },
  reads: ["pins", "readings"],
  acts: ["write files", "run what .haystack declares"],
  examples: ["measure", "measure source_lines"],
  booleans: ["all", "run", "trend"],
  see: ["ratchets", "gate", "verify"],
  run: measureRun,
};
