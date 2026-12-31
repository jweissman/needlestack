// What a landing leaves behind, and how it is told: the receipt, the ids its commits lead with, and its page. It reads a receipt and runs
// nothing, so that news, attention and the history need not load what lands (land.ts).

import { basename } from "node:path";
import { failureLines, failuresOf, verdictWords } from "./anatomy.ts";
import { failsWithWhy, type Flake } from "./flakes.ts";
import type { GateResult } from "./gate.ts";
import type { Item } from "./register.ts";

export type Strategy = "rebase-ff" | "squash" | "merge";
export const STRATEGIES: Strategy[] = ["rebase-ff", "squash", "merge"];

export interface Change {
  /** What was asked for: a lane id or a branch name. */
  name: string;
  branch: string;
  item?: string;
  /** The lane's id, when the change is a lane. */
  lane?: string;
}

export interface ChangeResult extends Change {
  status: "stacked" | "conflict" | "empty" | "deferred" | "culprit";
  commits: number;
  /** The change's branch tip when it was stacked. */
  tip?: string;
  detail?: string;
}

export interface Landing {
  id: string;
  at: string;
  trunk: string;
  strategy: Strategy;
  /** Trunk before, and the integration head that lands (or the failed batch's, if nothing does). */
  from: string;
  head: string;
  /** The gate over what lands, else over the failed batch. */
  gate?: GateResult;
  /** How many times the gate ran: 1, plus the bisect's trials. */
  gateRuns: number;
  /** NS-623: the gate failed with every test timing out (a stalled machine) and ran again; what the first run printed. */
  stalled?: string[];
  /** NS-656: tests that failed in the gate's suite and passed when their file ran alone. The landing did not fail for them. */
  flakes?: Flake[];
  /** NS-1106: of the tests that failed here, those that failed in an earlier landing too, and what is known of the last time. */
  before?: { test: string; words: string }[];
  /** NS-612: where the time went, in ms: waiting for the machine slot, stacking and preparing the candidate up to the first gate attempt, and each gate attempt (stall retries and bisect trials included). */
  timing?: { slotMs: number; candidateMs: number; gateMs: number[] };
  status: "landed" | "dry-run" | "ungated" | "gate-failed" | "setup-failed" | "config-refused" | "reverts-refused" | "refused" | "lease-refused" | "nothing-to-land" | "ff-failed";
  changes: ChangeResult[];
  /** Register items closed on trunk: set only after trunk actually moved (NS-422). Empty unless status is landed. */
  closed: string[];
  /** Register items the candidate closes: staged in the judged head, not yet on trunk unless status is landed (NS-397, NS-422). */
  proposed: string[];
  /**
   * NS-604: trunk moved while the batch was gated. `kept`: the moved commits touched nothing the gate reads, so the gated batch was rebased onto
   * the new trunk and landed without gating again (`gated` is the head the gate judged); `regated`: they might have, so the batch was stacked
   * and gated again on the new trunk (this landing's gate is that second one).
   */
  rebased?: { how: "kept" | "regated"; from: string; onto: string; gated?: string; moved: string[] };
  /** The revision the gate judged. It equals head: what is published is what was judged (NS-397). */
  judged?: string;
  /** Ids a stacked commit subject led with that the register does not have (NS-419): ignored, and said. Also "ID stays open: no commit leads with it" for a lane's --item no subject led with (NS-526). */
  warnings?: string[];
  /** Item ids a stacked change added to the register that sit inside another lane's live id lease (NS-438): status lease-refused. */
  leaseRefusals?: string[];
  /** Ids a lane added outside the lease it holds (NS-438): said, not refused. */
  leaseWarnings?: string[];
  /** NS-557: how the integration worktree was prepared before the gate ([land] link and setup, else [adopt]'s): the progress line, its time, and on failure the step and its output tail. */
  prepare?: { line: string; ms: number; ok: boolean; problem?: string[] };
  /** NS-601: the batch failed its gate and trunk alone fails it too: no bisect ran, no branch is blamed. */
  trunkGate?: GateResult;
  /** Set when status is ff-failed: why trunk did not move (NS-408). */
  failure?: string;
  /** Present when the batch changes .haystack (NS-388): what it did to the landing gate, and who accepted a loosening. */
  config?: ConfigChange;
  /** NS-459: the batch changes hs's own code and .haystack, and the gate ran with the trunk's hs, which may not understand the batch's config; the command that judges it with the batch's own hs. */
  selfJudged?: { files: string[]; command: string };
  /** A dry run only: lanes whose working copy has uncommitted changes. They do not land, so the prediction leaves them out (NS-451). */
  uncommitted?: { name: string; files: string[] }[];
  /** A dry run only: files of the checkout that has trunk with uncommitted changes. A landing refuses to move trunk under them. */
  inTheWay?: string[];
  /** Tasks declared that check or test the repository and that the landing gate does not ask for. */
  unasked?: string[];
  /** NS-400: lanes whose base is behind trunk changes to files the lane also changes; said, never a refusal. */
  behind?: { name: string; base: string; files: string[]; commits: string[] }[];
  /** NS-559: files the batch deletes that trunk touched within `days` days; refused unless `allowed` (a person named it, with why). */
  reverts?: { files: string[]; days: number; allowed?: { reason: string } };
  /** NS-762: bounds only the release gate holds that the batch crosses, among those cheap enough to look at. Warnings. */
  bounds?: string[];
  /** NS-564: the items that name a test file this landing changed, to be read again. */
  again?: Citing[];
  /** NS-639: a dry run that met refusals before the gate: every one, each with what clears it. The gate was not run, so it may find more. */
  refusals?: string[];
  /** Set on a dry run: a prediction, which leaves nothing behind. */
  dryRun?: boolean;
  /** Where the receipt was written; empty for a dry run, which leaves nothing behind (NS-451). */
  receipt: string;
}

/**
 * What a batch that changes .haystack does to the landing gate (NS-388). The gate that runs is the integration
 * head's; trunk's is the baseline a lane may not quietly loosen. Loosening is: a requirement trunk's gate has that
 * the batch's gate lacks (removed), or one both have whose definition the batch changed or deleted (changed).
 * New requirements, and new entries in a ratchet, boundary, measure or support table, tighten and need no flag.
 */
export interface ConfigChange {
  /** The .haystack diff, trunk to integration head. */
  diff: string;
  removed: string[];
  changed: string[];
  added: string[];
  /** Baseline files (ratchets, boundaries, the census) whose bar the batch lowered or whose entries it dropped (NS-403): each says which and by how much. */
  baselines?: string[];
  /** Removed and changed, and the baselines lowered: what makes this batch need --accept-config. */
  loosened: string[];
  /** Set when a person passed --accept-config. */
  accepted?: { by: string; at: string; reason?: string };
}

export interface Citing { spec: string; items: { id: string; state: string }[] }

/**
 * The rows whose words name a test file a landing changed, to be read again (NS-564, after Kyrie's land.sh): a spec rewritten under a later ruling can
 * leave the row it closed saying the opposite. By the file's name, or its stem where that is two words or more; a stem of one word is any word. Pure.
 */
export function citing(files: string[], items: Pick<Item, "id" | "state" | "what" | "said">[], own: string[] = []): Citing[] {
  return files.flatMap((spec) => {
    const file = basename(spec);
    const stem = /^(.+?)(?:\.pin|\.e2e|\.acceptance|\.accept)?(?:\.(?:test|spec)\.[cm]?[jt]sx?|_(?:test\.(?:go|py)|spec\.rb))$/.exec(file)?.[1] ?? /^(test_.+)\.py$/.exec(file)?.[1];
    if (!stem) return [];
    const words = [file, ...(/[-_]/.test(stem) ? [stem] : [])].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const names = new RegExp(`(?<![\\w-])(?:${words.join("|")})(?!\\w|-[a-z0-9])`);
    const rows = items.filter((i) => !own.includes(i.id) && names.test(`${i.what} ${i.said ?? ""}`));
    return rows.length ? [{ spec, items: rows.map(({ id, state }) => ({ id, state })) }] : [];
  });
}

export const idPrefix = (id: string) => /^([A-Za-z]+)[-_]?\d/.exec(id)?.[1] ?? id;

/**
 * The register ids a commit subject leads with (NS-419): a leading list ("NS-1, NS-2 and NS-3: ...") and the same
 * after each "; " ("NS-1: ...; NS-2: ..."). An id mentioned mid-sentence is not led with and is not returned, and
 * only ids in one of the register's own prefixes count.
 */
export function leadingIds(subject: string, prefixes: Set<string>): string[] {
  const ids: string[] = [];
  for (const clause of subject.split("; ")) {
    // NS-510: "A-1 A-2:" (spaces alone) is a list too, as "A-1, A-2 and A-3:" is.
    const m = /^\s*([A-Za-z]+-\d+(?:(?:\s*(?:,\s*and|,|and|&)\s*|\s+)[A-Za-z]+-\d+)*)\s*:/.exec(clause);
    if (m) ids.push(...m[1]!.match(/[A-Za-z]+-\d+/g)!.filter((id) => prefixes.has(idPrefix(id))));
  }
  return ids;
}

/** NS-493: the members a landing did not stack (a conflict, a culprit of the gate, past the batch limit), each with why. */
export function leftOut(l: Pick<Landing, "changes">): { name: string; status: ChangeResult["status"]; why: string }[] {
  return l.changes.filter((c) => c.status === "conflict" || c.status === "culprit" || c.status === "deferred").map((c) => ({ name: c.lane ?? c.name, status: c.status, why: c.detail ?? c.status }));
}

/** The closures a receipt proposed. Old receipts only have `closed`, which was never true unless the status is landed (NS-422). */
export function proposedOf(l: Pick<Landing, "status" | "closed" | "proposed">): string[] {
  return l.proposed ?? (l.status === "landed" ? [] : l.closed ?? []);
}

/** The closures actually applied to trunk. */
export function closedOf(l: Pick<Landing, "status" | "closed">): string[] {
  return l.status === "landed" ? l.closed ?? [] : [];
}

/**
 * A receipt as it is written (NS-1107). What a requirement saw is left to the gate's envelope, which holds the same observations (less the
 * revision, said once for them all) and whose verdicts cite them by id. A line for each thing down to the fourth level, and no indent.
 */
export function receiptText(l: Landing): string {
  const once = (g?: GateResult) => g && { ...g, requirements: g.requirements.map(({ observations: _, ...r }) => r) };
  const write = (v: unknown, depth: number): string => {
    if (depth > 3 || typeof v !== "object" || !v || !Object.keys(v).length) return JSON.stringify(v);
    const list = Array.isArray(v);
    const inner = Object.entries(v).map(([k, x]) => `${list ? "" : `${JSON.stringify(k)}:`}${write(x, depth + 1)}`).join(",\n");
    return list ? `[\n${inner}\n]` : `{\n${inner}\n}`;
  };
  // Through JSON first, which drops what is undefined.
  return `${write(JSON.parse(JSON.stringify({ ...l, gate: once(l.gate), trunkGate: once(l.trunkGate) })), 0)}\n`;
}

const FAIL_SHOWN = 8;
const TAIL_SHOWN = 3;
const isFail = (f: string) => /(^|: )\(fail\) /.test(f);
const isHeader = (f: string) => /\.(test|spec)\.[cm]?[jt]sx?:?\s*$/.test(f);
/** NS-1106: a runner's counts, group marks and empty lines say nothing of why. */
const isCount = (f: string) => /^(repo:[^:]+: )?(\s*\d+ (pass|fail|skip|todo|errors?|expect\(\) calls|filtered out)\s*$|Ran \d+ tests? across |::(end)?group::|killed \d+ dangling process|\s*$)/.test(f);

export interface FailedTest {
  /** Its (fail) line as the gate's failures have it, after the requirement. */
  line: string;
  spec?: string;
  test: string;
  why?: string;
}

/** The tests a gate says failed, each with what went wrong: as the run named them over its whole output, else as its kept lines show. Pure. */
export function failedIn(g: GateResult): FailedTest[] {
  return g.requirements.filter((r) => !r.passed && !r.notRun && r.requirement.startsWith("repo:")).flatMap((r) =>
    failsWithWhy(r.detail).map(({ line, why }) => {
      const test = line.trim().replace(/^\(fail\) /, "").replace(/ \[[\d.]+m?s\]$/, "");
      const named = r.failed?.find((f) => f.test === test);
      const said = named?.why ?? why;
      return { line: `${r.requirement}: ${line}`, test, ...(named?.spec ? { spec: named.spec } : {}), ...(said ? { why: said } : {}) };
    }),
  );
}

/**
 * NS-464: a failed gate's lines as a landing shows them: each "(fail) ..." line first (with the test file's header line before it, when there is one),
 * then at most a few lines of tail. The whole list stays in the receipt. `first` is the one line that names what failed, for the culprit line.
 * A requirement whose every (fail) line is `explained` needs no tail (NS-1106).
 */
export function failureDigest(failures: string[], explained: (fail: string) => boolean = () => false): { lines: string[]; first: string } {
  const fails = failures.map((f, i) => ({ f, i })).filter((x) => isFail(x.f));
  const blank = (f: string) => !f.replace(/^[^:]*:\s?/, "").trim();
  if (!fails.length) {
    const real = failures.filter((f) => !blank(f));
    return { lines: failures.length > FAIL_SHOWN + TAIL_SHOWN ? [...real.slice(0, FAIL_SHOWN), `... ${real.length - FAIL_SHOWN - TAIL_SHOWN} more in the receipt`, ...real.slice(-TAIL_SHOWN)] : real, first: real[0] ?? failures[0] ?? "" };
  }
  const lines: string[] = [];
  for (const x of fails.slice(0, FAIL_SHOWN)) {
    const header = failures.slice(0, x.i).reverse().find(isHeader);
    if (header && !lines.includes(header)) lines.push(header);
    lines.push(x.f);
  }
  if (fails.length > FAIL_SHOWN) lines.push(`... ${fails.length - FAIL_SHOWN} more (fail) lines in the receipt`);
  // An error outside every test is in no test's words, so then the tail stays.
  const of = (f: string) => f.split(": ")[0]!;
  const told = new Set(fails.map((x) => of(x.f)).filter((r) => fails.every((x) => of(x.f) !== r || explained(x.f)) && !failures.some((f) => of(f) === r && /: \s*\d+ errors?\s*$/.test(f))));
  const tail = failures.filter((f) => !isFail(f) && !blank(f) && !isCount(f) && !told.has(of(f))).slice(-TAIL_SHOWN);
  lines.push(...tail.filter((t) => !lines.includes(t)));
  return { lines, first: fails[0]!.f };
}

/** NS-601: the batch fails the gate because trunk does: what to say first, and what to do about it. Undefined when a branch is the cause. */
export function trunkFailure(l: Pick<Landing, "trunk" | "trunkGate">): { why: string; next: string } | undefined {
  const g = l.trunkGate;
  if (!g || g.passed) return undefined;
  const req = g.requirements.find((r) => !r.passed && !r.notRun) ?? g.requirements.find((r) => !r.passed);
  const lines = (req?.detail ?? []).map((d) => d.trim()).filter(Boolean).slice(-3).join(" · ").slice(0, 300);
  const name = req?.requirement.trim() ?? `gate ${g.name}`;
  const task = name.startsWith("repo:") ? name.slice(5) : undefined;
  return {
    why: `the gate fails on ${l.trunk} itself, before any branch: ${name}${lines ? `: ${lines}` : ""}`,
    next: `fix the gate on ${l.trunk}: run ${task ? `hs support ${task}` : `hs gate ${g.name}`} on ${l.trunk} (hs gate ${g.name} runs it all)`,
  };
}

/** The failed gate's verdicts as claims and reasons (anatomy.ts), the one render verify, gate, pins and ratchets share. */
const gateFailures = (l: Landing) => (l.gate && !l.gate.passed ? failuresOf(l.gate.evidence.verdicts.filter((v) => v.outcome !== "holds")) : []);

/** "✗ gate land failed: 2 things no longer hold" (the count comes first, the detail below). */
function gateVerdict(l: Landing): string {
  const fs = gateFailures(l);
  return fs.length ? verdictWords(`gate ${l.gate?.name}`, fs).replace(/^([✗?]) (.*?): /, "✗ $2 failed: ") : `✗ gate ${l.gate?.name} failed`;
}

/** NS-400: a lane behind trunk changes to files it also changes, in words (the dry run and a queue entry's failure say the same). */
function behindWords(l: Pick<Landing, "trunk">, b: NonNullable<Landing["behind"]>[number]): string {
  const more = (n: number, k: number) => (n > k ? `, +${n - k} more` : "");
  return `lane ${b.name} is based on ${b.base.slice(0, 8)}, behind ${l.trunk} changes to ${b.files.length} file${b.files.length === 1 ? "" : "s"} it also changes (${b.files.slice(0, 5).join(", ")}${more(b.files.length, 5)}); trunk commits: ${b.commits.slice(0, 5).join("; ")}${more(b.commits.length, 5)}; run git rebase ${l.trunk} in the lane to meet the conflicts now`;
}

/** NS-516: why a landing took nothing, as the dry run says it: each member that did not stack (a conflict names how it fails, an empty one is already on trunk), then the files trunk changed under it. */
export function whyNothing(l: Pick<Landing, "trunk" | "changes" | "behind">): string {
  const members = l.changes.filter((c) => c.status !== "stacked").map((c) => `${c.lane ?? c.name} ${c.status === "empty" ? "already on trunk" : c.status}${c.detail ? ` — ${c.detail}` : ""}`);
  return [...members, ...(l.behind ?? []).map((b) => behindWords(l, b))].join("; ");
}

/** Whether the gate ran anything of the repository's own: its lists, promises by name and imports are read, and say nothing of whether the code works (NS-1110). */
const ranNothing = (g: NonNullable<Landing["gate"]>): boolean =>
  g.requirements.every((r) => ["lint", "lint:strict", "boundaries", "pins", "ratchets"].includes(r.requirement)) && !g.evidence.observations.some((o) => o.proof === "runner" || o.id.startsWith("ratchet:"));

export function renderLanding(l: Landing): string {
  const verdict = {
    landed: `✓ landed on ${l.trunk}: ${l.from.slice(0, 8)} → ${l.head.slice(0, 8)} (${l.strategy})${leftOut(l).length ? `; LEFT OUT: ${leftOut(l).map((o) => o.name).join(", ")}` : ""}`,
    "dry-run": `✓ would land on ${l.trunk}: ${l.from.slice(0, 8)} → ${l.head.slice(0, 8)} (${l.strategy}, dry run)`,
    ungated: `· nothing refuses this before the gate, which was not run: hs land ${l.changes.map((c) => c.lane ?? c.name).join(" ")} --dry-run runs it`,
    "gate-failed": `${trunkFailure(l) ? `✗ ${trunkFailure(l)!.why}` : gateVerdict(l)}; ${l.trunk} stays at ${l.from.slice(0, 8)}${trunkFailure(l) ? `\nnext: ${trunkFailure(l)!.next}` : ""}`,
    "setup-failed": `✗ setup failed before the gate ran (${l.prepare?.line ?? "[land] setup"}); ${l.trunk} stays at ${l.from.slice(0, 8)}${l.prepare?.problem?.length ? `\n${l.prepare.problem.map((p) => `  ${p}`).join("\n")}` : ""}`,
    "config-refused": `✗ the batch loosens the landing gate; ${l.trunk} stays at ${l.from.slice(0, 8)} (a person approves it with --accept-config)`,
    "reverts-refused": `✗ the batch deletes ${l.reverts?.files.length ?? 0} file${l.reverts?.files.length === 1 ? "" : "s"} that ${l.trunk} touched in the last ${l.reverts?.days} days (${(l.reverts?.files ?? []).slice(0, 5).join(", ")}${(l.reverts?.files.length ?? 0) > 5 ? ", …" : ""}); ${l.trunk} stays at ${l.from.slice(0, 8)} (a person names it with --allow-reverts WHY; exit 5)`,
    refused: `✗ refused before the gate; ${l.trunk} stays at ${l.from.slice(0, 8)}`,
    "lease-refused": `✗ a change adds an item id that is inside another lane's id lease; ${l.trunk} stays at ${l.from.slice(0, 8)} (hs lane ids; renumber the item, or release that lease)`,
    "ff-failed": `✗ the batch passed the gate but ${l.trunk} was not moved (${l.failure ?? "fast-forward failed"}); batch head ${l.head} (kept as refs/haystack/${l.id}): commit or stash what is in the way, then hs land again. Without a new commit on ${l.trunk}, git merge --ff-only ${l.head} there finishes it`,
    "nothing-to-land": `✗ nothing to land; ${l.trunk} stays at ${l.from.slice(0, 8)}`,
  }[l.status];
  const lines = [verdict, ...l.changes.map((c) => `  ${c.status.padEnd(9)} ${c.name} (${c.branch}, ${c.commits} commit${c.commits === 1 ? "" : "s"})${c.detail ? ` — ${c.detail}` : ""}`)];
  if (l.inTheWay) lines.push(`  but not yet: ${l.trunk} has uncommitted changes (${l.inTheWay.slice(0, 5).join(", ")}${l.inTheWay.length > 5 ? `, +${l.inTheWay.length - 5} more` : ""}), and hs land refuses until they are committed or stashed`);
  const quiet = l.gate?.passed && ranNothing(l.gate);
  if (l.gate?.passed && (quiet || l.unasked)) {
    const [names, to] = [l.gate.requirements.map((r) => r.requirement).join(", "), `[gate.${l.gate.name}] requires`];
    lines.push(`  warning: ${quiet ? `no test ran: the gate asks for ${names}, which read and run nothing of yours` : "the gate runs none of the checks you declare"}. In .haystack, ${l.unasked
      ? `add ${l.unasked.map((t) => `"repo:${t}"`).join(", ")} to ${to}`
      : `say how your tests are run, [support.test] command = "…", and add "repo:test" to ${to}`}`);
  }
  if (l.rebased) {
    const r = l.rebased;
    const files = `${r.moved.slice(0, 5).join(", ")}${r.moved.length > 5 ? `, … ${r.moved.length - 5} more` : ""}`;
    lines.push(r.how === "kept"
      ? `  ${l.trunk} moved during the gate (${r.from.slice(0, 8)} → ${r.onto.slice(0, 8)}: ${files}); none of it is read by the gate, so the gated batch (${r.gated?.slice(0, 8)}) was rebased onto it and landed without gating again`
      : `  ${l.trunk} moved during the gate (${r.from.slice(0, 8)} → ${r.onto.slice(0, 8)}: ${files}); the batch was stacked on the new trunk and gated again`);
  }
  if (l.config) {
    const c = l.config;
    if (c.diff) lines.push(`  .haystack changed by this batch: the gate that ran is the integration head's`);
    for (const r of c.baselines ?? []) lines.push(`  loosened by this batch: ${r}`);
    for (const r of c.removed) lines.push(`  removed by this batch: ${r}`);
    for (const r of c.changed) lines.push(`  changed by this batch: ${r}`);
    for (const r of c.added) lines.push(`  added by this batch: ${r}`);
    if (c.accepted) lines.push(`  loosening accepted by ${c.accepted.by} at ${c.accepted.at} (--accept-config)${c.accepted.reason ? `: ${c.accepted.reason}` : ""}`);
    if (c.loosened.length && c.diff) lines.push(...c.diff.split("\n").slice(0, 80).map((d) => `    ${d}`));
  }
  if (l.reverts?.allowed) lines.push(`  deletes ${l.reverts.files.length} file${l.reverts.files.length === 1 ? "" : "s"} ${l.trunk} touched in the last ${l.reverts.days} days (${l.reverts.files.slice(0, 5).join(", ")}), named by a person: ${l.reverts.allowed.reason} (--allow-reverts)`);
  if (l.refusals?.length) lines.push(`  ${l.refusals.length} refusal${l.refusals.length === 1 ? "" : "s"} a landing would meet, each cleared separately:`, ...l.refusals.map((r, i) => `    ${i + 1}. ${r}`), "    the gate (pins, ratchets, boundaries, tests, types) was not run and may find more");
  if (l.selfJudged) lines.push(`  this batch changes hs itself (${l.selfJudged.files.join(", ")}) and .haystack, and the gate ran with the trunk's hs, which may not understand it: to judge it with the batch's hs, run ${l.selfJudged.command}`);
  const attempted = proposedOf(l);
  if (l.status === "landed") {
    if (l.closed.length) lines.push(`  closed: ${l.closed.join(" ")}`);
  } else if (attempted.length) lines.push(`  proposed (not closed; ${l.status}): ${attempted.join(" ")}`);
  for (const c of l.again ?? []) lines.push(`  read again: ${c.items.slice(0, 8).map((i) => `${i.id}${i.state === "closed" ? "" : ` (${i.state})`}`).join(" ")}${c.items.length > 8 ? ` and ${c.items.length - 8} more` : ""} name${c.items.length === 1 ? "s" : ""} ${c.spec}`);
  for (const w of l.warnings ?? []) lines.push(w.includes(" stays open: ") ? `  ${w}` : `  warning: a commit subject leads with ${w}, which is not in the register; not closed`);
  for (const r of l.leaseRefusals ?? []) lines.push(`  refused: ${r}`);
  for (const w of l.leaseWarnings ?? []) lines.push(`  warning: ${w}`);
  for (const b of l.behind ?? []) lines.push(`  warning: ${behindWords(l, b)}`);
  for (const b of l.bounds ?? []) lines.push(`  warning: ${b}`);
  for (const u of l.uncommitted ?? []) lines.push(`  warning: lane ${u.name} has uncommitted changes (${u.files.slice(0, 5).join(", ")}${u.files.length > 5 ? `, +${u.files.length - 5} more` : ""}) that a landing would not take: commit them, then predict again`);
  // NS-484: a pin, ratchet or boundary that broke says its claim and its reason; a failing task keeps its own (fail) lines (NS-464).
  lines.push(...failureLines(gateFailures(l).map(({ more: _, ...f }) => f)));
  // NS-1106: under each failed test its error, and whether it has failed here before.
  const failed = new Map((l.gate ? failedIn(l.gate) : []).map((t) => [t.line, t]));
  for (const f of failureDigest((l.gate?.failures ?? []).filter((x) => /^repo:/.test(x)), (x) => !!failed.get(x)?.why).lines) {
    const t = failed.get(f);
    const before = t && l.before?.find((b) => b.test === t.test);
    lines.push(`  gate: ${f}`, ...[t?.why, before?.words].flatMap((w) => (w ? [`  gate:     ${w}`] : [])));
  }
  if (l.prepare?.ok) lines.push(`  ${l.prepare.line}`);
  if (l.stalled?.length) lines.push(`  the machine stalled: every failing test timed out together (${l.stalled[0]}), so the gate ran again`);
  for (const f of l.flakes ?? []) lines.push(`  flake: ${f.file} › ${f.test} failed in repo:${f.task} at a load of ${f.load} per core and passed alone (hs facts report landing-flakes)`, ...(f.why ? [`    ${f.why}`] : []));
  if (l.gateRuns > 1) lines.push(`  bisected: the gate ran ${l.gateRuns} times`);
  if (l.receipt) lines.push(`  receipt → ${l.receipt}`);
  else if (l.dryRun) lines.push(`  dry run: nothing moved, closed or recorded`);
  return lines.join("\n");
}
