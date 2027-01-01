// Judges `register: no open …`: the items that show it does not hold, or why it cannot be known.

import { stateIn } from "./effective.ts";
import { holdsIf, misconfigured, unknown, type Judge } from "./gate-rules.ts";
import { registerObservation } from "./read-observations.ts";
import type { Item } from "./register.ts";
import { mapUnread, parseRegisterRule, registerNames, resolveRegisterRule, type RegisterRule } from "./requirements.ts";
import { factsOf } from "./run-facts.ts";

/**
 * `no open P0|P1|<kind> [in <capability>]` over the register's items; returns the offenders. A capability covers what is under it, and an
 * [atlas] alias is the capability it stands for.
 */
export function registerRule(rule: string | RegisterRule, items: Item[], aliases: Record<string, string> = {}): Item[] {
  const r = typeof rule === "string" ? parseRegisterRule(rule) : rule;
  if (!r?.what) throw new Error(`unknown register rule "${String(rule)}" (no open P0|P1|<kind> [in <capability>])`);
  const { what, capability } = r;
  const byPri = /^P\d$/i.test(what);
  const real = (c: string) => aliases[c] ?? c;
  const under = (c: string, of: string) => c === of || c.startsWith(`${of}/`);
  return items.filter(
    (i) =>
      i.state !== "closed" &&
      // Initiatives are the frame work moves in, not work: a priority rule never counts them.
      (byPri ? i.kind !== "initiative" && i.pri.toLowerCase() === what.toLowerCase() : i.kind === what) &&
      (!capability || (!!i.capability && (under(i.capability, capability) || under(real(i.capability), real(capability))))),
  );
}

export const judgeRegister: Judge = async ({ ctx, arg, at }) => {
  const facts = await factsOf(ctx);
  const { items, faults, partial } = facts.register;
  // NS-695: whichever way it goes, the verdict cites the register it was judged over.
  const observations = [registerObservation(ctx, facts, at)];
  try {
    // NS-756: the goal's own rule: nothing left of what the mission took on.
    const names = registerNames(ctx.config, items, facts.atlas, mapUnread(ctx.root, ctx.config, facts.atlas));
    const resolved = resolveRegisterRule(arg, names, !!ctx.inScope);
    // A rule that reads as a mission's scope where there is none cannot be judged whatever the register holds.
    const scoped = (resolved.rule ?? parseRegisterRule(arg))?.scope === true;
    if (scoped && !ctx.inScope) return misconfigured(`"register: ${arg}" judges a mission's scope: name it among a mission's targets`);
    const picked = scoped ? await ctx.inScope!(items) : [];
    if (scoped && !picked.length) return unknown("the mission's scope has no items, so nothing of it is shown to be closed", "unread", ["hs mission scope"], { observations });
    // A held item still counts: putting work on hold is not a way past a gate. The line says it is held.
    const state = stateIn(items);
    const rule = resolved.rule ?? parseRegisterRule(arg);
    if (!rule) return misconfigured(`unknown register rule "${arg}" (no open P0|P1|<kind> [in <capability>])`);
    const bad = rule.scope && !rule.what ? picked.filter((i) => i.state !== "closed") : registerRule(rule, rule.scope ? picked : items, ctx.config.atlas?.aliases);
    // A source committed before and unreadable now: the absence is not known, whatever lint requires (NS-421). Items found are still failures.
    if (!bad.length && partial.length) return unknown(`the register is partial, so "${arg}" cannot be claimed: ${partial.map((p) => `${p.source} is ${p.why}; restore it (${p.restore})`).join("; ")}`, "unread", partial.map((p) => p.restore), { observations });
    // Over a register hs could not wholly read, "none open" is not known (NS-392): unknown, naming the fault. Open items found are still failures.
    if (!bad.length && faults.length) return unknown(`the register was not wholly read, so "${arg}" cannot be claimed: ${faults[0]}${faults.length > 1 ? ` (and ${faults.length - 1} more)` : ""}`, "unread", ["hs lint"], { observations });
    // NS-945: nothing found under a name nothing has is no absence.
    if (!bad.length && resolved.problem !== undefined) return unknown(`"register: ${arg}": ${resolved.problem}`, resolved.cause, ["hs lint"], { observations });
    return holdsIf(!bad.length, { over: { n: scoped ? picked.length : items.length, of: "item" }, detail: bad.map((i) => `${i.id} ${i.pri} ${i.kind} ${state(i)}: ${i.what}`), observations, ...(bad.length ? { witnesses: bad.map((i) => i.id) } : {}) });
  } catch (e) {
    return misconfigured((e as Error).message);
  }
};
