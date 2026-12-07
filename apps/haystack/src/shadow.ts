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
  return { ...base, since: obs[0]!.at, read: latest.read, recurring, once, fresh, drifted, unread: latest.unread, checks, gate: firstGate(latest, checks) };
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
  out.push("", `Useful against noisy: ${r.recurring.length} recurring, ${r.once.length} once.`);
  out.push("", `The smallest first gate: ${r.gate.requires.length ? r.gate.requires.join(" + ") : "nothing yet"}`, ...r.gate.why.map((w) => `  - ${w}`));
  out.push("", "hs shadow report --apply writes it as .haystack; nothing else changes.");
  return out.join("\n");
}

/** Observes once: reads what hs init would, lints it, and with run times the repository's own read-only checks. */
export async function observe(ctx: import("./execute.ts").RunContext, opts: { run?: boolean; configured: boolean } = { configured: false }): Promise<ShadowObservation> {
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
    // Only the repository's own read-only checks, by name: never a command hs made up.
    const CHECK = /^(test|tests|check|lint|typecheck|types|verify|ci)([:-].*)?$/;
    for (const [name, s] of Object.entries(ctx.config.support ?? {})) {
      if (!CHECK.test(name) || (s.permissions ?? []).some((p) => p !== "repository:read")) continue;
      const t0 = performance.now();
      const r = await execute(ctx, { run: `shadow-${Date.now().toString(36)}-${name}`, capability: `repo:${name}` }, () => {});
      checks.push({ name, passed: r.status === "passed", seconds: Math.round((performance.now() - t0) / 100) / 10 });
    }
  }
  return { at: new Date().toISOString(), revision: ctx.revision, configured: opts.configured, read: linted.checked, findings, unread, checks };
}
