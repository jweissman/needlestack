// What a landing says early of the bounds the release gate holds.

import { takeMeasures } from "./measures.ts";
import { parseBound } from "./requirements.ts";
import type { RunContext } from "./run-context.ts";

/** What a landing will spend on the release gate's bounds (NS-762), by the times their commands took before. */
const BOUNDS_MS = 1000;

/**
 * NS-762: the `measure:` bounds of [gate.release] that the tree at `ctx.root` does not hold, one line each, so that a landing says so hours before the
 * release refuses. A warning's words, never a verdict. Looked at only where it is cheap, by what hs knows: a reading already taken at this revision
 * (`seen`), else a command whose recorded time fits what is left of the budget. A measure never timed, or dear, is not looked at and not mentioned.
 * A bound the land gate holds too is that gate's to say.
 */
export async function crossedBounds(ctx: RunContext, held: string[], seen: (name: string) => number | undefined, timed: (name: string) => number | undefined): Promise<string[]> {
  const bounds = (ctx.config.gate?.release?.requires ?? []).flatMap((r) => {
    const b = r.trim().startsWith("measure:") ? parseBound(r.trim().slice("measure:".length)) : undefined;
    return b && ctx.config.measure?.[b.name] && !held.includes(r) ? [{ req: r.trim(), ...b }] : [];
  });
  const said = new Map<string, string>();
  const say = (b: (typeof bounds)[number], value: number) => {
    if (!b.within(value)) said.set(b.req, `the release would refuse this: ${b.name} is ${value}${ctx.config.measure![b.name]!.unit ? ` ${ctx.config.measure![b.name]!.unit}` : ""}, and [gate.release] requires ${b.req}`);
  };
  let left = BOUNDS_MS;
  // Cheapest first, so one slow measure does not use up what several quick ones need.
  for (const b of [...bounds].sort((a, z) => (timed(a.name) ?? Infinity) - (timed(z.name) ?? Infinity))) {
    let value = seen(b.name);
    const ms = timed(b.name);
    if (value === undefined && ms !== undefined && ms <= left) {
      left -= ms;
      // Given the budget and a little more: one that has grown slow is cut off, and its new time keeps it out of the next landing.
      const config = { ...ctx.config, measure: { [b.name]: { ...ctx.config.measure![b.name]!, timeout: BOUNDS_MS / 500 } } };
      value = (await takeMeasures({ ...ctx, config }, b.name))[0]?.value;
    }
    if (value !== undefined) say(b, value);
  }
  return bounds.flatMap((b) => said.get(b.req) ?? []);
}
