// The observation policy (NS-605, docs/decisions/2026-12-16-reads-are-observations.md). Every run context carries one:
//
//   collect  (explicit: `collecting(ctx)`) the command is documented to run declared commands (verify, land, ratchets --update, measure, support, the gates).
//   observe  (the default, NS-614) a read: it may use an applicable recorded observation, inspect statically, or say "unknown" and name the
//            command that refreshes it. It never starts a provider, pin, measure, ratchet or support command.
//
// Enforcement is at the places a declared command is started: each goes through `collector`, which throws under
// observe, so a read that reaches one by accident fails loudly instead of running it. `run: false` (the older judge-only
// switch, NS-395) is the same policy.

export type Policy = "collect" | "observe";

/** What a context needs to carry its policy. */
export interface Policed {
  policy?: Policy;
  /** false: judge only (NS-395); the same as policy "observe". */
  run?: boolean;
  /** A read grant's context (NS-614): it observes, and a command's own `collecting(...)` cannot lift it. */
  readOnly?: boolean;
}

export const policyOf = (ctx: Policed): Policy => (ctx.policy === "collect" && ctx.run !== false && !ctx.readOnly ? "collect" : "observe");
export const observing = (ctx: Policed): boolean => policyOf(ctx) === "observe";

/** A copy with these fields set; getters (a run context's lazy revision, NS-331) are carried over, not read. */
function withFields<T extends Policed>(ctx: T, fields: Partial<Policed>): T {
  const own: Record<string, PropertyDescriptor> = Object.getOwnPropertyDescriptors(ctx);
  for (const [k, v] of Object.entries(fields)) own[k] = { value: v, enumerable: true, writable: true, configurable: true };
  return Object.defineProperties({}, own) as T;
}

/** The same context, observing: for a read built on a collecting context. */
export const observed = <T extends Policed>(ctx: T): T => withFields(ctx, { policy: "observe" });
/** The same context, collecting: a command documented to collect says so explicitly. */
export const collecting = <T extends Policed>(ctx: T): T => (ctx.readOnly ? ctx : withFields(ctx, { policy: "collect", run: undefined }));
/**
 * The way in to a command that runs declared commands (verify, a gate, a ratchet update, a capability, a landing): a context
 * that never said it observes (no policy, no judge-only run, no read grant) collects here. A read that took `observed(...)`
 * stays observing even when it reaches one of these.
 */
export const entering = <T extends Policed>(ctx: T): T => (ctx.policy === "observe" || ctx.run === false || ctx.readOnly || ctx.policy === "collect" ? ctx : collecting(ctx));
/** The same context, observing for good: what an MCP read grant hands its tools, so none can collect. */
export const sealed = <T extends Policed>(ctx: T): T => withFields(ctx, { policy: "observe", readOnly: true });

/** The words for a value a read could not observe: it names the command that would. */
export const notObserved = (what: string, refresh: string): string => `not observed: this command only reads, and no applicable recorded observation of ${what} exists; \`${refresh}\` observes it`;

/** The one gate on starting a declared command: throws under observe (a bug in the read, never a user error). */
export function collector<T>(ctx: Policed, what: string, run: () => T): T {
  if (observing(ctx)) throw new Error(`a read tried to run ${what}: reads observe and never collect (NS-605); this is a bug in the command, which must pass the collecting policy explicitly`);
  return run();
}
