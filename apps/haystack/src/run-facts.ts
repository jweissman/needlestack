// The facts a command judges over: the providers' snapshot, and lint of it.

import { runCheck } from "./check-command.ts";
import { hydrate, type Facts } from "./facts.ts";
import type { RunContext } from "./run-context.ts";

/** The command's facts snapshot (facts.ts): providers run once, through the same shell as every check. */
export function factsOf(ctx: RunContext, fresh = false): Promise<Facts> {
  return hydrate(ctx, (command, timeout) => runCheck(ctx, `the provider command ${command}`, command, timeout), !!ctx.fresh || fresh);
}

/** lint over the command's snapshot: a provider's items are this command's, so lint never waits on pins (NS-315). */
export async function lintFacts(ctx: RunContext) {
  const { lint } = await import("./lint.ts");
  const facts = ctx.config.provider ? await factsOf(ctx) : undefined;
  return facts?.providers.length ? lint(ctx.root, ctx.config, facts.provided, facts.atlas) : lint(ctx.root, ctx.config);
}
