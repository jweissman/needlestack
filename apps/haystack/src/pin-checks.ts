// Checks the pins: command pins of .haystack, atlas pins and provided ones.

import { commandText, type HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { notePins } from "./anatomy.ts";
import { runCheck } from "./check-command.ts";
import { notRun } from "./evidence.ts";
import { cached, readings, recordedResult, recordReading } from "./measure.ts";
import { collector, notObserved, observing } from "./observation.ts";
import { pinNext, type PinResult } from "./pin-verdict.ts";
import { atlasPins, checkAtlasPins, misnamed, runAtlasPins } from "./pins.ts";
import { named, type RunContext } from "./run-context.ts";
import { factsOf } from "./run-facts.ts";
import { endedBy, why } from "./shell.ts";
import { since } from "./style.ts";

/** A command pin judged without running it: the cached result for these inputs, or a run recorded at this revision; else unknown. */
async function recordedPin(ctx: RunContext, name: string, pin: NonNullable<HaystackConfig["pin"]>[string]): Promise<PinResult> {
  const base = { name, description: pin.description, sources: [commandText(pin.command), ...(pin.inputs ?? [])], proof: "runner" as const };
  const kept = await recordedResult<{ holds: boolean; detail: string[]; error?: string }>(ctx, `pin:${name}`, pin.command, pin);
  if (kept && !kept.error) return { ...base, holds: kept.holds, detail: kept.detail, cached: true };
  const last = readings(ctx.root, { kind: "pin", name }).filter((r) => typeof r.holds === "boolean").at(-1);
  if (last && last.revision === ctx.revision) return { ...base, holds: last.holds!, detail: [`recorded ${since(last.at)} at this revision, not run now (this command only reads)`], cached: true };
  const refresh = pinNext({ name });
  return { ...base, holds: false, detail: [], error: last ? `not observed here: its last run was at ${last.revision.slice(0, 9)}, not this revision; \`${refresh}\` observes it` : notObserved(`pin ${name}`, refresh) };
}

export async function checkPins(ctx: RunContext, only?: string, run = false): Promise<PinResult[]> {
  const out: PinResult[] = [];
  if (run && observing(ctx)) collector(ctx, "the atlas pins' tests", () => undefined);
  for (const [name, pin] of named(ctx.config.pin, only)) {
    // A read judges a command pin by its recorded run (observation.ts); with none that applies it is unknown, naming `hs pins NAME --run`.
    if (observing(ctx)) {
      out.push(await recordedPin(ctx, name, pin));
      continue;
    }
    const { result, cached: hit, why: reused } = await cached(ctx, `pin:${name}`, pin.command, pin, async () => {
      const r = await runCheck(ctx, `pin ${name}`, pin.command, pin.timeout);
      const error = endedBy(r);
      return { holds: r.exitCode === 0 && !r.timedOut, detail: r.exitCode === 0 ? r.tail.slice(-5) : why(r, 5), ...(error ? { error } : {}) };
    });
    recordReading(ctx.root, { kind: "pin", name, at: new Date().toISOString(), revision: ctx.revision, holds: result.holds, cached: hit });
    out.push({ name, description: pin.description, ...result, cached: hit, ...(reused ? { reused } : {}), sources: [commandText(pin.command), ...(pin.inputs ?? [])], proof: "runner" });
  }
  // Atlas pins: executable docs, checked quasi-statically (`run` runs their tests first). The atlas is the command's
  // snapshot (facts.ts), so a projected atlas reads the same register every other requirement reads.
  const facts = await factsOf(ctx, run);
  const atlas = facts.atlas;
  const quarantine = ctx.config.pins?.quarantine;
  const atlasResults = run ? await runAtlasPins(ctx.root, atlas, ctx.revision, undefined, quarantine) : await checkAtlasPins(ctx.root, atlas, ctx.revision, quarantine);
  const files = (proofs: { file: string }[] | undefined) => [...new Set((proofs ?? []).map((p) => p.file))];
  const proved = new Map(atlasPins(atlas).map(({ pin }) => [pin.id, files(pin.proofs)]));
  for (const p of atlasResults.filter((p) => !only || p.name === only)) out.push({ name: p.name, description: p.claim, holds: p.holds, detail: p.detail, ...(p.failed ? { failed: p.failed } : {}), sources: proved.get(p.name) ?? [], proof: p.proof, ...(p.stale ? { stale: p.stale } : {}), ...(p.error ? { error: p.error } : {}) });
  // Provided pins (NS-270): the repository's own runner vouches for what hs cannot read; faults fail closed.
  if (facts.providers.length) {
    const { asPins } = await import("./providers.ts");
    const given = new Map(facts.providers.flatMap((r) => Object.entries(r.proofs)));
    const vouched = new Map([...given].map(([name, ps]) => [name, files(ps)] as const));
    // A provider says that a pin does not hold, not which of its proofs: with one, it is that one.
    const single = (p: { name: string; holds: boolean }) => (!p.holds && given.get(p.name)?.length === 1 ? { failed: given.get(p.name)!.map((x) => ({ spec: x.file, test: x.test, revision: ctx.revision })) } : {});
    const wrong = new Set((await misnamed(ctx.root, atlas)).map((m) => m.id));
    for (const p of asPins(facts.providers).filter((p) => !only || p.name === only)) {
      const error = p.name.startsWith("provider:") ? p.detail.find(notRun) : undefined;
      out.push({ name: p.name, description: p.claim, holds: p.holds, detail: p.detail, ...single(p), sources: vouched.get(p.name) ?? [], proof: "provider", ...(wrong.has(p.name) ? { misnamed: true } : {}), ...(error ? { error } : {}) });
    }
  }
  notePins(out);
  return out;
}
