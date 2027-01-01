// The built-in verify: every check, one verdict over what was read (NS-395), and what a project watch reads beside it.

import { boundariesVerdict } from "./boundary-verdict.ts";
import { openWork } from "./effective.ts";
import { envelope, judge as verdictOf, nextSteps, outcomeOf as envelopeOutcome, reasons, type Envelope } from "./evidence.ts";
import { acceptSnapshot, keepEvidence } from "./facts.ts";
import { entering } from "./observation.ts";
import { checkPins } from "./pin-checks.ts";
import { pinsVerdict } from "./pin-verdict.ts";
import { atlasPins } from "./pins.ts";
import { ratchetNotes, ratchetsVerdict, type RatchetResult } from "./ratchet-verdict.ts";
import { measureRatchets } from "./ratchets.ts";
import { lintObservation, providerObservations } from "./read-observations.ts";
import { isDefect, isWork } from "./register-item.ts";
import type { RunContext } from "./run-context.ts";
import { factsOf } from "./run-facts.ts";

export interface Verification {
  dimensions: { register: number; pins: number; ratchets: number; boundaries: number };
  failures: string[];
  stats: Record<string, number>;
  /** The readings behind the verdict, so a receipt can answer "what was it?" later. */
  ratchets: RatchetResult[];
  pins: { name: string; holds: boolean }[];
  /** Open P0/P1 items: what a project watch should not let go quiet. */
  attention: { id: string; what: string; kind: string; pri: string; source: string }[];
  /** Said, not failed: IDs a provider added that its census does not hold yet. */
  notices: string[];
  /** Each provider this run asked: how long its command took, or that its kept answer was reused (NS-694). */
  providers?: { name: string; ms?: number; reused?: boolean }[];
  /** What was observed and what was judged of it, kept apart (evidence.ts, NS-296). */
  evidence: Envelope;
  /** The smallest commands that would move what does not hold (NS-324). */
  next: string[];
}

/** The one line for IDs the identity census (NS-391) does not hold yet; nothing when no census is set or nothing is new. */
export async function censusNotice(ctx: RunContext): Promise<string | undefined> {
  const path = ctx.config.register?.census;
  if (!path) return undefined;
  // From the identity sets, not from a lint (NS-605): the register's IDs and the atlas's, judged against the census file.
  // The snapshot is the command's own (a read's never starts a provider), so this runs nothing.
  const facts = await factsOf(ctx);
  const source = ctx.config.atlas?.source;
  const atlasFile = source && !source.startsWith("provider:") ? source : undefined;
  const { allCapabilities } = await import("./atlas.ts");
  const { judgeIdentities } = await import("./identities.ts");
  const now = { items: facts.register.items.map((i) => i.id), capabilities: atlasFile ? [...allCapabilities(facts.atlas).keys()] : [], pins: atlasFile ? atlasPins(facts.atlas).map((p) => p.pin.id) : [] };
  return judgeIdentities(ctx.root, path, now, {}).warnings[0];
}

/** What a project watch reads beside the verdict: open P0/P1 items, and IDs a provider added that its census lacks. */
export async function watchList(ctx: RunContext): Promise<Pick<Verification, "attention" | "notices" | "providers">> {
  const facts = await factsOf(ctx);
  const census = await censusNotice(ctx);
  return {
    // NS-694: what each provider's command took, so its time is not taken for hs's.
    ...(facts.outputs.length ? { providers: facts.outputs.map((o) => ({ name: o.name, ...(o.reused ? { reused: true } : { ms: o.ms ?? 0 }) })) } : {}),
    attention: openWork(facts.register.items)
      .filter((i) => /^P[01]$/i.test(i.pri))
      .map((i) => ({ id: i.id, what: i.what, kind: i.kind, pri: i.pri, source: `${i.source}:${i.line}` })),
    notices: facts.providers
      .filter((p) => ctx.config.provider?.[p.provider]?.census && (p.added?.items.length || p.added?.pins.length))
      .map((p) => `provider ${p.provider}: ${p.added!.items.length} items and ${p.added!.pins.length} pins are not in its census yet; hs ratchets --update adds them`)
      .concat(census ? [census] : []),
  };
}

/** Gold: one verdict citing its silver facts. Nothing here is written back. */
export async function verify(ctx: RunContext): Promise<Verification> {
  ctx = entering(ctx);
  // Sequential: checks share the cache file and may share the machine. One snapshot first: every dimension reads it.
  const facts = await factsOf(ctx);
  const at = new Date().toISOString();
  const register = facts.register;
  const pins = await checkPins(ctx);
  const ratchets = await measureRatchets(ctx);
  // The register dimension is lint's errors: whatever would stop a downstream tool reading it.
  const { lint } = await import("./lint.ts");
  const linted = facts.providers.length ? await lint(ctx.root, ctx.config, facts.provided, facts.atlas) : await lint(ctx.root, ctx.config);
  const lintSeen = lintObservation(ctx, linted, at);
  const providerSeen = providerObservations(facts, ctx.config);
  const registerV = verdictOf("register", { n: linted.checked.rows, of: "item" }, [lintSeen, ...providerSeen], linted.errors.map((i) => `register: ${i.where}: ${i.message}`), [], ["hs lint"]);
  const pinsV = pinsVerdict("pins", pins, ctx.revision, at, "pin: ");
  const ratchetsV = ratchetsVerdict("ratchets", ratchets, ctx.config, ctx.revision, at, "ratchet: ");
  const { observations: boundarySeen, verdict: boundariesV } = await boundariesVerdict(ctx, "boundaries", at, "boundary: ");
  const unread = ratchets.filter((r) => r.status === "observed");
  // NS-927: said, not failed: what is declared and not there yet, so that a pass is not read as having judged it.
  const notYet = [
    ...ratchetNotes(ratchets),
    ...linted.warnings.filter((w) => w.rule === "missing-source" && !w.where.startsWith("provider:")).map((w) => `${w.where}: ${w.message}`),
  ];
  const evidence = envelope(ctx.revision, [lintSeen, ...providerSeen, ...pinsV.observations, ...ratchetsV.observations, ...boundarySeen], [registerV, pinsV.verdict, ratchetsV.verdict, boundariesV], at);
  const failures = reasons(evidence);
  keepEvidence(ctx.root, "verify", evidence);
  // Work items, not initiatives; and defects means defects and friction (NS-148).
  const work = register.items.filter(isWork);
  const open = openWork(register.items);
  // The verify verdict passed over this snapshot: it accepts it (facts.ts). A failed one leaves the last accepted.
  acceptSnapshot(ctx.root, facts, "verify", envelopeOutcome(evidence.verdicts));
  return {
    dimensions: { register: registerV.explanation.length, pins: pinsV.verdict.explanation.length, ratchets: ratchetsV.verdict.explanation.length, boundaries: boundariesV.explanation.length },
    failures,
    stats: {
      items: work.length,
      open: open.length,
      openDefects: open.filter(isDefect).length,
      pins: pins.length,
      ratchets: ratchets.length,
    },
    ratchets,
    pins: pins.map((p) => ({ name: p.name, holds: p.holds })),
    ...(await watchList(ctx).then((w) => ({ ...w, notices: [...w.notices, ...notYet, ...(unread.length ? [`${unread.length} held value${unread.length === 1 ? "" : "s"} unread by hs (the repository's own tools hold ${unread.length === 1 ? "it" : "them"}): add command = "…" to its [ratchet] to gate ${unread.length === 1 ? "it" : "them"}`] : [])] }))),
    evidence,
    next: nextSteps(evidence),
  };
}
