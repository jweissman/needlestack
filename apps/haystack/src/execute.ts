// The engine: which of hs's own checks a capability name stands for. A declared command is capability-run.ts's, and
// each check is a module of its own.

import type { Receipt } from "../../../packages/protocol/src/index.ts";
import { runDeclared, runRequest, type Emit, type Handler, type Request } from "./capability-run.ts";
import { OUTCOME_TABLE, outcomeOf as envelopeOutcome } from "./evidence.ts";
import type { RunContext } from "./run-context.ts";

const handlers = new Map<string, Handler>();

/**
 * Registers the handler for a built-in capability that another file owns: a higher layer's (workflow or
 * experience), or gate and verify, which gate.ts answers and which this file may not import back. handlers.ts registers them (NS-308). This is
 * the seed of one command registry (NS-295).
 */
export function handle(name: string, handler: Handler): void {
  handlers.set(name, handler);
}

/** What is built in, then what a higher layer registered, then the declared command. A check is loaded when it is asked for, not at startup. */
const engine: Handler = async (kit) => {
  const { ctx, req, capability, event, receipt } = kit;
  switch (capability.name) {
    case "pins": {
      const { checkPins } = await import("./pin-checks.ts");
      const { pinsOutcome } = await import("./pin-verdict.ts");
      const pins = await checkPins(ctx, undefined, req.inputs?.run === "true");
      for (const p of pins) event("finding", `${p.holds ? "✓" : "✗"} pin ${p.name}${p.holds ? "" : `: ${p.detail.join("; ")}`}`, p);
      // Pins alone never accept a snapshot: only the verify gate's passing verdict does (acceptSnapshot, NS-394).
      return receipt(OUTCOME_TABLE[pinsOutcome(pins)].status, { pins });
    }
    case "ratchets": {
      const { measureRatchets } = await import("./ratchets.ts");
      const { ratchetFinding, ratchetsOutcome, withVerdict } = await import("./ratchet-verdict.ts");
      const ratchets = await measureRatchets(ctx);
      for (const r of ratchets) event("finding", ratchetFinding(r), r);
      for (const r of ratchets) if (r.note) event("finding", r.note);
      return receipt(OUTCOME_TABLE[ratchetsOutcome(ratchets)].status, { ratchets: ratchets.map(withVerdict) });
    }
    case "measure": {
      const { checkPins } = await import("./pin-checks.ts");
      const { pinsOutcome } = await import("./pin-verdict.ts");
      const { measureRatchets } = await import("./ratchets.ts");
      const { ratchetFinding, ratchetsOutcome, withVerdict } = await import("./ratchet-verdict.ts");
      const { takeMeasures } = await import("./measures.ts");
      const pins = await checkPins(ctx);
      const ratchets = await measureRatchets(ctx);
      const measures = await takeMeasures(ctx);
      for (const p of pins) event("finding", `${p.holds ? "✓" : "✗"} pin ${p.name}${p.cached ? " (cached)" : ""}`);
      for (const r of ratchets) event("finding", ratchetFinding(r, r.cached));
      for (const m of measures) event("finding", `measure ${m.name} ${m.value ?? m.error}${m.unit ? ` ${m.unit}` : ""}${m.cached ? " (cached)" : ""}`);
      return receipt(OUTCOME_TABLE[envelopeOutcome([{ outcome: pinsOutcome(pins) }, { outcome: ratchetsOutcome(ratchets) }])].status, { pins, ratchets: ratchets.map(withVerdict), measures });
    }
    case "lint": {
      const { lintFacts } = await import("./run-facts.ts");
      const r = await lintFacts(ctx);
      for (const i of r.errors) event("finding", `✗ ${i.where} ${i.message}`);
      return receipt(r.errors.length ? "failed" : "passed", { ...r, failures: r.errors.map((i) => `${i.where}: ${i.message}`) });
    }
    case "atlas": {
      const { atlasView } = await import("./atlas.ts");
      const { readAtlas } = await import("./facts.ts");
      const { readRegister } = await import("./register.ts");
      const facts = await readRegister(ctx.root, ctx.config.register);
      const read = await readAtlas(ctx.root, ctx.config, facts.items);
      return receipt("passed", { ...atlasView(read.atlas, facts.items, ctx.config.atlas?.aliases), ...(read.stale ? { stale: read.stale } : {}) });
    }
    default: {
      // A capability a higher layer owns (handlers.ts registers them): core never imports upward (NS-308).
      return await (handlers.get(capability.name) ?? runDeclared)(kit);
    }
  }
};

/** Runs a capability and leaves its receipt in the local ledger. */
export const execute = (ctx: RunContext, req: Request, emit: Emit, signal?: AbortSignal): Promise<Receipt> => runRequest(ctx, req, emit, signal, engine);
