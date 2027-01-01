// Judges what hs checks itself: lint, pins, ratchets, boundaries and a bound over a measure. Each reads its own check and returns its verdict.

import { commandText } from "../../../packages/protocol/src/index.ts";
import { boundariesVerdict } from "./boundary-verdict.ts";
import type { Observation } from "./evidence.ts";
import { holdsIf, judgedBy, misconfigured, unknown, type Judge } from "./gate-rules.ts";
import { takeMeasures } from "./measures.ts";
import { observing } from "./observation.ts";
import { checkPins } from "./pin-checks.ts";
import { pinsVerdict } from "./pin-verdict.ts";
import { ratchetsVerdict, type RatchetResult } from "./ratchet-verdict.ts";
import { measureRatchets, providedRatchets } from "./ratchets.ts";
import { lintObservation, providerObservations } from "./read-observations.ts";
import { nothingNamed, parseBound } from "./requirements.ts";
import { factsOf, lintFacts } from "./run-facts.ts";

/** `lint`, and `lint:strict`, where a warning fails too (NS-497), as `hs lint --strict` does. */
export const judgeLint: Judge = async ({ ctx, req, at }) => {
  const strict = req === "lint:strict";
  const r = await lintFacts(ctx);
  const failing = strict ? [...r.errors, ...r.warnings] : r.errors;
  return holdsIf(!failing.length, {
    over: { n: r.checked.rows, of: "item" },
    detail: failing.map((i) => `${i.where}: ${i.message}`),
    observations: [lintObservation(ctx, r, at), ...providerObservations(await factsOf(ctx), ctx.config)],
    next: [strict ? "hs lint --strict" : "hs lint"],
  });
};

/** `pins`; `pins:ran`, where one never run is not known to hold. */
export const judgePins: Judge = async ({ ctx, req, at }) => {
  const unread = (await lintFacts(ctx)).errors.filter((i) => i.message.startsWith("pin is not nested")).map((i) => `${i.where}: ${i.message}, so it was not checked`);
  return judgedBy(pinsVerdict(req, await checkPins(ctx), ctx.revision, at, "", req === "pins:ran", unread));
};

/** `pin: GLOB`. */
export const judgePin: Judge = async ({ ctx, req, arg, at }) => {
  const all = await checkPins(ctx);
  const glob = new Bun.Glob(arg);
  const pins = all.filter((p) => glob.match(p.name));
  if (!pins.length) return misconfigured(nothingNamed(req, { pin: all.map((p) => p.name) }));
  return judgedBy(pinsVerdict(req, pins, ctx.revision, at));
};

export const judgeRatchets: Judge = async ({ ctx, req, at }) => judgedBy(ratchetsVerdict(req, await measureRatchets(ctx), ctx.config, ctx.revision, at));

/** `ratchet: NAME`, or a glob over their names, as pins take one ("ratchet: *_haystack": an app's own, NS-342). */
export const judgeRatchet: Judge = async ({ ctx, req, arg, at }) => {
  const all = Object.keys(ctx.config.ratchet ?? {});
  const names = all.filter((n) => n === arg || new Bun.Glob(arg).match(n));
  // A provider's numeric ratchets are `PROVIDER/NAME` (NS-333); one it should give and does not is an error, not "no match".
  const readings: RatchetResult[] = [...(await providedRatchets(ctx, arg))];
  if (!names.length && !readings.length) return misconfigured(nothingNamed(req, { ratchet: all, provider: Object.keys(ctx.config.provider ?? {}) }));
  for (const n of names) readings.push(...(await measureRatchets(ctx, n))); // in turn: checks share the cache and the machine
  return judgedBy(ratchetsVerdict(req, readings, ctx.config, ctx.revision, at));
};

export const judgeBoundaries: Judge = async ({ ctx, req, at }) => judgedBy(await boundariesVerdict(ctx, req, at));

/** `boundary: NAME`. */
export const judgeBoundary: Judge = async ({ ctx, req, arg, at }) =>
  ctx.config.boundary?.[arg] ? judgedBy(await boundariesVerdict(ctx, req, at, "", arg)) : misconfigured(nothingNamed(req, { boundary: Object.keys(ctx.config.boundary ?? {}) }));

/** `measure: NAME OP N`. */
export const judgeMeasure: Judge = async ({ ctx, req, arg, at }) => {
  const b = parseBound(arg);
  if (!b) return misconfigured(`cannot read "${req}" (measure:NAME OP N, OP one of <, <=, >, >=, ==)`);
  const { name } = b;
  const m = ctx.config.measure?.[name];
  if (!m) return misconfigured(nothingNamed(req, { measure: Object.keys(ctx.config.measure ?? {}) }));
  const [r] = await takeMeasures(ctx, name);
  const seen: Observation = { id: `measure:${name}`, value: r?.value, sources: [commandText(m.command), ...(m.inputs ?? [])], revision: ctx.revision, at, execution: r?.value === undefined ? "error" : r.cached ? "reused" : "ran", ...(r?.cached ? { reused: r.reused ?? "its declared inputs are unchanged" } : {}), ...(r?.value === undefined ? { error: r?.error ?? "no reading" } : {}) };
  if (r?.value === undefined) return unknown(`${name} could not be measured (${r?.error})`, observing(ctx) ? "never run" : "broke", [`hs measure ${name}`], { observations: [seen] });
  return holdsIf(b.within(r.value), { over: { n: 1, of: "number" }, detail: [`${name} = ${r.value}${r.unit ? ` ${r.unit}` : ""}`], observations: [seen] });
};
