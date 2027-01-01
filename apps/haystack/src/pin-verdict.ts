// A pin as it was judged: the result, its words, and the verdict over a set. Nothing here runs a command.

import { censusGone, censusNext } from "./anatomy.ts";
import { causeOf, judge as verdictOf, pinObservation, type Outcome } from "./evidence.ts";

export interface PinResult {
  name: string;
  holds: boolean;
  description?: string;
  detail: string[];
  /** The proofs that do not hold (NS-942). */
  failed?: { spec: string; test: string; revision: string }[];
  cached?: boolean;
  /** With `cached`: why the kept result could stand in for a run (NS-298). */
  reused?: string;
  /** Why it could not run (a timeout, a signal, the sandbox): no verdict on the claim (evidence.ts). */
  error?: string;
  /** The command and inputs, or the proving files. */
  sources?: string[];
  /** How it was proved (NS-300): reference (declared and present, no recorded run), runner (it ran and passed) or provider (vouched). */
  proof?: "reference" | "runner" | "provider";
  /** Vouched for by a provider, and its proof names a test that its spec has under another group (NS-1030). */
  misnamed?: boolean;
  /** Held by reference, with a recorded passing run only from another revision (NS-394): unknown to `pins:ran`, cause stale. */
  stale?: string;
}

/** A pin's failure in words; a provider's fault says what went wrong (a missing ID, a summary that disagrees). */
export const pinReason = (p: PinResult) => p.error ? `${p.name} was not judged: ${p.error}` : `${p.name} does not hold${p.name.startsWith("provider:") && p.detail?.length ? `: ${p.detail.join("; ")}` : ""}`;

/** The smallest command that re-runs one pin: its capability's proofs, its own command, or the provider. A pin a provider vouches for is opened: that says what proves it (NS-805). */
export const pinNext = (p: Pick<PinResult, "name" | "proof">): string =>
  p.proof === "provider" ? `hs pins ${p.name}` : p.name.startsWith("provider:") ? "hs verify" : p.name.includes("/") ? `hs check ${p.name.slice(0, p.name.lastIndexOf("/"))}` : `hs pins ${p.name} --run --fresh`;

/** What a set of pins comes to: one that could not run is unknown, not failed (NS-393). */
export const pinsOutcome = (pins: Pick<PinResult, "holds" | "error">[]): Outcome => (pins.every((p) => p.holds) ? "holds" : pins.every((p) => p.holds || p.error) ? "unknown" : "fails");

/** The next steps for one pin: a provider's census disappearance says restore or retire (NS-480), else `pinNext`. */
export function pinNexts(p: Pick<PinResult, "name" | "proof"> & { detail?: string[] }): string[] {
  const gone = p.name.startsWith("provider:") ? (p.detail ?? []).map(censusGone).find(Boolean) : undefined;
  return gone ? censusNext(gone) : [pinNext(p)];
}

/**
 * The observations a set of pins gives, and the verdict over them: a pin that could not run is unknown, not false.
 * A pin held by reference alone (declared and present, never run) holds as the ontology defines (quasi-statically) and
 * says so in its observation. A line of the map that says a promise and could not be read (`unread`) leaves the set unknown: it may be the one that is broken. `ran` asks for more (the gate rule "pins:ran", NS-392): each such pin is unknown, cause "never run".
 */
export function pinsVerdict(rule: string, pins: PinResult[], revision: string, at: string, prefix = "", ran = false, unread: string[] = []) {
  const neverRun = (p: PinResult) => ran && p.holds && p.proof === "reference";
  const observations = pins.map((p) => ({ ...pinObservation(p, revision, at), ...(neverRun(p) ? { cause: p.stale ? ("stale" as const) : ("never run" as const) } : {}) }));
  const bad = pins.filter((p) => !p.holds);
  const verdict = verdictOf(
    rule,
    { n: pins.length, of: "pin" },
    observations,
    bad.filter((p) => !p.error).map((p) => prefix + pinReason(p)),
    [...unread.map((why) => ({ why, cause: "config" as const })), ...(ran && !pins.length ? [{ why: "there is no pin, so none of them ran", cause: "never run" as const }] : []), ...bad.filter((p) => p.error).map((p) => ({ why: prefix + pinReason(p), cause: causeOf(p.error!) })), ...pins.filter(neverRun).map((p) => ({ why: `${prefix}${p.name} ${p.stale ? `has a stale run: ${p.stale}` : "was never run: it holds by reference only, no recorded run"}`, cause: p.stale ? ("stale" as const) : ("never run" as const) }))],
    [...(unread.length ? ["hs lint"] : []), ...bad.flatMap(pinNexts), ...pins.filter(neverRun).map(pinNext)],
  );
  const failed = bad.flatMap((p) => p.failed ?? []).map((f) => ({ rule, ...f }));
  return { observations, verdict: failed.length ? { ...verdict, failed } : verdict };
}
