// hs measure (NS-295: one file per command, NS-382: the directory is the registry).

import { one, runCapability, check } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function measureRun(call: Call): Promise<number | undefined> {
  const { o, json, action, name } = call;
  const ctx = await call.context();
  if (action === "add" && name) return check(ctx, "measure", name, o, "define");
  if (action) {
    const { sectionOf } = await import("../../checks.ts");
    return check(ctx, sectionOf(ctx.config, action) ?? "measure", action, o, one(o, "command") ? "define" : "run");
  }
  if (json) return runCapability(ctx, "measure", o);
  const { checkPins, measureRatchets, takeMeasures } = await import("../../execute.ts");
  const { readings, series, sparkline } = await import("../../measure.ts");
  const trend = (kind: "ratchet" | "measure", name: string) => {
    const s = series(readings(ctx.root, { kind, name }));
    return s.length > 1 ? `${sparkline(s.map((x) => x.value))} over ${s.length} revisions` : "";
  };
  const tag = (hit?: boolean) => (hit ? " (cached)" : "");
  const pins = await checkPins(ctx);
  for (const p of pins) console.log(`${p.holds ? "✓" : "✗"} pin      ${p.name.padEnd(16)} ${p.holds ? "holds" : "does not hold"}${tag(p.cached)}`);
  const ratchets = await measureRatchets(ctx);
  for (const r of ratchets)
    console.log(`${r.status === "regressed" || r.status === "error" ? "✗" : "✓"} ratchet  ${r.name.padEnd(16)} ${String(r.reading ?? "?").padStart(6)} ${r.compare.includes("non-decreasing") || r.compare.includes("nondecreasing") ? "≥" : "≤"} ${String(r.baseline ?? "—").padEnd(6)} ${r.status.padEnd(11)} ${r.existence ? "existence " : ""}${trend("ratchet", r.name)}${tag(r.cached)}`);
  const measures = await takeMeasures(ctx);
  for (const m of measures) {
    const delta = m.value !== undefined && m.previous !== undefined && m.value !== m.previous ? ` (${m.value > m.previous ? "+" : ""}${+(m.value - m.previous).toFixed(3)})` : "";
    console.log(`· measure  ${m.name.padEnd(16)} ${String(m.value ?? "?").padStart(6)} ${(m.unit ?? "").padEnd(8)}${delta.padEnd(10)} ${m.error ?? trend("measure", m.name)}${tag(m.cached)}`);
  }
  if (!pins.length && !ratchets.length && !measures.length) console.log("no pins, ratchets or measures; add one with `hs measure add NAME --command ...`");
  const bad = !pins.every((p) => p.holds) || ratchets.some((r) => r.status === "regressed" || r.status === "error");
  return bad ? 1 : 0;
}

export const command: Command = {
  name: "measure",
  group: "core",
  order: 100,
  mode: "run",
  summary: "pins, ratchets and measures with trends (cached by inputs)",
  usage: ["measure [--fresh] [--json]", "measure NAME", "measure add NAME --command C [--unit U] [--apply]"],
  reads: ["pins", "readings"],
  beyond: ["check runs"],
  run: measureRun,
};
