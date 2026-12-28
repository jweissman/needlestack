// Shadow adoption (NS-323): hs watches a repository for a while without changing it — no .haystack, no CI step, no
// file in the working tree — and then says what it would have caught, what it could not read, what drifted, what
// is costly, and which findings recur (useful) against those seen once (noise). From that it proposes the smallest
// first gate: a short .haystack that starts green.
//
//   hs shadow              observe once (reading only); --run also times the repository's own declared checks
//   hs shadow report       the window so far (--days N, default 7); --apply writes the proposed .haystack
//
// Observations live in <git-dir>/haystack/shadow.ndjson, outside the working tree.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { CASES, completenessOf, type Completeness } from "./adopt.ts";
import { localState } from "./ledger.ts";

export interface Finding {
  level: "error" | "warning";
  rule: string;
  where: string;
  says: string;
}

export interface CheckTime {
  name: string;
  passed: boolean;
  seconds: number;
}

export interface ShadowObservation {
  at: string;
  revision: string;
  /** Whether the repository already had a .haystack (then this is not shadowing, and the report says so). */
  configured: boolean;
  /** What hs read: register sources and rows, and the feature map if any. */
  read: { sources: string[]; rows: number; atlas: string | null };
  findings: Finding[];
  /** What it could not read: state words nobody has said the meaning of, files it set aside. */
  unread: string[];
  /** The repository's own checks, timed, when observed with --run. */
  checks: CheckTime[];
  /** With --adoption (issue #5): hs verify beside the native gate at this revision. */
  adoption?: AdoptionObservation;
}

/** One revision's adoption evidence: both gates' dispositions, the provider's health, and what hs was. */
export interface AdoptionObservation {
  /** hs's version@revision. */
  tool: string;
  /** sha256 of .haystack. */
  config: string;
  hs: { fails: boolean; families: string[]; ms: number };
  oracle?: { fails: boolean; exit: number; ms: number };
  provider: { holds: boolean; failed: string[]; nondeterministic: boolean; timedOut: boolean };
  /** Whether hs accepted a snapshot (a failing verify accepts nothing; a provider fault rejects it). */
  accepted: boolean;
  /** The accepted identity sets: counts and digests. */
  ids?: { items: number; pins: number; capabilities: number; sets: string };
  /** NS-718: identities the provider gives that its census file does not hold: hs verify passes when one of them is lost. */
  unheld?: { items: number; pins: number; capabilities: number };
  /**
   * NS-582: the exact identities this observation was made under, as short digests ("none" when absent). The revision
   * is the observation's own; the hs version is also in `tool`, the whole .haystack digest in `config`. Absent on
   * observations written before NS-582: the window reports those as kept, identity not recorded.
   */
  identity?: { version: string; provider: string; oracle: string; census: string; config: string };
}

/** NS-582: how the window's observations stand against the latest one; every drop has its one-line why. */
export interface WindowCompat {
  rule: string;
  /** What the others were compared with: the latest observation. */
  against: string;
  kept: number;
  /** Of the kept: observations written before identities were recorded. */
  keptWithoutIdentity: number;
  dropped: number;
  reasons: { reason: string; count: number }[];
  droppedObservations: { at: string; revision: string; why: string[] }[];
}

export const WINDOW_RULE =
  "an observation stays in the window while it was made under the same provider, native oracle and .haystack as the latest, and an hs of the same major.minor; a new revision never drops one; the census is recorded, not compared (identities grow with revisions: identity changes are reported)";

const digest = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, 12);
const minor = (tool: string) => {
  const v = tool.split("@")[0]!;
  const m = /^(\d+)\.(\d+)/.exec(v);
  return m ? `${m[1]}.${m[2]}` : v;
};

/** The exact identities of an observation: recorded ones, with hs version and config read from the older fields. */
function identityOf(a: AdoptionObservation) {
  return { version: minor(a.tool), full: a.tool.split("@")[0]!, config: a.config, provider: a.identity?.provider, oracle: a.identity?.oracle, recorded: !!a.identity };
}

/** Splits adoption observations (oldest first) into those the latest one's identities keep and those it drops. */
export function windowCompat(obs: ShadowObservation[]): { kept: ShadowObservation[]; compat: WindowCompat } {
  const latest = obs.at(-1);
  const keptObs: ShadowObservation[] = [];
  const droppedObservations: WindowCompat["droppedObservations"] = [];
  let keptWithoutIdentity = 0;
  if (latest) {
    const cur = identityOf(latest.adoption!);
    for (const o of obs) {
      const id = identityOf(o.adoption!);
      const why: string[] = [];
      if (id.version !== cur.version) why.push(`hs ${id.full} → ${cur.full}: a different minor version may judge differently`);
      if (id.oracle && cur.oracle && id.oracle !== cur.oracle) why.push(`native oracle ${id.oracle} → ${cur.oracle}: the other side of the comparison changed`);
      if (id.provider && cur.provider && id.provider !== cur.provider) why.push(`provider ${id.provider} → ${cur.provider}: it may give other identities`);
      // The whole-file digest also moves with the provider and oracle; name it only when they do not explain it.
      if (id.config !== cur.config && !why.some((w) => /^(provider|native oracle)/.test(w))) why.push(`.haystack ${id.config} → ${cur.config}: its settings changed`);
      if (why.length) droppedObservations.push({ at: o.at, revision: o.revision, why });
      else (keptObs.push(o), id.recorded || keptWithoutIdentity++);
    }
  }
  const count = new Map<string, number>();
  for (const d of droppedObservations) for (const w of new Set(d.why.map((x) => (/^hs /.test(x) ? "hs version" : /^native/.test(x) ? "native oracle" : /^provider/.test(x) ? "provider" : "config")))) count.set(w, (count.get(w) ?? 0) + 1);
  const t = latest?.adoption?.tool;
  return {
    kept: keptObs,
    compat: { rule: WINDOW_RULE, against: latest ? `${latest.revision.slice(0, 7)} (hs ${t})` : "no observation", kept: keptObs.length, keptWithoutIdentity, dropped: droppedObservations.length, reasons: [...count].map(([reason, count]) => ({ reason, count })), droppedObservations },
  };
}

/** The window's compatibility as lines; empty when there is nothing to say. */
export function renderCompat(c: WindowCompat): string[] {
  if (!c.kept && !c.dropped) return [];
  const n = (k: number) => `${k} observation${k === 1 ? "" : "s"}`;
  const out = [`  window identity      ${n(c.kept)} kept, ${c.dropped} dropped, against ${c.against}`];
  if (c.keptWithoutIdentity) out.push(`                       ${n(c.keptWithoutIdentity)} kept, identity not recorded (written before NS-582: provider and oracle not compared)`);
  for (const r of c.reasons) out.push(`                       dropped for ${r.reason}: ${n(r.count)}`);
  for (const d of c.droppedObservations.slice(0, 8)) out.push(`                       - ${d.revision.slice(0, 7)} ${d.at.slice(0, 16)}: ${d.why.join("; ")}`);
  if (c.droppedObservations.length > 8) out.push(`                       - and ${c.droppedObservations.length - 8} more (--json lists all)`);
  return out;
}

export interface ShadowReport {
  days: number;
  observations: number;
  revisions: number;
  since?: string;
  configured: boolean;
  read?: ShadowObservation["read"];
  /** Findings in the latest observation that were also seen at another revision: they recur, so they are real. */
  recurring: (Finding & { seen: number })[];
  /** Findings seen once and gone since: noise, or fixed without help. */
  once: (Finding & { seen: number })[];
  /** Findings in the latest observation not yet seen at another revision: too new to call. */
  fresh: Finding[];
  /** Findings about claims (pins) that appeared during the window: the map moved away from the code. */
  drifted: Finding[];
  unread: string[];
  /** Each check's median time and how often it passed. */
  checks: { name: string; median: number; passed: number; runs: number }[];
  /** The smallest first gate, and why each piece is in or out. */
  gate: { requires: string[]; why: string[] };
  /** NS-582: for adoption observations in the window, which the latest identities keep and which they drop. */
  window?: WindowCompat;
}

export const shadowPath = (root: string) => localState(root, "shadow.ndjson");

export function recordShadow(root: string, o: ShadowObservation): void {
  const path = shadowPath(root);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(o)}\n`);
}

export function shadowObservations(root: string): ShadowObservation[] {
  const path = shadowPath(root);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as ShadowObservation];
      } catch {
        return [];
      }
    });
}

/** A check this slow is named as costly, and kept out of a first gate. */
export const COSTLY_SECONDS = 120;
const key = (f: Pick<Finding, "rule" | "where">) => `${f.rule}\u0000${f.where}`;
const CLAIM_RULE = /pin|claim|proof|atlas/i;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : 0;
};

/** The window's answer, from its observations: the same observations always give the same report. */
export function shadowReport(all: ShadowObservation[], now = new Date(), days = 7): ShadowReport {
  const from = now.getTime() - days * 86_400_000;
  const obs = all.filter((o) => Date.parse(o.at) >= from).sort((a, b) => a.at.localeCompare(b.at));
  const latest = obs.at(-1);
  const base: ShadowReport = { days, observations: obs.length, revisions: new Set(obs.map((o) => o.revision)).size, configured: !!latest?.configured, recurring: [], once: [], fresh: [], drifted: [], unread: [], checks: [], gate: { requires: [], why: [] } };
  if (!latest) return base;
  // A finding counts once per revision: observing the same commit twice is not recurrence.
  const revisionsOf = new Map<string, Set<string>>();
  const firstOf = new Map<string, Finding>();
  for (const o of obs)
    for (const f of o.findings) {
      (revisionsOf.get(key(f)) ?? revisionsOf.set(key(f), new Set()).get(key(f))!).add(o.revision);
      if (!firstOf.has(key(f))) firstOf.set(key(f), f);
    }
  const now_ = new Set(latest.findings.map(key));
  const recurring = latest.findings.filter((f) => (revisionsOf.get(key(f))?.size ?? 0) > 1).map((f) => ({ ...f, seen: revisionsOf.get(key(f))!.size }));
  const once = [...firstOf.entries()].filter(([k]) => !now_.has(k) && revisionsOf.get(k)!.size === 1).map(([k, f]) => ({ ...f, seen: revisionsOf.get(k)!.size }));
  const fresh = latest.findings.filter((f) => (revisionsOf.get(key(f))?.size ?? 0) <= 1);
  const first = new Set(obs[0]!.findings.map(key));
  const drifted = obs.length > 1 ? latest.findings.filter((f) => CLAIM_RULE.test(f.rule) && !first.has(key(f))) : [];
  const runs = new Map<string, CheckTime[]>();
  for (const o of obs) for (const c of o.checks) (runs.get(c.name) ?? runs.set(c.name, []).get(c.name)!).push(c);
  const checks = [...runs.entries()].map(([name, rs]) => ({ name, median: Math.round(median(rs.map((r) => r.seconds)) * 10) / 10, passed: rs.filter((r) => r.passed).length, runs: rs.length })).sort((a, b) => a.name.localeCompare(b.name));
  const adoptionObs = obs.filter((o) => o.adoption);
  const compat = adoptionObs.length ? windowCompat(adoptionObs).compat : undefined;
  return { ...base, since: obs[0]!.at, read: latest.read, recurring, once, fresh, drifted, unread: latest.unread, checks, gate: firstGate(latest, checks), ...(compat ? { window: compat } : {}) };
}

/** The repository's own checks, broadest first: a first gate takes one, since a check usually runs the others. */
const BROADEST = ["check", "verify", "ci", "test", "tests", "typecheck", "types", "lint"];
const rank = (name: string) => {
  const i = BROADEST.indexOf(name.split(/[:-]/)[0]!);
  return (i < 0 ? BROADEST.length : i) * 2 + (name.includes(":") || name.includes("-") ? 1 : 0);
};

/**
 * The smallest gate that starts green and still catches something: the register's lint when it has rows and is
 * clean now, and one of the repository's own checks, the broadest that passed every time it ran and is not costly.
 * Everything else waits, with the reason.
 */
export function firstGate(latest: ShadowObservation, checks: ShadowReport["checks"]): ShadowReport["gate"] {
  const requires: string[] = [];
  const why: string[] = [];
  const errors = latest.findings.filter((f) => f.level === "error").length;
  if (!latest.read.sources.length || !latest.read.rows) why.push("lint waits: no register rows were found to read");
  else if (errors) why.push(`lint waits: ${errors} error${errors === 1 ? "" : "s"} today; fix or set them aside, then add it`);
  else (requires.push("lint"), why.push(`lint: ${latest.read.rows} rows in ${latest.read.sources.join(", ")} read clean`));
  let chosen: string | undefined;
  for (const c of [...checks].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))) {
    if (c.passed < c.runs) why.push(`repo:${c.name} waits: it failed ${c.runs - c.passed} of ${c.runs} runs`);
    else if (c.median > COSTLY_SECONDS) why.push(`repo:${c.name} waits: ${c.median}s is costly for a first gate`);
    else if (chosen) why.push(`repo:${c.name} can follow: repo:${chosen} is the first gate's check (and may already run it)`);
    else ((chosen = c.name), requires.push(`repo:${c.name}`), why.push(`repo:${c.name}: passed ${c.runs} of ${c.runs}, ${c.median}s`));
  }
  if (!checks.length) why.push("no check was timed: observe with hs shadow --run to consider the repository's own checks");
  return { requires, why };
}

/** The proposed .haystack: what hs init would write, with the first gate in place of the default one. */
export function proposedConfig(initProposal: string, gate: ShadowReport["gate"]): string {
  const lines = [
    initProposal.trimEnd(),
    "",
    "# The first gate, from shadowing (hs shadow report): it starts green. Add pins, ratchets and boundaries later.",
    "[gate.verify]",
    `description = "The first gate: what was clean and cheap while hs watched"`,
    `requires = [${gate.requires.map((r) => JSON.stringify(r)).join(", ")}]`,
  ];
  return `${lines.join("\n")}\n`;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** The report for a person, in plain words. */
export function renderShadow(r: ShadowReport): string {
  if (!r.observations) return `hs has not watched this repository in the last ${r.days} days. Run hs shadow (it changes nothing) once a day or on each change, then hs shadow report.`;
  const out = [`Watched for ${r.days} days: ${plural(r.observations, "observation")} at ${plural(r.revisions, "revision")}, since ${r.since!.slice(0, 10)}.`];
  if (r.configured) out.push("This repository already has a .haystack: this is a read of it, not a shadow.");
  if (r.read) out.push(`${r.read.rows ? `Read ${r.read.rows} rows from ${r.read.sources.join(", ")}` : "Found no register rows"}${r.read.atlas ? `, and the map ${r.read.atlas}` : ""}.`);
  const list = (title: string, xs: string[], max = 10) => {
    if (!xs.length) return;
    out.push("", title, ...xs.slice(0, max).map((x) => `  ${x}`));
    if (xs.length > max) out.push(`  … and ${xs.length - max} more`);
  };
  list(`Found, and it recurs (${r.recurring.length})`, r.recurring.map((f) => `${f.level === "error" ? "✗" : "!"} ${f.where}: ${f.says} (at ${f.seen} revisions)`));
  list(`Found at one revision so far (${r.fresh.length}): too new to call`, r.fresh.map((f) => `${f.level === "error" ? "✗" : "!"} ${f.where}: ${f.says}`));
  list(`Seen once, gone since (${r.once.length}): noise, or fixed without help`, r.once.map((f) => `· ${f.where}: ${f.says}`));
  list(`Claims that drifted while watching (${r.drifted.length})`, r.drifted.map((f) => `~ ${f.where}: ${f.says}`));
  list(`Could not read (${r.unread.length})`, r.unread);
  list("Checks, timed", r.checks.map((c) => `${c.passed === c.runs ? "✓" : "✗"} ${c.name}: ${c.median}s median, passed ${c.passed} of ${c.runs}${c.median > COSTLY_SECONDS ? " (costly)" : ""}`));
  if (r.window) out.push("", "Adoption observations, by identity", ...renderCompat(r.window));
  out.push("", `Useful against noisy: ${r.recurring.length} recurring, ${r.once.length} once.`);
  out.push("", `The smallest first gate: ${r.gate.requires.length ? r.gate.requires.join(" + ") : "nothing yet"}`, ...r.gate.why.map((w) => `  - ${w}`));
  out.push("", "hs shadow report --apply writes it as .haystack; nothing else changes.");
  return out.join("\n");
}

/** Observes once: reads what hs init would, lints it, and with run times the repository's own checks, those whose name and text say they only read. */
export async function observe(ctx: import("./run-context.ts").RunContext, opts: { run?: boolean; configured: boolean } = { configured: false }): Promise<ShadowObservation> {
  const { lint } = await import("./lint.ts");
  const { discover } = await import("./init.ts");
  const { execute } = await import("./execute.ts");
  const d = await discover(ctx.root);
  const linted = await lint(ctx.root, ctx.config);
  const findings: Finding[] = [...linted.errors, ...linted.warnings].map((i) => ({ level: i.level, rule: i.rule, where: i.where, says: i.message }));
  const unread = [
    ...d.states.filter((s) => !s.state).map((s) => `state word "${s.word}" (${s.count} rows): which state does it mean?`),
    ...(d.candidates ?? []).filter((c) => !c.chosen).map((c) => `${c.file}: ${c.why}`),
  ];
  const checks: CheckTime[] = [];
  if (opts.run) {
    // Only the repository's own checks that say they only read, by name: never a command hs made up.
    const CHECK = /^(test|tests|check|lint|typecheck|types|verify|ci)([:-].*)?$/;
    for (const [name, s] of Object.entries(ctx.config.support ?? {})) {
      if (!CHECK.test(name) || !s.permissions || s.permissions.some((p) => p !== "repository:read")) continue;
      const t0 = performance.now();
      const r = await execute(ctx, { run: `shadow-${Date.now().toString(36)}-${name}`, capability: `repo:${name}` }, () => {});
      checks.push({ name, passed: r.status === "passed", seconds: Math.round((performance.now() - t0) / 100) / 10 });
    }
  }
  return { at: new Date().toISOString(), revision: ctx.revision, configured: opts.configured, read: linted.checked, findings, unread, checks };
}

/** NS-356: observe one revision for adoption: the provider check, hs verify (accepting on a pass) and the native gate. */
export async function observeAdoption(ctx: import("./run-context.ts").RunContext): Promise<AdoptionObservation> {
  const { checkProvider } = await import("./providercheck.ts");
  const { selfArgv } = await import("./self.ts");
  const { acceptedSnapshot } = await import("./facts.ts");
  const { toolVersion } = await import("./version.ts");
  const { factsOf } = await import("./run-facts.ts");
  const name = ctx.config.adopt?.provider ?? Object.keys(ctx.config.provider ?? {}).find((n) => ctx.config.provider![n]!.command);
  const command = name ? ctx.config.provider?.[name]?.command : undefined;
  if (!command) throw new Error("hs shadow --adoption needs a provider: hs adopt provider plans one");
  const check = await checkProvider(ctx.root, command, { worktree: false, name });
  const timed = (argv: string[]) => {
    const t = performance.now();
    const r = Bun.spawnSync(argv, { cwd: ctx.root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_TELEMETRY: "off" } });
    return { exit: r.exitCode ?? 1, out: r.stdout.toString(), ms: Math.round(performance.now() - t) };
  };
  const v = timed([...selfArgv(), "--root", ctx.root, "verify", "--json"]);
  let families: string[] = [];
  try {
    const last = v.out.trim().split("\n").reverse().find((l) => l.includes('"evidence"'));
    families = (JSON.parse(last ?? "").outputs?.evidence?.verdicts ?? []).filter((x: { outcome: string }) => x.outcome !== "holds").map((x: { rule: string }) => x.rule);
  } catch {}
  const oracle = ctx.config.adopt?.oracle ? timed(["sh", "-c", ctx.config.adopt.oracle]) : undefined;
  const snap = acceptedSnapshot(ctx.root);
  const accepted = v.exit === 0 && !!snap && ctx.revision.startsWith(snap.revision.replace(/\+dirty$/, ""));
  const p = snap?.providers.find((x) => x.name === name);
  const added = (await factsOf(ctx)).providers.find((x) => x.provider === name)?.added;
  const t = toolVersion();
  const censusFile = name ? ctx.config.provider?.[name]?.census : undefined;
  const censusText = censusFile && existsSync(`${ctx.root}/${censusFile}`) ? readFileSync(`${ctx.root}/${censusFile}`, "utf8") : undefined;
  const configText = await Bun.file(`${ctx.root}/.haystack`).text();
  return {
    tool: `${t.version}@${t.revision}`,
    config: digest(configText),
    identity: { version: t.version, provider: digest(JSON.stringify(ctx.config.provider?.[name!] ?? null)), oracle: ctx.config.adopt?.oracle ? digest(ctx.config.adopt.oracle) : "none", census: censusText === undefined ? "none" : digest(censusText), config: digest(configText) },
    hs: { fails: v.exit !== 0, families, ms: v.ms },
    ...(oracle ? { oracle: { fails: oracle.exit !== 0, exit: oracle.exit, ms: oracle.ms } } : {}),
    provider: {
      holds: check.outcome === "holds",
      failed: check.checks.filter((c) => c.verdict === "fails").map((c) => c.rule),
      nondeterministic: check.checks.some((c) => c.rule === "deterministic" && c.verdict === "fails"),
      timedOut: check.runs.some((r) => r.timedOut),
    },
    accepted,
    ...(p ? { ids: { items: p.items, pins: p.pins, capabilities: p.capabilities, sets: `${p.item_set}|${p.pin_set}|${p.capability_set}` } } : {}),
    ...(added ? { unheld: { items: added.items.length, pins: added.pins.length, capabilities: added.capabilities?.length ?? 0 } } : {}),
  };
}


export interface Readiness {
  /** NS-625: the declared stricter censuses that counted in the latest parity run. */
  stricter?: { case: string; why: string }[];
  days: number;
  need: number;
  observed: string[];
  /** Commits on the trunk's first-parent line in the window with no observation. */
  missing: string[];
  disagreements: { revision: string; hs: "fails" | "passes"; native: "fails" | "passes"; explained?: string }[];
  falseFailures: number;
  falsePasses: number;
  nondeterministic: string[];
  providerFailures: { revision: string; failed: string[] }[];
  rejected: string[];
  identityChanges: { revision: string; what: string }[];
  tools: string[];
  configs: number;
  cases: { case: string; agreed: boolean; seen: boolean; latest?: string }[];
  /** NS-582: which observations the window kept and which it dropped, and why. */
  window?: WindowCompat;
  /** NS-534: what the latest parity run in the window ran of the required cases; absent when there was no run. */
  completeness?: Completeness;
  /** NS-718: what the latest observation's census did not hold, in words; absent when it held everything or was not asked. */
  unheld?: string;
  blockers: string[];
  disposition: string;
}

/** "764 items and 128 pins", or nothing when the census holds every identity. */
function unheldWords(u: AdoptionObservation["unheld"]): string | undefined {
  const parts = (["items", "pins", "capabilities"] as const).filter((k) => u?.[k]).map((k) => `${u![k]} ${u![k] === 1 ? { items: "item", pins: "pin", capabilities: "capability" }[k] : k}`);
  return parts.length ? parts.join(", ").replace(/, ([^,]*)$/, " and $1") : undefined;
}

/**
 * NS-356: whether the evidence is enough to make hs verify the required gate. A factual disposition from the
 * observations and parity runs in the window; never a score. Promotion stays a person's decision.
 */
export function gateReadiness(all: ShadowObservation[], parity: import("./adopt.ts").ParityRun[], opts: { days?: number; need?: number; now?: Date; trunk?: string[]; explained?: Record<string, string> } = {}): Readiness {
  const days = opts.days ?? 14;
  const need = opts.need ?? 5;
  const from = (opts.now ?? new Date()).getTime() - days * 86_400_000;
  const inWindow = all.filter((o) => o.adoption && Date.parse(o.at) >= from).sort((a, b) => a.at.localeCompare(b.at));
  const { kept: obs, compat } = windowCompat(inWindow);
  const byRevision = new Map<string, ShadowObservation>();
  for (const o of obs) byRevision.set(o.revision, o); // the latest observation of each revision
  const observed = [...byRevision.keys()];
  const missing = (opts.trunk ?? []).filter((r) => !observed.some((o) => o.startsWith(r) || r.startsWith(o)));
  const disagreements: Readiness["disagreements"] = [];
  let falseFailures = 0;
  let falsePasses = 0;
  for (const [revision, o] of byRevision) {
    const a = o.adoption!;
    if (!a.oracle || a.oracle.fails === a.hs.fails) continue;
    const why = Object.entries(opts.explained ?? {}).find(([r]) => revision.startsWith(r))?.[1];
    disagreements.push({ revision, hs: a.hs.fails ? "fails" : "passes", native: a.oracle.fails ? "fails" : "passes", ...(why ? { explained: why } : {}) });
    if (why) continue;
    if (a.hs.fails) falseFailures++;
    else falsePasses++;
  }
  const nondeterministic = [...byRevision].filter(([, o]) => o.adoption!.provider.nondeterministic).map(([r]) => r);
  const providerFailures = [...byRevision].filter(([, o]) => !o.adoption!.provider.holds).map(([revision, o]) => ({ revision, failed: o.adoption!.provider.failed }));
  const rejected = [...byRevision].filter(([, o]) => !o.adoption!.hs.fails && !o.adoption!.accepted).map(([r]) => r);
  const identityChanges: Readiness["identityChanges"] = [];
  let prev: AdoptionObservation["ids"] | undefined;
  for (const [revision, o] of byRevision) {
    const ids = o.adoption!.ids;
    if (prev && ids && ids.sets !== prev.sets) {
      const d = (k: "items" | "pins" | "capabilities") => (ids[k] !== prev![k] ? `${k} ${prev![k]} → ${ids[k]}` : "");
      identityChanges.push({ revision, what: [d("items"), d("pins"), d("capabilities")].filter(Boolean).join(", ") || "the same counts, different identities" });
    }
    if (ids) prev = ids;
  }
  const tools = [...new Set(inWindow.map((o) => o.adoption!.tool))];
  const configs = new Set(inWindow.map((o) => o.adoption!.config)).size;
  const runs = parity.filter((r) => Date.parse(r.at) >= from);
  const cases = CASES.map((name) => {
    const seen = runs.flatMap((r) => r.cases.filter((c) => c.case === name));
    const latest = seen.at(-1);
    return { case: name, seen: seen.some((c) => c.verdict === "agree" || c.verdict === "stricter" || c.verdict === "disagree"), agreed: latest?.verdict === "agree" || latest?.verdict === "stricter", ...(latest ? { latest: `${latest.verdict}: ${latest.why}` } : {}) };
  });
  const latestRun = runs.at(-1);
  // NS-625: the cases that counted because the repository declared hs holds a stricter census than the native gate.
  const stricter = (latestRun?.cases ?? []).filter((c) => c.verdict === "stricter" && c.counted && c.stricter).map((c) => ({ case: c.case, why: c.stricter! }));
  const completeness = latestRun ? (latestRun.completeness ?? completenessOf(latestRun.cases)) : undefined;
  const blockers: string[] = [];
  if (observed.length < need) blockers.push(`${observed.length} of ${need} revisions observed${compat.dropped ? ` (${compat.dropped} earlier observation${compat.dropped === 1 ? "" : "s"} dropped: ${compat.reasons.map((r) => r.reason).join(", ")} changed)` : ""}`);
  const unexplained = disagreements.filter((d) => !d.explained).length;
  if (unexplained) blockers.push(`${unexplained} unexplained parity disagreement${unexplained === 1 ? "" : "s"} with the native gate (${falseFailures} false failure${falseFailures === 1 ? "" : "s"}, ${falsePasses} false pass${falsePasses === 1 ? "" : "es"}): explain each in [adopt] explained, or fix it`);
  if (nondeterministic.length) blockers.push(`the provider was nondeterministic at ${nondeterministic.length} revision${nondeterministic.length === 1 ? "" : "s"}`);
  if (providerFailures.length) blockers.push(`the provider failed its check at ${providerFailures.length} revision${providerFailures.length === 1 ? "" : "s"}`);
  if (rejected.length) blockers.push(`hs passed without accepting a snapshot at ${rejected.length} revision${rejected.length === 1 ? "" : "s"}`);
  const unseen = cases.filter((c) => !c.seen).map((c) => c.case);
  const disagreeing = cases.filter((c) => c.seen && !c.agreed).map((c) => c.case);
  if (!runs.length) blockers.push("no parity run in the window: hs adopt parity");
  else if (latestRun!.established === false && latestRun!.baseline) blockers.push("parity not established in the latest run: the unchanged case does not pass on both sides (hs adopt parity says why)");
  else {
    if (completeness?.not_run.length) blockers.push(`parity incomplete: ${completeness.not_run.join(", ")} not run`);
    if (unseen.length) blockers.push(`acceptance never observed: ${unseen.join(", ")}`);
    if (disagreeing.length) blockers.push(`acceptance not agreeing in the latest run: ${disagreeing.join(", ")}`);
  }
  const unheld = unheldWords(obs.at(-1)?.adoption!.unheld);
  const disposition = blockers.length ? `not ready: ${blockers[0]}${blockers.length > 1 ? ` (and ${blockers.length - 1} more)` : ""}` : `no known blocker: ${observed.length} revisions agree with the native gate and every acceptance case agreed; promotion is a person's decision (hs adopt promote)`;
  return { days, need, observed, missing, disagreements, falseFailures, falsePasses, nondeterministic, providerFailures, rejected, identityChanges, tools, configs, cases, ...(completeness ? { completeness } : {}), ...(compat.kept || compat.dropped ? { window: compat } : {}), blockers, disposition, ...(stricter.length ? { stricter } : {}), ...(unheld ? { unheld } : {}) };
}

/** NS-581: readiness is not one verdict: what hs is trusted with is several responsibilities, each at its own stage. */
export interface Responsibility {
  id: "read-side-queries" | "provider-integrity" | "quasi-static-gate" | "support-task-execution" | "landing-queue-observation" | "active-landing";
  name: string;
  status: "ready" | "trial-ready" | "blocked";
  reasons: string[];
}

/**
 * NS-581: the six responsibilities, in a fixed order, from the evidence readiness already holds and the repository's
 * configuration. Only the gate depends on parity and the window; its status is "ready" exactly when `blockers` is empty,
 * and nothing here changes `blockers`, the disposition or the exit code.
 */
export function responsibilitiesOf(r: Readiness, config: { support?: Record<string, unknown>; land?: { queue_support?: string }; landing?: { external?: { command?: unknown } } } = {}): Responsibility[] {
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  const window = r.observed.length >= r.need;
  const seen = window ? `${r.observed.length} revisions observed (${r.need} needed)` : `${r.observed.length} of ${r.need} revisions observed`;
  const integrity: string[] = [];
  if (r.providerFailures.length) integrity.push(`the provider failed its check at ${n(r.providerFailures.length, "revision")}`);
  if (r.nondeterministic.length) integrity.push(`the provider was nondeterministic at ${n(r.nondeterministic.length, "revision")}`);
  if (r.rejected.length) integrity.push(`hs passed without accepting a snapshot at ${n(r.rejected.length, "revision")}`);
  const windowNote = r.window?.dropped ? [`${r.window.dropped} earlier observation${r.window.dropped === 1 ? "" : "s"} left out of the window (${r.window.reasons.map((x) => `${x.reason}: ${x.count}`).join(", ")}): hs shadow report --gate-readiness lists each with its why`] : [];
  const trial = (reasons: string[], hold: string) => ({ status: (window ? "ready" : "trial-ready") as Responsibility["status"], reasons: [hold, ...reasons, ...(window ? [] : [`${seen}: usable now, trusted when the window is complete`])] });
  const read = r.observed.length
    ? r.providerFailures.length || r.nondeterministic.length
      ? { status: "blocked" as const, reasons: integrity }
      : trial([], "the provider held its check at every observed revision, so hs reads items, pins and the atlas from it")
    : { status: "blocked" as const, reasons: ["no revision observed yet: hs shadow --adoption observes one"] };
  const prov = r.observed.length
    ? integrity.length
      ? { status: "blocked" as const, reasons: integrity }
      : trial([...windowNote, ...(r.stricter ?? []).map((x) => `hs holds a stricter census than the native gate (declared, ${x.case}): ${x.why}`), r.identityChanges.length ? `identities changed at ${n(r.identityChanges.length, "revision")}: ${r.identityChanges.map((c) => c.what).join("; ")}` : "no identity changed between observed revisions"], "the provider is deterministic and its snapshots were accepted at every observed revision")
    : { status: "blocked" as const, reasons: ["no revision observed yet: hs shadow --adoption observes one"] };
  // NS-718: a census that is out of date protects only the identities it holds, so this is not yet to be relied on.
  if (r.unheld && prov.status !== "blocked") {
    prov.status = "trial-ready";
    prov.reasons.unshift(`the census does not hold ${r.unheld}: losing one of them passes hs verify; hs ratchets --update adds them`);
  }
  const gate = r.blockers.length
    ? r.blockers.map((b) => (b.startsWith("parity incomplete:") && r.completeness ? `parity incomplete: ${r.completeness.run}/${r.completeness.required} cases run; not run: ${r.completeness.not_run.join(", ")}` : b))
    : [`no known blocker: ${seen}, every acceptance case agreed with the native gate (promotion is a person's decision: hs adopt promote)`];
  const tasks = Object.keys(config.support ?? {});
  const external = !!config.landing?.external?.command;
  const queue = !!config.land?.queue_support;
  return [
    { id: "read-side-queries", name: "read-side queries", ...read },
    { id: "provider-integrity", name: "provider and census integrity", ...prov },
    { id: "quasi-static-gate", name: "required quasi-static gate", status: r.blockers.length ? "blocked" : "ready", reasons: gate },
    {
      id: "support-task-execution",
      name: "support-task execution",
      status: tasks.length ? "trial-ready" : "ready",
      reasons: tasks.length ? [`${n(tasks.length, "support task")} declared (${tasks.slice(0, 5).join(", ")}): hs runs them by name through the repository's own door, so trust builds by use`] : ["no support task is declared, so hs takes none over; the repository's own door stays"],
    },
    {
      id: "landing-queue-observation",
      name: "landing-queue observation",
      status: external ? "ready" : "trial-ready",
      reasons: external ? ["a queue kept elsewhere is declared ([landing.external]); hs landing shows it beside its own, read only"] : ["hs landing shows this repository's own queue, read only; no external queue is declared ([landing.external])"],
    },
    {
      id: "active-landing",
      name: "active landing orchestration",
      // An external queue is observed, never driven (issue #11): reading it gives hs no authority to land.
      status: queue ? "trial-ready" : "blocked",
      reasons: queue
        ? ["[land] queue_support lands entries: orchestration is a separate decision from the gate and is never ready from this evidence"]
        : external
          ? ["[landing.external] is observed only: the repository's own script lands; hs does not yet watch CI around a landing, require full CI per entry, guard reverts or merge JSON sources key by key"]
          : ["no [landing.external] and no [land] queue_support: no landing queue or task is declared for hs to orchestrate"],
    },
  ];
}

/** The responsibilities as lines: name, status word, first reason; the others indented beneath. */
export function renderResponsibilities(rs: Responsibility[]): string[] {
  const w = Math.max(...rs.map((x) => x.name.length));
  const out = ["RESPONSIBILITIES", ""];
  for (const x of rs) out.push(`  ${x.name.padEnd(w)}  ${x.status.padEnd(11)}  ${x.reasons[0]}`, ...x.reasons.slice(1).map((m) => `  ${" ".repeat(w)}  ${" ".repeat(11)}  ${m}`));
  return out;
}

export function renderReadiness(r: Readiness, rs?: Responsibility[]): string {
  const out = [`GATE READINESS  last ${r.days} days`, ""];
  if (rs) out.push(...renderResponsibilities(rs), "");
  out.push(`  revisions observed   ${r.observed.length} (need ${r.need})${r.missing.length ? ` · ${r.missing.length} trunk revision${r.missing.length === 1 ? "" : "s"} without evidence: ${r.missing.slice(0, 5).map((x) => x.slice(0, 7)).join(", ")}` : ""}`);
  out.push(`  disagreements        ${r.disagreements.length}${r.disagreements.length ? ` (${r.disagreements.slice(0, 5).map((d) => `${d.revision.slice(0, 7)}: hs ${d.hs}, native ${d.native}${d.explained ? `, explained: ${d.explained}` : ""}`).join("; ")})` : ""}`);
  out.push(`  provider             ${r.providerFailures.length} failed check${r.providerFailures.length === 1 ? "" : "s"}, ${r.nondeterministic.length} nondeterministic`);
  out.push(`  snapshots            ${r.rejected.length} passed without acceptance`);
  out.push(`  identities           ${r.identityChanges.length ? r.identityChanges.map((c) => `${c.revision.slice(0, 7)}: ${c.what}`).join("; ") : "no change"}`);
  out.push(`  hs and config        ${r.tools.length} hs version${r.tools.length === 1 ? "" : "s"} (${r.tools.join(", ")}), ${r.configs} .haystack version${r.configs === 1 ? "" : "s"}`);
  if (r.window) out.push(...renderCompat(r.window));
  out.push("", "  acceptance cases (latest parity run):");
  for (const c of r.cases) out.push(`    ${!c.seen ? "?" : c.agreed ? "✓" : "✗"} ${c.case.padEnd(20)} ${c.latest ?? "never observed"}`);
  out.push("", `${r.blockers.length ? "✗" : "✓"} ${r.disposition}`);
  for (const b of r.blockers.slice(1)) out.push(`  - ${b}`);
  return out.join("\n");
}
