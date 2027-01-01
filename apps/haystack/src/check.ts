// hs check (NS-833): is everything we promise true? What hs verify judges (the register, the pins, the ratchets, the boundaries), the repository's own
// `check` task where it has one, then the specs the feature map names, said by capability. verify asks whether a pin's test is there; this runs it.

import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import type { Aspect, Frame } from "./frame.ts";
import { since } from "./style.ts";

/** A claim of the map and the tests that prove it. */
export interface Claim { capability: string; id: string; claim: string; proofs: { file: string; test: string }[] }

/**
 * What a spec did: it ran and passed or failed, it was not run because it is proved as the files are, or there was no time or no runner for it. One in quarantine is not run, and proves
 * nothing: hs verify says the same. */
export type Did = "passed" | "failed" | "proved" | "left" | "gone" | "not ours" | "quarantined";

export const isSpec = (f: string) => /\.(m?[jt]sx?|cjs|mts|cts)$/.test(f);

/** Every spec once, with how many specs can run side by side. */
export const specsOf = (claims: readonly Claim[]): string[] => [...new Set(claims.flatMap((c) => c.proofs.map((p) => p.file)))].sort();

export const workersHere = () => Math.max(1, Math.min(6, availableParallelism() >> 1));
/** How many hs proofs run uses. */
export const proofWorkers = () => Math.min(4, workersHere());

/** What running these specs takes by the times kept of them, and how many have none. */
export interface Cost { specs: number; untimed: number; seconds: number; workers: number }
export function costOf(specs: readonly string[], ms: ReadonlyMap<string, number>, workers: number): Cost {
  const times = specs.flatMap((s) => ms.get(s) ?? []);
  return { specs: specs.length, untimed: specs.length - times.length, seconds: Math.round(Math.max(times.reduce((n, t) => n + t, 0) / workers, ...times, 0) / 1000), workers };
}
/** Longer than somebody waits for without being told (NS-1027); with no times to go by, more than a few. */
export const isLong = (c: Cost): boolean => c.seconds > 60 || c.untimed > 20;
/** That in words, for a page that says to run them: what it takes, and what to run in its place when there is a minute. */
export function costSays(c: Cost): { takes: string; instead: string } | undefined {
  if (!isLong(c)) return undefined;
  const takes = c.seconds > 60 ? `about ${Math.round(c.seconds / 60)} minute${c.seconds < 90 ? "" : "s"} on ${c.workers} worker${c.workers === 1 ? "" : "s"}, by the times kept${c.untimed ? `; ${c.untimed} of the ${c.specs} have none` : ""}` : `nobody knows how long: ${c.untimed} of the ${c.specs} have no time kept`;
  return { takes, instead: "hs check --changed --within 60 runs the cheapest that fit, and records what each reads" };
}

/**
 * What fits in `seconds` on `workers`: a spec that failed last time first, then the cheapest, so that as many promises as can be are looked at. One with
 * no time kept is taken for a slow one. Pure.
 */
export function fitting(specs: readonly string[], ms: ReadonlyMap<string, number>, failed: ReadonlySet<string>, seconds: number, workers: number): { run: string[]; left: string[] } {
  const known = specs.flatMap((s) => ms.get(s) ?? []).sort((a, b) => a - b);
  const slow = known[Math.floor(known.length * 0.9)] ?? seconds * 1000;
  const cost = (s: string) => ms.get(s) ?? slow;
  const lanes = Array.from({ length: workers }, () => seconds * 1000);
  const run: string[] = [];
  const left: string[] = [];
  for (const s of [...specs].sort((a, b) => Number(failed.has(b)) - Number(failed.has(a)) || cost(a) - cost(b) || a.localeCompare(b))) {
    const at = lanes.indexOf(Math.max(...lanes));
    if (cost(s) > lanes[at]!) left.push(s);
    else (lanes[at]! -= cost(s)), run.push(s);
  }
  return { run, left };
}

/** The specs that bun could not load, or that threw outside a test, with the first error of each: they have no test to say it of. Pure. */
export function unloaded(said: string, ran: readonly string[]): Map<string, string> {
  const [out, specs] = [new Map<string, string>(), new Set(ran)];
  let [spec, outside]: [string | undefined, boolean] = [undefined, false];
  for (const line of Bun.stripANSI(said).split("\n")) {
    const head = line.endsWith(":") ? line.slice(0, -1).replace(/^(::group::)?(\.\/)?/, "") : ""; // as GitHub Actions is told it
    if (specs.has(head)) [spec, outside] = [head, false];
    else if (line.startsWith("# Unhandled error between tests")) outside = true;
    else if (spec && outside && !out.has(spec) && /^\s*(error|\w*Error)\b.*: /.test(line)) out.set(spec, `the spec did not load: ${line.trim().slice(0, 160)}`);
  }
  return out;
}

/** A claim that does not hold. `absent`: its spec ran and has no such test, so nothing of it failed (one that failed with nothing like it may not have loaded); `named` is the name that spec has it under, where it has one (NS-1031). */
export interface Broke { id: string; claim: string; file: string; test: string; why: string; absent?: true; named?: string }
export interface Part { capability: string; claims: number; held: number; broke: Broke[]; unsaid: number; /** Of the unsaid, those whose test skipped itself here (NS-878). */ skipped?: { claim: string; file: string; test: string }[] }

/** The claims by capability: those that held, those that did not and why, and those nothing was said of. A claim holds when every test it names passed. Pure. */
export function byCapability(claims: readonly Claim[], did: (spec: string) => Did, ended: (spec: string, test: string) => string, error: (spec: string, test: string) => string | undefined = () => undefined, other: (spec: string, test: string) => string | undefined = () => undefined): Part[] {
  const parts = new Map<string, Part>();
  for (const c of claims) {
    const p = parts.get(c.capability) ?? { capability: c.capability, claims: 0, held: 0, broke: [], unsaid: 0 };
    parts.set(c.capability, p);
    p.claims++;
    const ran = (f: string) => ["passed", "failed", "proved"].includes(did(f));
    const out = (f: string) => ["gone", "quarantined"].includes(did(f));
    const not = c.proofs.filter((x) => out(x.file) || (ran(x.file) && ended(x.file, x.test) !== "passed"));
    // A test that skipped itself said nothing either way, so it breaks no claim and proves none.
    const bad = not.find((x) => out(x.file) || ended(x.file, x.test) !== "skipped");
    if (bad) {
      const end = did(bad.file) === "gone" ? "the spec is gone" : did(bad.file) === "quarantined" ? error(bad.file, bad.test) ?? "its spec is quarantined" : ended(bad.file, bad.test);
      const named = end === "absent" ? other(bad.file, bad.test) : undefined;
      p.broke.push({ id: c.id, claim: c.claim, ...bad, ...(end === "absent" && (named || did(bad.file) !== "failed") ? { absent: true as const } : {}), ...(named ? { named } : {}), why: end === "absent" ? (did(bad.file) === "failed" && !named && error(bad.file, bad.test)) || "the spec ran, and has no test of this name" : end === "failed" ? error(bad.file, bad.test) ?? "it failed" : end });
    } else if (not[0]) p.unsaid++, (p.skipped ??= []).push({ claim: c.claim, ...not[0] });
    else if (c.proofs.length && c.proofs.every((x) => ran(x.file))) p.held++;
    else p.unsaid++;
  }
  return [...parts.values()].sort((a, b) => b.broke.length - a.broke.length || a.capability.localeCompare(b.capability));
}

export interface Checked {
  about: string;
  /** For a change: what the answer rests on (hs assess). */
  rests?: string;
  /** hs verify's own word, and the repository's check task's; absent when one capability was asked about. */
  gadgets: { name: string; ok: boolean; says: string[] }[];
  parts: Part[];
  specs: { run: number; /** Of those, the ones close to a change that no promise names, and how many more it reaches that were not run (NS-1174). */ unnamed?: number; further?: number; /** Of those, the ones no changed file accounts for, and what does for the most of them (NS-884). */ apart?: { specs: number; why: string }; failed: string[]; /** Specs not run because a report of this run names their tests as passed, the tasks that wrote one, and why a report was not taken. */ reported?: { specs: number; by: string[]; /** When the pass was, where it is a kept one (NS-883). */ at?: string; unread: string[]; /** Tests hs reads in a spec that the suite did not have (NS-874). */ misread?: string[] }; /** Each failed test, where the run named them all. */ red?: { spec: string; test: string; why?: string }[]; proved: number; left: string[]; elsewhere: number; /** Why a Python proof said nothing: pytest is not here, say. */ problems?: string[]; };
  /** Those of the specs asked about that must run every time. */
  never?: Never;
  /** What else is known of each test that failed (views/behind.ts). */
  behind?: unknown[];
  /** The files changed while it ran, where something failed (edited.ts). */
  edited?: string[];
  /** For a change: each red, and whether it was there before it (at-base.ts). */
  reds?: { spec: string; test: string; when: "before" | "since" | "unknown"; /** It was run at the base to tell. */ ran?: true; /** Nothing failed: a promise names a test that is not there. */ name?: true }[];
  /** Specs that failed while the machine had `load` times the work it has cores for, and passed when they were run by themselves (NS-1171). */
  busy?: { load: number; specs: string[] };
  /** It was stopped before its end: `specs.left` was not reached (NS-1170). */
  stopped?: true;
  /** NS-929: set where nothing was checked: what would give the check something to look at. */
  nothing?: string[];
  /** What the specs took, not what they waited for. */
  seconds: number;
}

export interface Never { specs: number; of: number; reasons: { why: string; specs: number; ms: number }[] }

/** The specs whose last run can never be taken again, by reason, those that took longest first (NS-880). What a program it started did, it did. Pure. */
export function never(known: readonly { open?: true; why?: string; last?: { ms: number } }[]): Never {
  const by = new Map<string, { why: string; specs: number; ms: number }>();
  for (const k of known) if (k.open) {
    const why = k.why!.replace(/^(starts a program that )+/, "");
    const r = by.get(why) ?? { why, specs: 0, ms: 0 };
    by.set(why, { why, specs: r.specs + 1, ms: r.ms + (k.last?.ms ?? 0) });
  }
  const reasons = [...by.values()].sort((a, b) => b.ms - a.ms || b.specs - a.specs || a.why.localeCompare(b.why));
  return { specs: reasons.reduce((n, r) => n + r.specs, 0), of: known.length, reasons };
}

/**
 * The specs a change need not run: each for a reason, never for not being named (NS-884). Its record stands as the files are, or every promise it serves was
 * shown to hold here another way (`held`: a provider's word, a run at these files). Pure.
 */
export function standing(specs: readonly string[], claims: readonly Claim[], proved: ReadonlySet<string>, held: ReadonlySet<string>): string[] {
  const open = new Set(claims.filter((c) => !held.has(c.id)).flatMap((c) => c.proofs.map((p) => p.file)));
  const named = new Set(claims.flatMap((c) => c.proofs.map((p) => p.file)));
  return specs.filter((s) => proved.has(s) || (named.has(s) && !open.has(s)));
}

/** How many of the specs that ran did so for something that is no changed file, with the reason most of them share. Pure. */
export function apartIn(run: readonly string[], apart: readonly { spec: string; why: string }[]): { specs: number; why: string } | undefined {
  const mine = apart.filter((a) => run.includes(a.spec));
  const [why] = [...Map.groupBy(mine, (a) => a.why)].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  return why === undefined ? undefined : { specs: mine.length, why };
}

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const sum = (parts: readonly Part[], f: (p: Part) => number) => parts.reduce((n, p) => n + f(p), 0);

export const broken = (c: Checked): boolean => c.gadgets.some((g) => !g.ok) || c.specs.failed.length > 0 || c.parts.some((p) => p.broke.length > 0);
/** Nothing failed, and something was not looked at: never a pass (exit 0 is kept for a budget that was asked for). */
export const partial = (c: Checked): boolean => c.parts.some((p) => p.unsaid > 0) || c.specs.left.length > 0;

/** What would give hs check something to look at. About a change it is the specs alone, so only a pin does. Pure. */
export const wouldCheck = (changed: boolean): string[] => [
  "a pin in the feature map ([atlas] source): - pin: CLAIM → FILE › TEST NAME   (hs help pin)",
  ...(changed ? [] : ['a check task of your own: [support.check] command = "…" in .haystack', "a number that may only get better: hs ratchets add NAME --command … --apply"]),
];

const SHOWN = 8;
/** On a page about many parts: enough to begin with, and what lists the rest (NS-1031). */
const FEW = 3;

/** The parts with a test that failed, their first few claims between them; a part alone has the page to itself. */
function failing(parts: readonly Part[]): Aspect[] {
  const bad = parts.map((p) => ({ ...p, broke: p.broke.filter((b) => !b.absent) })).filter((p) => p.broke.length);
  const most = parts.length > 1 ? FEW : SHOWN;
  let room = most;
  const rows = bad.slice(0, SHOWN).map((p): Aspect => {
    const shown = p.broke.slice(0, bad.length > 1 ? Math.min(room, Math.max(1, Math.floor(most / bad.length))) : most);
    room -= shown.length;
    const rest = p.broke.length - shown.length;
    const says = `${p.broke.length} of ${p.claims} do not hold`;
    if (!shown.length) return { name: p.capability, mark: "✗", value: `${says}: hs check ${p.capability}` };
    return { name: p.capability, mark: "✗", value: says, lines: [...shown.flatMap((b) => [b.claim, `  ${b.file} › ${b.test}`, `  ${b.why}`]), ...(rest ? [`… ${rest} more: ${parts.length > 1 ? `hs check ${p.capability}` : "--json lists them"}`] : [])] };
  });
  return bad.length > SHOWN ? [...rows, { name: "more", mark: "✗", value: `${bad.length - SHOWN} more capabilities with claims that do not hold: --json lists them` }] : rows;
}

/** The claims that name a test their spec has not: a fault of the name, said once and apart from what failed. */
function unnamed(parts: readonly Part[]): Aspect[] {
  const all = parts.flatMap((p) => p.broke.filter((b) => b.absent));
  if (!all.length) return [];
  const shown = all.slice(0, FEW).flatMap((b) => [`${b.id}: ${b.file} › ${b.test}`, `  ${b.named ? `it has: ${b.named}` : `${b.why}, nor one like it`}`]);
  return [{ name: "no such test", mark: "✗", value: `${many(all.length, "promise")} name${all.length === 1 ? "s" : ""} a test that ${all.length === 1 ? "its" : "their"} spec does not have`, lines: [...shown, ...(all.length > FEW ? [`… ${all.length - FEW} more: --json lists them`] : [])] }];
}

/** The promises whose test skipped itself: each where they are few, else by spec. */
function skips(all: readonly { claim: string; file: string; test: string }[]): Aspect[] {
  if (!all.length) return [];
  const by = [...Map.groupBy(all, (x) => x.file)].sort((a, b) => b[1].length - a[1].length);
  const lines = all.length < FEW ? all.flatMap((x) => [x.claim, `  ${x.file} › ${x.test}`]) : [...by.slice(0, FEW).map(([file, xs]) => `${file} · ${many(xs.length, "promise")}`), ...(by.length > FEW ? [`… ${by.length - FEW} more specs: --json lists them`] : [])];
  return [{ name: "skipped", mark: "?", value: `${many(all.length, "promise")} not proved: its test skipped itself here`, lines }];
}

/** Whose the reds are, said before they are: those the change has no part in, those it made or may have made (NS-1032, NS-1169), and the wrong names of which that is not known. */
function whose(reds: NonNullable<Checked["reds"]>): Aspect[] {
  if (!reds.length) return [];
  const old = reds.filter((r) => r.when === "before");
  const names = reds.filter((r) => r.when === "unknown" && r.name);
  const mine = reds.filter((r) => r.when !== "before" && !names.includes(r)).sort((a, b) => a.when.localeCompare(b.when));
  const [n, one] = [old.length, old.length === 1];
  const stood = `there before it: ${old.some((r) => r.ran) ? `${one ? "it fails" : "they fail"} the same without it` : `nothing ${one ? "its spec" : "their specs"} ran is changed`}`;
  const sure = mine.every((r) => r.when === "since" && r.ran);
  const all = names.length || mine.length ? `${n} of ${many(reds.length, "red")} ${one ? "was" : "were"}` : one ? "the one red was" : `all ${n} reds were`;
  const value = [
    ...(mine.length ? [`${mine.length} of ${many(reds.length, "red")} ${sure ? (mine.length === 1 ? "is" : "are") : "may be"} its doing`] : []),
    ...(n ? [`${!mine.length ? all : names.length ? `${n} ${one ? "was" : "were"}` : one ? "the other was" : `the other ${n} were`} ${stood}`] : []),
    ...(names.length ? [`${many(names.length, "promise")} ${names.length === 1 ? "names" : "name"} no test there is, and whether that is new is not known`] : []),
  ].join("; ");
  const mark = mine.length && sure ? "✗" : mine.length || names.length ? "?" : "✓";
  return [{ name: "your change", mark, value, lines: [...mine.slice(0, FEW).map((r) => `${r.spec} › ${r.test}${r.when === "since" ? (r.ran ? "  (not red without it)" : "  (not so before it)") : ""}`), ...(mine.length > FEW ? [`… ${mine.length - FEW} more: --json lists them`] : [])] }];
}

export function checkFrame(c: Checked, again: string, behind: readonly string[] = []): Frame {
  const claims = sum(c.parts, (p) => p.claims);
  const held = sum(c.parts, (p) => p.held);
  const bad = c.parts.filter((p) => p.broke.length);
  const skipped = c.parts.flatMap((p) => p.skipped ?? []);
  const named = new Set(c.parts.flatMap((p) => p.broke.flatMap((b) => (b.absent ? [] : [b.file]))));
  const others = c.specs.failed.filter((s) => !named.has(s)); // red in a test that no promise names
  const unpromised = (s: string) => {
    const red = (c.specs.red ?? []).filter((r) => r.spec === s);
    return [`${s} failed in ${red.length > 1 ? `${red.length} tests` : "a test"} no promise names${red.length ? "" : `: hs proofs run ${s} shows it`}`, ...red.slice(0, SHOWN).flatMap((r) => [`  › ${r.test}`, ...(r.why ? [`    ${r.why}`] : [])]), ...(red.length > SHOWN ? [`  and ${red.length - SHOWN} more: hs proofs run ${s}`] : [])];
  };
  const unseen = sum(c.parts, (p) => p.unsaid) - skipped.length;
  const aspects: Aspect[] = [
    ...(c.nothing ? [{ name: "nothing", mark: "?", value: "was checked, so nothing passed. Any of these gives it something to check:", lines: c.nothing } as Aspect] : []),
    ...c.gadgets.map((g): Aspect => ({ name: g.name, mark: g.ok ? "✓" : "✗", value: g.says[0] ?? "", ...(g.says.length > 1 ? { lines: g.says.slice(1) } : {}) })),
    ...(claims ? [{ name: "promises", mark: bad.length ? "✗" : partial(c) ? "?" : "✓", value: [`${held} of ${claims} proved`, `in ${many(c.parts.length, "capability").replace("capabilitys", "capabilities")}`] } as Aspect] : []),
    ...whose(c.reds ?? []),
    ...failing(c.parts),
    ...unnamed(c.parts),
    { name: "specs", value: [`${c.specs.run} run in ${c.seconds} s`, ...(c.specs.unnamed ? [`${c.specs.unnamed} of them named by no promise`] : []), ...(c.specs.apart ? [`${c.specs.apart.specs} of them for something other than these files: ${c.specs.apart.why}`] : []), ...(c.specs.reported?.specs ? [`${c.specs.reported.specs} not run: ${c.specs.reported.by.map((t) => `repo:${t}`).join(" and ")}, ${c.specs.reported.at ? `which passed on these same files ${since(c.specs.reported.at)}` : "run just now"}, names their tests as passed`] : []), ...(c.specs.failed.length ? [`${c.specs.failed.length} failed`] : []), ...(c.specs.proved ? [`${c.specs.proved} not run: they passed, and nothing they read has changed`] : [])], ...(others.length ? { mark: "✗" as const, lines: others.flatMap(unpromised) } : {}) },
    ...(behind.length ? [{ name: "behind it", value: "what hs knows of each test that failed", lines: [...behind] } as Aspect] : []),
    ...(c.specs.reported?.unread.length ? [{ name: "report", value: "not taken, so its specs were run or are proved as before", lines: c.specs.reported.unread } as Aspect] : []),
    ...(c.specs.reported?.misread?.length ? [{ name: "names", mark: "?", value: `${many(c.specs.reported.misread.length, "test")} hs reads in a spec, and the suite had none of that name: a pin on one proves nothing`, lines: [...c.specs.reported.misread.slice(0, SHOWN), ...(c.specs.reported.misread.length > SHOWN ? [`and ${c.specs.reported.misread.length - SHOWN} more: --json has them all`] : [])] } as Aspect] : []),
    ...skips(skipped),
    ...(c.specs.further ? [{ name: "further", value: `${many(c.specs.further, "test file")} that no promise names reach the change only through other files, and were not run: the whole suite does` } as Aspect] : []),
    ...(c.busy ? [{ name: "busy", mark: "?" as const, value: `${many(c.busy.specs.length, "spec")} failed while the machine had ${c.busy.load} times the work it has cores for, and passed alone`, lines: c.busy.specs }] : []),
    ...(c.specs.left.length ? [{ name: "left", mark: "?", value: `${many(c.specs.left.length, "spec")} ${c.stopped ? "had not run when this was stopped" : "did not fit"}, ${unseen ? `so ${many(unseen, "promise")} ${unseen === 1 ? "was" : "were"} not looked at` : "and no promise names them"}: ${again} ${c.stopped && again.endsWith("--changed") ? "goes on from here" : "runs them all"}`, lines: [...c.specs.left.slice(0, SHOWN), ...(c.specs.left.length > SHOWN ? [`… ${c.specs.left.length - SHOWN} more: --json lists them`] : [])] } as Aspect] : []),
    // Most of them, or it is not worth a line: nobody opened hs proofs for the weeks that it was all of ours (NS-879).
    ...(c.never && c.never.specs * 2 >= c.never.of && c.never.specs > 3 ? [{ name: "reuse", value: `${c.never.specs} of ${c.never.of} specs run every time, whatever changed, since hs cannot see all they use. The dearest reason, in ${c.never.reasons[0]!.specs}: ${c.never.reasons[0]!.why}. hs proofs lists them` } as Aspect] : []),
    ...(c.specs.elsewhere ? [{ name: "elsewhere", mark: "?", value: `${many(c.specs.elsewhere, "proof")} hs cannot run${c.specs.problems ? "" : ": not a spec of bun's, pytest's or cargo's"}`, ...(c.specs.problems ? { lines: c.specs.problems.slice(0, SHOWN) } : {}) } as Aspect] : []),
  ];
  return { name: "CHECK", mark: broken(c) ? "✗" : partial(c) || c.nothing ? "?" : "✓", about: c.about, ...(c.rests && !claims && !c.nothing ? { lede: ["No promise's proof is reached by this change."] } : {}), aspects, ...(c.rests ? { after: [c.rests] } : {}) };
}

/**
 * The specs that are there, pytest's, cargo's and a provider's among them apart, those that are not there, those in quarantine with why, and those hs has no runner for: what only a
 * provider names in those (not in `written`) is run its way, which hs does not know.
 */
export function sorted(root: string, specs: readonly string[], quarantine: ReadonlyMap<string, string> = new Map(), written: ReadonlySet<string> = new Set(specs), outside?: ReadonlyMap<string, unknown>) {
  const out = new Map(specs.flatMap((s) => (quarantine.has(s) ? [[s, quarantine.get(s)!] as const] : [])));
  const py = (s: string) => (/\.(py|rs)$/.test(s) || !!outside?.has(s)) && written.has(s);
  const ours = specs.filter((s) => (isSpec(s) || py(s)) && !quarantine.has(s));
  const there = ours.filter((s) => existsSync(join(root, s)));
  return { there: there.filter((s) => !py(s)), python: there.filter(py), gone: ours.filter((s) => !there.includes(s)), notOurs: specs.filter((s) => !isSpec(s) && !py(s) && !quarantine.has(s)), out };
}
