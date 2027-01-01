// What every command shares (NS-295): options, the run context, receipts, dry-run patches, and the verbs on one
// check. Moved from cli.ts unchanged; the commands themselves are in ./registry.ts and its groups.

import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { withScripts } from "../support-scripts.ts";
import { commandText, commandWay, findRoot, normalizeHaystackConfig, readHaystackConfig, type Command, type HaystackConfig, type Ratchet, type Receipt, type RunEvent } from "../../../../packages/protocol/src/index.ts";
import { resolve } from "../capabilities.ts";
import { exitOfStatus, overWords, type FailedTest, type Over } from "../evidence.ts";
import { execute } from "../execute.ts";
import { terminalWords } from "../capability-run.ts";
import { pinNexts, pinReason, pinsOutcome, type PinResult } from "../pin-verdict.ts";
import { ratchetReason, type RatchetResult } from "../ratchet-verdict.ts";
import { revisionNow } from "../head.ts";
import type { RunContext } from "../run-context.ts";
import { censusGone, failureLines, failuresOf, pinsOfReceipt, proofWords, verdictWords } from "../anatomy.ts";
import type { Item } from "../register.ts";
import { isPure } from "../state.ts";
import type { Asked, Behind } from "../views/behind.ts";
import { gitText } from "../git.ts";
import { namesOf, plainName } from "../test-ends.ts";

export interface Options {
  values: Map<string, string[]>;
  flags: Set<string>;
  words: string[];
}

/** Flags every command takes without a value, and which cli.ts reads before it knows the command. A command's own go in its `booleans` (NS-407). */
export const GLOBAL_BOOLEAN = ["help", "version", "json", "compact", "ids", "apply", "pure", "fresh", "verbose"];

/** Parse argv. `booleans` are the flags known to take no value: the globals plus what commands declare (booleanFlags in registry.ts). */
export function options(args: string[], booleans: Iterable<string> = []): Options {
  const BOOLEAN = new Set([...GLOBAL_BOOLEAN, ...booleans]);
  const values = new Map<string, string[]>();
  const flags = new Set<string>();
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    // What follows a bare -- is words, though it begins with dashes, as elsewhere: hs bug -- "--new does nothing".
    if (a === "--") {
      words.push(...args.slice(i + 1));
      break;
    }
    if (!a.startsWith("--")) {
      words.push(a);
      continue;
    }
    const [key, inline] = a.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
    // Reject keys that are not a valid CLI option name. This catches cases
    // where the shell (e.g., zsh) has combined a flag and its value into one
    // word, such as "--needs X" becoming "--needs X".
    if (!/^[a-z][a-z0-9-]*$/.test(key)) {
      throw new Error(`mangled option "--${key}": write options as --name value (a shell may have joined them into one word), or put -- before words that begin with dashes`);
    }
    const push = (v: string) => values.set(key, [...(values.get(key) ?? []), v]);
    if (inline !== undefined) push(inline);
    // --version asks for hs's own, unless a version follows it: hs release --version 1.2.0 names one (NS-676).
    else if ((!BOOLEAN.has(key) || (key === "version" && /^v?\d+\.\d/.test(args[i + 1] ?? ""))) && args[i + 1] !== undefined && !args[i + 1]!.startsWith("--")) push(args[++i]!);
    else flags.add(key);
  }
  return { values, flags, words };
}

/** --key V, for a flag that says one thing. Two that differ are refused: the first was dropped without a word (NS-1059). */
export function one(o: Options, key: string): string | undefined {
  const said = [...new Set(o.values.get(key))];
  if (said.length > 1) throw new Error(`--${key} is given ${said.length} times (${said.join(", ")}) and takes one value`);
  return said[0];
}

/** --where S, and with several, what fits each of them (NS-1059). */
export function wheres(o: Options): string | undefined {
  const said = o.values.get("where") ?? [];
  return said.length > 1 ? said.map((s) => `(${s})`).join(" and ") : said[0];
}

/** --key N, a number above zero; undefined when it is not given. Anything else is refused: read as NaN it answered "Invalid Date", or passed for no limit. */
export function counted(o: Options, key: string): number | undefined {
  const said = one(o, key);
  if (said === undefined && !o.flags.has(key)) return undefined;
  const n = Number(said);
  if (!said?.trim() || !(n > 0 && Number.isFinite(n))) throw new Error(`--${key} wants a number above 0${said === undefined ? "" : `, not "${said}"`}`);
  return n;
}

/** --grep PATTERN (--match is its synonym, applied at dispatch): a case-insensitive regular expression over a row's id and words (NS-327). */
export function grepOf(o: Options): RegExp | undefined {
  const p = one(o, "grep");
  if (p === undefined) return undefined;
  try {
    return new RegExp(p, "i");
  } catch (e) {
    throw new Error(`--grep ${p}: not a regular expression (${(e as Error).message})`);
  }
}

/** Whether a row, given as its id and words, passes --grep (all rows pass without one). */
export const matches = (grep: RegExp | undefined, ...words: (string | undefined)[]) => !grep || grep.test(words.filter(Boolean).join(" "));

export const need = (o: Options, key: string) => {
  const v = one(o, key);
  if (!v) throw new Error(`--${key} is required`);
  return v;
};

export function inputs(o: Options): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of o.values.get("input") ?? []) {
    const [k, v = ""] = pair.split(/=(.*)/s, 2) as [string, string | undefined];
    out[k] = v;
  }
  return out;
}

/**
 * The repository's .haystack, or, before there is one, what `hs init` would propose: hs reads a repository the
 * day it arrives (its register in its own words, its own support wrapper), and says once where that came from.
 */
export async function configOf(root: string, quiet = false, text?: string): Promise<HaystackConfig> {
  if (text !== undefined || (await Bun.file(`${root}/.haystack`).exists())) return withScripts(root, await readHaystackConfig(root, text));
  // A folder that is no repository holds whatever lies beneath it, other repositories too: an answer over that is of nothing (NS-829).
  if (!existsSync(join(findRoot(root, ".git"), ".git"))) throw new Error(`${root} is not a repository: no .git and no .haystack, here or above\n  next: cd into one, or \`git init\` here; \`hs init --apply\` writes a .haystack for a folder without git`);
  const { phase } = await import("../phase.ts");
  const { discover, propose } = await import("../init.ts"); // 55 KB that only a repository without a .haystack needs
  const proposed = propose(await phase("no .haystack yet: finding this repository's register, tests and CI", () => discover(root)), true);
  if (!quiet) console.error(`hs: no .haystack yet; reading this repository as \`hs init\` would (hs init --apply keeps it)`);
  return withScripts(root, normalizeHaystackConfig(Bun.TOML.parse(proposed) as HaystackConfig));
}

export async function context(root: string, fresh = false, quiet = false): Promise<RunContext> {
  let revision: string | undefined;
  // Read once: an acceptance names the text this command was configured by (NS-696).
  const file = Bun.file(`${root}/.haystack`);
  const text = (await file.exists()) ? await file.text() : undefined;
  return {
    configText: text ?? "",
    fresh: fresh || process.env.HAYSTACK_FRESH === "1",
    root,
    config: await configOf(root, quiet, text),
    runner: process.env.HAYSTACK_RUNNER ?? `local:${userInfo().username}`,
    // Asked of git the first time something reads it: most reading commands never do (NS-331).
    get revision() {
      return (revision ??= revisionNow(root));
    },
  };
}

export function printEvent(e: RunEvent, print: (line: string) => void = console.log) {
  if (e.kind === "output") print(`  │ ${e.message}`);
  else print(`  ${e.kind === "finding" ? "•" : "›"} ${e.message ?? e.kind}`);
}

/** Words for a cause (NS-324): only "product" says the software is wrong, and the product being wrong is the default, so it is never said (NS-484). */
const CAUSE_WORDS: Record<string, string> = { broke: "a check broke", refused: "the environment refused", stale: "stale evidence", unauthorized: "no authority", cancelled: "cancelled", config: "misconfigured requirement" };

/** The checks that share one failure render (NS-484): their findings fold into the failures when they do not all hold. */
const CHECKS = new Set(["verify", "gate", "pins", "ratchets"]);

/** What judged what, from a receipt's own outputs: the evidence verdicts, or the pins and ratchets a lighter command keeps. */
export function verdictsOf(r: Receipt): { rule: string; outcome: string; explanation: string[]; failed?: FailedTest[]; causes?: string[]; next?: string[] }[] {
  const o = r.outputs as { evidence?: { verdicts?: { rule: string; outcome: string; explanation: string[] }[] }; pins?: PinResult[]; ratchets?: (RatchetResult & { verdict?: string })[] } | undefined;
  if (o?.evidence?.verdicts) return o.evidence.verdicts;
  if (r.capability.name === "pins" && o?.pins) {
    const bad = o.pins.filter((p) => !p.holds);
    return bad.length ? [{ rule: "pins", outcome: pinsOutcome(bad), explanation: bad.map(pinReason), next: [...new Set(bad.filter((p) => (p.detail ?? []).some(censusGone)).flatMap(pinNexts))] }] : [];
  }
  if (r.capability.name === "ratchets" && o?.ratchets) {
    const bad = o.ratchets.filter((x) => x.verdict && x.verdict !== "holds");
    return bad.length ? [{ rule: "ratchets", outcome: bad.every((x) => x.verdict === "unknown") ? "unknown" : "fails", explanation: bad.map((x) => ratchetReason(x)!).filter(Boolean) }] : [];
  }
  return [];
}

/** The one dim last line: where and when this was judged, by what, and how long it took (NS-484). The digest stays in --json and the receipt. */
export function trailerOf(r: Receipt): string {
  const secs = (Date.parse(r.finished_at) - Date.parse(r.started_at)) / 1000;
  // NS-694: a provider that took half a second or more is named beside the total: its time is the repository's to shorten.
  const slow = ((r.outputs as { providers?: { name: string; ms?: number }[] } | undefined)?.providers ?? []).filter((p) => (p.ms ?? 0) >= 500);
  const ofIt = Number.isFinite(secs) && slow.length ? ` (${slow.map((p) => `provider ${p.name} ${(p.ms! / 1000).toFixed(1)}s`).join(", ")})` : "";
  return `at ${r.revision} on ${r.runner}${r.tool ? ` · hs ${r.tool.version}@${r.tool.revision}` : ""}${Number.isFinite(secs) ? ` · ${secs.toFixed(1)}s` : ""}${ofIt}`;
}

/** What a check of nothing says: a tick would claim that something held (NS-818). */
const NONE: Record<string, string> = {
  ratchets: "no ratchet is declared, so none was measured: hs ratchets add NAME --command C --compare nonincreasing sets one",
  pins: "no pin is declared, so none was checked: a claim in the atlas names its proof (a test), or hs pins add NAME --command C declares one",
  measure: "no pin, ratchet or measure is declared, so nothing was read: [measure.NAME] in .haystack sets one",
};
const sawNothing = (r: Receipt) => {
  const o = r.outputs as Record<string, unknown[] | undefined> | undefined;
  const of = r.capability.name === "measure" ? ["pins", "ratchets", "measures"] : [r.capability.name];
  return r.status === "passed" && r.capability.name in NONE && of.every((k) => Array.isArray(o?.[k]) && !o[k].length);
};

/** None of ours is not none at all: an adopter's own checks may hold thousands of numbers (NS-1088). */
async function heldElsewhere(ctx: RunContext, name: string): Promise<string[]> {
  if (name !== "ratchets") return [];
  const files = (await (await import("../init.ts")).heldNumbers(ctx.root, ctx.config)).filter((f) => f.held.length);
  const n = files.reduce((sum, f) => sum + f.held.length, 0);
  return n ? [`This repository does hold ${n} number${n === 1 ? "" : "s"} in ${files.length} file${files.length === 1 ? "" : "s"} of its own, which hs reads and does not measure: hs ratchets --baselines lists them`] : [];
}

/** The tests that failed, as the verdicts that do not hold carry them (NS-942). */
export const failedIn = (verdicts: readonly { outcome: string; failed?: FailedTest[] }[]): FailedTest[] => verdicts.flatMap((v) => (v.outcome === "holds" ? [] : v.failed ?? []));

/**
 * Each failed test once: bun puts a space or " > " between a describe and its test, and the first name given stands (NS-998). A pin may name a test by the end
 * of its name, and the run by the whole: that is told by the pin's, which has the claim (NS-1115).
 */
export function eachOnce<T extends Asked>(failed: readonly T[]): T[] {
  const each = [...Map.groupBy(failed, (f) => `${f.spec}\0${plainName(f.test)}`).values()].map(([f]) => f!);
  return each.filter((f) => !each.some((g) => g !== f && g.spec === f.spec && namesOf({ [f.test]: 1 }, g.test).length));
}

/** What else hs knows of these failed tests: the same lines under hs verify, hs check and a landing. A history that cannot be read is said, and changes no verdict. */
export async function knownOf(ctx: RunContext, all: readonly Asked[], before: string, claimed = false): Promise<{ known: Behind[]; lines: string[] }> {
  const failed = eachOnce(all);
  if (!failed.length || isPure()) return { known: [], lines: [] };
  try {
    const [{ askPlan }, { behind, behindLines }, { sharedWork }, { trunkTip }, { askedAs, lastCommits }] = [await import("../asking.ts"), await import("../views/behind.ts"), await import("../shared-work.ts"), await import("../git-trunk.ts"), await import("../spec-commits.ts")];
    const touched = await lastCommits(ctx.root, failed);
    const branch = gitText(ctx.root, "symbolic-ref", "--short", "-q", "HEAD");
    const known = (await behind((plan, params) => askPlan(ctx, plan, params), failed.map((f) => ({ branch, ...f })), before, (f) => touched.get(askedAs(f))!, sharedWork(ctx.root, trunkTip(ctx.root, ctx.config.land?.trunk)))) ?? [];
    return { known, lines: behindLines(known, claimed) };
  } catch (e) {
    return { known: [], lines: [`what hs knows of it could not be read: ${(e as Error).message.split("\n")[0]}`] };
  }
}

/** The same as a block of a report, or nothing. */
export async function behindBlock(ctx: RunContext, failed: readonly Asked[], before: string): Promise<string[]> {
  const { lines } = await knownOf(ctx, failed, before);
  return lines.length ? ["  behind it", ...lines.map((l) => `    ${l}`)] : [];
}

/** A rule that holds, and over how many things: said where there is more than the one it names, and where there is none (NS-1144). */
const heldWords = ({ requirement: r, over }: { requirement: string; over?: Over }): string =>
  !over || over.n === 1 ? r : over.n === 0 ? `${r} (over no ${over.of})` : overWords(over).endsWith(` ${r}`) ? `${r} (${over.n.toLocaleString("en-US")})` : `${r} (${overWords(over)})`;

export function printReceipt(r: Receipt, held: RunEvent[] = [], verbose = false, behind: string[] = []) {
  if (sawNothing(r)) return console.log([NONE[r.capability.name]!, ...behind].join("\n"));
  const verdicts = verdictsOf(r);
  const bad = verdicts.filter((v) => v.outcome !== "holds");
  const failures = failuresOf(bad);
  // A run that failed only because checks could not run says "?": no verdict on the product.
  const mark = r.status === "passed" ? "✓" : r.status === "unknown" || (bad.length && bad.every((v) => v.outcome === "unknown")) ? "?" : "✗";
  const name = r.capability.name === "gate" && (r.outputs as { name?: string })?.name ? `gate ${(r.outputs as { name: string }).name}` : r.capability.name;
  // What held is listed only under --verbose (the caller passes it then) or when the run did not pass (NS-485).
  // A finding that only says something held folds into the count; one that says more (improved: tighten the baseline) still shows.
  const plainHold = (e: RunEvent) => e.kind === "finding" && /^(held\b|✓ )/.test(e.message ?? "");
  if (CHECKS.has(r.capability.name) && !failures.length) for (const e of held) if (r.status !== "passed" || verbose || !plainHold(e)) printEvent(e);
  if (failures.length && CHECKS.has(r.capability.name)) {
    console.log(`${verdictWords(name, failures).replace(/^[✗?]/, mark)}\n`);
    for (const l of [...failureLines(failures), ...(behind.length ? ["", ...behind, ""] : [])]) console.log(l);
    // A gate is a list of requirements: say which held, so a failure reads against the whole.
    const held = ((r.outputs as { requirements?: { requirement: string; passed: boolean; over?: Over }[] })?.requirements ?? []).filter((q) => q.passed).map(heldWords);
    if (r.capability.name === "gate" && held.length) console.log(`  ✓ held: ${held.join(" · ")}`);
  } else if (r.status === "passed" && !bad.length && (verbose || held.every(plainHold))) {
    // NS-485: quiet when all is well: one line, the verdict and where it was judged.
    // NS-300: and how the pins hold, so a static presence never reads like a passing run.
    const how = proofWords(pinsOfReceipt(r.outputs));
    const n = held.filter(plainHold).length;
    // A rule that passed and had nothing to look at is said, or it reads as one that found nothing wrong.
    const none = ((r.outputs as { requirements?: { requirement: string; over?: Over }[] })?.requirements ?? []).filter((q) => q.over?.n === 0).map(heldWords);
    const said = r.capability.name === "pins" && how ? `✓ pins hold: ${how}` : `${mark} ${name} passed${r.capability.name === "pins" ? (n ? ` · ${n} hold` : "") : how ? ` · pins: ${how}` : ""}${none.length ? ` · ${none.join(" · ")}` : ""}`;
    console.log(`${said}  ${trailerOf(r)}`);
    return;
  } else console.log(`${mark} ${name} ${r.status === "passed" ? "passed" : r.status}`);
  if (bad.length) {
    const causes = [...new Set(bad.flatMap((v) => v.causes ?? []))].filter((c) => c !== "product");
    const next = [...new Set(bad.flatMap((v) => v.next ?? []))].slice(0, 5);
    if ((causes.length || next.length) && failures.length && CHECKS.has(r.capability.name)) console.log("");
    if (causes.length) console.log(`  why: ${causes.map((c) => CAUSE_WORDS[c] ?? c).join(" · ")}`);
    if (next.length) console.log(`  next: ${next.join("  ·  ")}`);
  }
  // The local spool is needle's intake, written quietly; only a live endpoint's delivery is worth a line.
  console.log(trailerOf(r));
}

/** The schema number on the final (receipt) line of every capability run's --json stream (NS-335, docs/haystack/plumbing.md). */
export const RECEIPT_SCHEMA = 1;

export async function runCapability(ctx: RunContext, name: string, o: Options, args: string[] = [], mission?: { line: string } | null): Promise<number> {
  const json = o.flags.has("json");
  // The mission leads only under --verbose (NS-485): a check says its verdict, and hs stats says the mission.
  if (mission && !json && o.flags.has("verbose")) console.log(`${mission.line}\n`);
  const run = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  // Progress (`› verify (intrinsic)`) shows only when a run is slow (over a second) or under --verbose; a check's findings wait for the verdict (NS-484).
  const verbose = o.flags.has("verbose");
  const folds = CHECKS.has(name);
  let pending: RunEvent[] = [];
  const held: RunEvent[] = [];
  // What is only worth knowing stands under the answer (NS-944).
  const notices: RunEvent[] = [];
  const flush = () => {
    // What a check prints leads with its verdict, so that it is slow is said on stderr.
    for (const e of pending) printEvent(e, folds ? console.error : console.log);
    pending = [];
  };
  const timer = json || verbose ? undefined : setTimeout(flush, 1000);
  const receipt = await execute(ctx, terminalWords({ run, capability: name, inputs: inputs(o), args, origin: "direct" }), (e) =>
    json ? console.log(JSON.stringify(e)) : e.kind === "started" && !verbose ? pending.push(e) : folds && e.kind === "finding" ? held.push(e) : folds && e.kind === "notice" ? notices.push(e) : printEvent(e),
  ).finally(() => clearTimeout(timer));
  if (json) console.log(JSON.stringify({ schema: RECEIPT_SCHEMA, ...(mission ? { mission, ...receipt } : receipt) }));
  else printReceipt(receipt, held, verbose, sawNothing(receipt) ? await heldElsewhere(ctx, name) : await behindBlock(ctx, folds ? failedIn(verdictsOf(receipt)) : [], receipt.started_at));
  for (const e of notices) printEvent(e);
  return exitOfStatus(receipt.status);
}

/**
 * A task of the repository's own, by what was typed for it. Its words go to it; a flag that hs does not know is refused, since it reached nobody: `hs test --bail`
 * ran the whole suite without it (NS-1167). After -- a flag is a word, and the task gets it.
 */
export async function runTask(ctx: RunContext, typed: string, capability: string, o: Options): Promise<number> {
  const bad = [...o.flags, ...o.values.keys()].find((k) => !GLOBAL_BOOLEAN.includes(k) && k !== "root" && k !== "input");
  if (bad === undefined) return runCapability(ctx, capability, o, o.words.slice(1));
  console.error(`hs: hs ${typed} does not take --${bad}, and nothing was run; what comes after -- goes to the task: hs ${typed} -- --${bad}`);
  return 2;
}

export async function patchFile(root: string, path: string, next: string, description: string, apply: boolean) {
  if (!apply) {
    console.log(`dry run: ${description}\nre-run with --apply`);
    return 0;
  }
  await Bun.write(`${root}/${path}`, next);
  console.log(description);
  return 0;
}

/** One line a read-only view adds when a committed source cannot be read (NS-421). */
export const partialWords = (p: { source: string; why: string; restore: string }[]) => (p.length ? ` · PARTIAL: ${p.map((x) => `${x.source} is ${x.why} (${x.restore})`).join("; ")}` : "");

/** What `register`, `atlas` and `lint --json` carry first (NS-469): one number, and hsr's main.rs JSON_SCHEMA is the same. */
export const READS_SCHEMA = 1;

/** Near-duplicate warnings on stderr (NS-199): the writer merges or rewords; nothing is refused. */
export async function warnNearby(root: string, text: string, items: Item[]): Promise<void> {
  const { embedderOf, keptVectors, nearby, nearbyLines } = await import("../nearby.ts");
  const { shortlist } = await import("../tidy.ts");
  const embedder = embedderOf();
  const kept = embedder ? await keptVectors(root, embedder) : undefined;
  for (const line of nearbyLines(await nearby(text, shortlist(text, items), embedder, fetch, { kept }))) console.error(line);
}

/** One pin's proof strength and freshness, in words (NS-300). */
function proofLine(p: { proof?: string; stale?: string }, revision: string, last?: { holds?: boolean; revision: string }): string {
  if (p.proof === "provider") return "provider: vouched for by the repository's own runner (hs verify asks it; hs proofs run SPEC runs what proves it)";
  if (p.proof === "reference") return p.stale ? `reference: its test exists; its last passing run was on other files (${p.stale}), so that run is stale · hs pins --run runs it` : "reference: declared and present, no recorded run · hs pins --run runs it";
  if (!last) return p.proof === "runner" ? "runner: ran and passed at this revision" : "never run here";
  return `runner: ${last.holds ? "ran and passed" : "ran and failed"} at ${last.revision}${last.revision === revision ? " (this revision)" : " (stale: another revision)"}`;
}

type CheckVerb = "define" | "remove" | "show" | "run" | "tighten";

/** Per-name verbs on one pin, ratchet or measure. */
export async function check(ctx: RunContext, kind: "pin" | "ratchet" | "measure", name: string, o: Options, verb: CheckVerb): Promise<number> {
  const { checkPins } = await import("../pin-checks.ts");
  const { isExistence, ratchetMark, ratchetOutcome, withVerdict } = await import("../ratchet-verdict.ts");
  const { pinNext } = await import("../pin-verdict.ts");
  const { takeMeasures } = await import("../measures.ts");
  const { measureRatchets, readBaseline } = await import("../ratchets.ts");
  const json = o.flags.has("json");
  if (verb === "remove") {
    const { planCheckRemove } = await import("../checks.ts");
    const patch = await planCheckRemove(ctx.root, ctx.config, kind, name);
    return patchFile(ctx.root, patch.path, patch.next, patch.description, o.flags.has("apply"));
  }
  if (verb === "define") {
    const { planCheckAdd } = await import("../checks.ts");
    const patch = await planCheckAdd(ctx.root, ctx.config, kind, name, {
      command: one(o, "command") ?? "",
      description: one(o, "description"),
      inputs: (one(o, "inputs") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      compare: one(o, "compare"),
      baseline: one(o, "baseline"),
      unit: one(o, "unit"),
    });
    return patchFile(ctx.root, patch.path, patch.next, patch.description, o.flags.has("apply"));
  }
  const def = ctx.config[kind]?.[name];
  // An atlas or provided pin has no [pin] entry: show its claim and how it holds (NS-300).
  if (!def && kind === "pin" && (verb === "show" || verb === "run")) {
    const p = (await checkPins(ctx, name))[0];
    if (p && verb === "run") {
      const specs = p.proof === "provider" ? `\`hs verify\` asks its provider again${p.sources?.length ? `, \`hs proofs run ${p.sources.join(" ")}\` runs what proves it` : ""}` : `\`${pinNext({ name })}\` runs its proofs`;
      throw new Error(`pin ${name} has no command in .haystack to run: ${specs}`);
    }
    if (p) {
      if (json) console.log(JSON.stringify({ kind, ...p }, null, 2));
      else {
        console.log(`pin ${name}${p.description ? ` — ${p.description}` : ""}`);
        if (p.sources?.length) console.log(`  proved by ${p.sources.join(", ")}`);
        console.log(`  holds     ${p.holds ? "yes" : "no"}${p.detail.length ? ` · ${p.detail[0]}` : ""}`);
        console.log(`  proof     ${proofLine(p, ctx.revision)}`);
      }
      return 0;
    }
  }
  if (!def) throw new Error(`no ${kind} ${name} in .haystack; define it with \`hs ${kind === "measure" ? kind : `${kind}s`} add ${name} --command ...\``);
  if (verb === "tighten") {
    if (kind !== "ratchet") throw new Error("only a ratchet has a baseline to tighten");
    const { tightenRatchets } = await import("../ratchet-tighten.ts");
    const changed = await tightenRatchets(ctx, name, o.flags.has("adopt"));
    console.log(changed[0] ?? `${name}: baseline did not improve`);
    return changed[0]?.includes("lost, not new") ? 1 : 0;
  }
  if (verb === "run") {
    const result =
      kind === "pin" ? (await checkPins(ctx, name))[0]! : kind === "ratchet" ? (await measureRatchets(ctx, name))[0]! : (await takeMeasures(ctx, name))[0]!;
    if (json) console.log(JSON.stringify({ kind, ...("status" in result ? withVerdict(result) : result) }, null, 2));
    else if ("holds" in result) console.log(`${result.holds ? "✓" : "✗"} pin ${name} ${result.holds ? "holds" : "does not hold"}${result.detail.length ? `\n  │ ${result.detail.join("\n  │ ")}` : ""}`);
    else if ("status" in result) {
      console.log(`${ratchetMark(result)} ratchet ${name} ${result.reading ?? "?"} (baseline ${result.baseline ?? "—"}) ${result.status}${result.existence ? " · existence test" : ""}${ratchetOutcome(result) === "holds" ? "" : ` · ${ratchetOutcome(result)}`}${result.detail ? `\n  ${result.detail}` : ""}${result.note ? `\n  ${result.note}` : ""}`);
      if (result.failed) for (const l of result.failed.fails.slice(0, 5)) console.log(`  ${result.failed.task}: ${l.trim()}`);
    }
    else console.log(`· measure ${name} ${result.value ?? "?"}${result.unit ? ` ${result.unit}` : ""}${result.error ? ` — ${result.error}` : ""}`);
    const failed = "holds" in result ? !result.holds : "status" in result && ratchetOutcome(result) !== "holds";
    return failed ? 1 : 0;
  }
  const { readings, series, sparkline } = await import("../measure.ts");
  const history = readings(ctx.root, { kind, name });
  const last = history.at(-1);
  const baseline = kind === "ratchet" ? await readBaseline(ctx.root, def as Ratchet) : undefined;
  const existence = kind === "ratchet" && isExistence((def as Ratchet).compare ?? "nonincreasing", baseline);
  if (json) {
    console.log(JSON.stringify({ kind, name, ...def, baseline_value: baseline, existence: existence || undefined, last }, null, 2));
    return 0;
  }
  console.log(`${kind} ${name}${def.description ? ` — ${def.description}` : ""}`);
  console.log(`  command   ${def.command}`);
  if (kind === "ratchet") {
    const r = def as Ratchet;
    console.log(`  compare   ${r.compare ?? "nonincreasing"}`);
    console.log(`  baseline  ${baseline ?? "none"}${r.baseline ? ` (${r.baseline})` : ""}${existence ? " · existence test: any reading above zero fails" : ""}`);
  }
  if ("unit" in def && def.unit) console.log(`  unit      ${def.unit}`);
  if (def.inputs?.length) console.log(`  inputs    ${def.inputs.join(", ")}`);
  const s = series(history);
  const reading = !last ? "never measured — haystack measure " + name : last.value !== undefined ? String(last.value) : last.holds ? "holds" : "does not hold";
  if (kind === "pin") console.log(`  proof     ${proofLine({ proof: last ? "runner" : undefined }, ctx.revision, last)}`);
  console.log(`  last      ${reading}${last ? ` at ${last.revision} ${last.at.slice(0, 16).replace("T", " ")}` : ""}${s.length > 1 ? `  ${sparkline(s.map((x) => x.value))}` : ""}`);
  return 0;
}

export const EXPLAIN_SCHEMA = 1;

/** Whether hs explain has a definition by this name: a task, or a pin's, a measure's or a ratchet's command. */
export const runsAs = (ctx: RunContext, name: string): boolean => {
  const [, table, id] = /^(pin|measure|ratchet):(.+)$/.exec(name) ?? [];
  return !!resolve(ctx.config, name) || (table !== undefined && (ctx.config[table as "pin" | "measure" | "ratchet"] as Record<string, { command?: Command }> | undefined)?.[id!]?.command !== undefined);
};

export function explain(ctx: RunContext, name: string, json: boolean): number {
  const c = resolve(ctx.config, name);
  // NS-299: a pin, measure or ratchet is a check too; `pin:NAME`, `measure:NAME` or `ratchet:NAME` says how its command runs.
  const check = /^(pin|measure|ratchet):(.+)$/.exec(name);
  const def = check ? (ctx.config[check[1] as "pin" | "measure" | "ratchet"] as Record<string, { command?: Command; shell?: boolean; description?: string }> | undefined)?.[check[2]!] : undefined;
  if (!c && def?.command !== undefined) {
    const runs = commandWay(def.command, def.shell);
    if (json) console.log(JSON.stringify({ schema: EXPLAIN_SCHEMA, name, source: `.haystack [${check![1]}.${check![2]}]`, command: def.command, runs }, null, 2));
    else console.log([`${name}${def.description ? ` — ${def.description}` : ""}`, `  source:      .haystack [${check![1]}.${check![2]}]`, `  command:     ${commandText(def.command)}`, `  runs:        ${runs}`].join("\n"));
    return 0;
  }
  if (!c) {
    console.error(`no task by that name: ${name}`);
    return 1;
  }
  if (json) console.log(JSON.stringify({ schema: EXPLAIN_SCHEMA, ...c }, null, 2));
  else
    console.log(
      [
        `${c.name} — ${c.description}`,
        `  resolved:    ${c.resolution}`,
        `  source:      ${c.source}`,
        `  version:     ${c.version}`,
        `  permissions: ${c.permissions.join(", ") || "none"}`,
        ...(c.basis ? [`  basis:       ${c.basis.kind}: ${c.basis.why}`] : []),
        ...(c.effects_basis ? [`  effects:     ${c.effects ? c.effects.join(", ") : "undeclared"}`, `  effects from: ${c.effects_basis.kind}: ${c.effects_basis.why}`] : []),
        ...(c.command ? [`  command:     ${commandText(c.command)}`, "  enforced:    who may start it (the grant); what the command then does is declared, and hs does not confine it"] : []),
        ...(c.runs ? [`  runs:        ${c.runs}${c.provider ? `; built-in provider ${c.provider}` : ""}`] : []),
        ...Object.entries(c.inputs).map(([k, s]) => `  input ${k}: ${s.description}${s.values ? ` (${s.values.join(" | ")})` : ""}`),
      ].join("\n"),
    );
  return 0;
}
