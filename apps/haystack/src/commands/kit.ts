// What every command shares (NS-295): options, the run context, receipts, dry-run patches, and the verbs on one
// register item or check. Moved from cli.ts unchanged; the commands themselves are in ./registry.ts and its groups.

import type { Change } from "../adapters.ts";
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { withScripts } from "../support-scripts.ts";
import { commandText, commandWay, findRoot, normalizeHaystackConfig, readHaystackConfig, type Command, type HaystackConfig, type Ratchet, type Receipt, type RunEvent } from "../../../../packages/protocol/src/index.ts";
import { resolve } from "../capabilities.ts";
import { exitOfStatus } from "../evidence.ts";
import { execute, terminalWords, pinNexts, pinReason, ratchetReason, revisionNow, tightenRatchets, type PinResult, type RatchetResult, type RunContext } from "../execute.ts";
import { censusGone, failureLines, failuresOf, pinsOfReceipt, proofWords, verdictWords } from "../anatomy.ts";
import { asReported } from "../effective.ts";
import { itemLine, readRegister, select, type Item } from "../register.ts";
import { discover, propose } from "../init.ts";

export interface Options {
  values: Map<string, string[]>;
  flags: Set<string>;
  words: string[];
}

/** Flags every command takes without a value, and which cli.ts reads before it knows the command. A command's own go in its `booleans` (NS-407). */
export const GLOBAL_BOOLEAN = ["help", "version", "json", "ids", "apply", "pure", "fresh", "verbose"];

/** Parse argv. `booleans` are the flags known to take no value: the globals plus what commands declare (booleanFlags in registry.ts). */
export function options(args: string[], booleans: Iterable<string> = []): Options {
  const BOOLEAN = new Set([...GLOBAL_BOOLEAN, ...booleans]);
  const values = new Map<string, string[]>();
  const flags = new Set<string>();
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("--")) {
      words.push(a);
      continue;
    }
    const [key, inline] = a.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
    // Reject keys that are not a valid CLI option name. This catches cases
    // where the shell (e.g., zsh) has combined a flag and its value into one
    // word, such as "--needs X" becoming "--needs X".
    if (!/^[a-z][a-z0-9-]*$/.test(key)) {
      throw new Error(`mangled option "--${key}": write options as --name value (a shell may have joined them into one word)`);
    }
    const push = (v: string) => values.set(key, [...(values.get(key) ?? []), v]);
    if (inline !== undefined) push(inline);
    // --version asks for hs's own, unless a version follows it: hs release --version 1.2.0 names one (NS-676).
    else if ((!BOOLEAN.has(key) || (key === "version" && /^v?\d+\.\d/.test(args[i + 1] ?? ""))) && args[i + 1] !== undefined && !args[i + 1]!.startsWith("--")) push(args[++i]!);
    else flags.add(key);
  }
  return { values, flags, words };
}

export const one = (o: Options, key: string) => o.values.get(key)?.at(-1);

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

/** On the register, --grep is shorthand for a selector over id and what, joined to any --where: one filter, not two. */
export function whereWithGrep(o: Options): string | undefined {
  const where = one(o, "where");
  const p = one(o, "grep");
  if (p === undefined) return where;
  if (p.includes('"')) throw new Error('--grep on the register is a selector (what ~ "TEXT"): TEXT cannot hold a double quote');
  const g = `(id ~ "${p}" or what ~ "${p}")`;
  return where ? `(${where}) and ${g}` : g;
}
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

export function printEvent(e: RunEvent) {
  if (e.kind === "output") console.log(`  │ ${e.message}`);
  else console.log(`  ${e.kind === "finding" ? "•" : "›"} ${e.message ?? e.kind}`);
}

/** Words for a cause (NS-324): only "product" says the software is wrong, and the product being wrong is the default, so it is never said (NS-484). */
const CAUSE_WORDS: Record<string, string> = { broke: "a check broke", refused: "the environment refused", stale: "stale evidence", unauthorized: "no authority", cancelled: "cancelled", config: "misconfigured requirement" };

/** The checks that share one failure render (NS-484): their findings fold into the failures when they do not all hold. */
const CHECKS = new Set(["verify", "gate", "pins", "ratchets"]);

/** What judged what, from a receipt's own outputs: the evidence verdicts, or the pins and ratchets a lighter command keeps. */
export function verdictsOf(r: Receipt): { rule: string; outcome: string; explanation: string[]; causes?: string[]; next?: string[] }[] {
  const o = r.outputs as { evidence?: { verdicts?: { rule: string; outcome: string; explanation: string[] }[] }; pins?: PinResult[]; ratchets?: (RatchetResult & { verdict?: string })[] } | undefined;
  if (o?.evidence?.verdicts) return o.evidence.verdicts;
  if (r.capability.name === "pins" && o?.pins) {
    const bad = o.pins.filter((p) => !p.holds);
    return bad.length ? [{ rule: "pins", outcome: bad.every((p) => p.error) ? "unknown" : "fails", explanation: bad.map(pinReason), next: [...new Set(bad.filter((p) => (p.detail ?? []).some(censusGone)).flatMap(pinNexts))] }] : [];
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
  ratchets: "no ratchet is declared, so none was measured: hs ratchet add NAME --command C --compare nonincreasing sets one",
  pins: "no pin is declared, so none was checked: a claim in the atlas names its proof (a test), or hs pin add NAME --command C declares one",
  measure: "no pin, ratchet or measure is declared, so nothing was read: [measure.NAME] in .haystack sets one",
};
const sawNothing = (r: Receipt) => {
  const o = r.outputs as Record<string, unknown[] | undefined> | undefined;
  const of = r.capability.name === "measure" ? ["pins", "ratchets", "measures"] : [r.capability.name];
  return r.status === "passed" && r.capability.name in NONE && of.every((k) => Array.isArray(o?.[k]) && !o[k].length);
};

export function printReceipt(r: Receipt, held: RunEvent[] = [], verbose = false) {
  if (sawNothing(r)) return console.log(NONE[r.capability.name]!);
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
    for (const l of failureLines(failures)) console.log(l);
    // A gate is a list of requirements: say which held, so a failure reads against the whole.
    const held = ((r.outputs as { requirements?: { requirement: string; passed: boolean }[] })?.requirements ?? []).filter((q) => q.passed).map((q) => q.requirement);
    if (r.capability.name === "gate" && held.length) console.log(`  ✓ held: ${held.join(" · ")}`);
  } else if (r.status === "passed" && !bad.length && (verbose || held.every(plainHold))) {
    // NS-485: quiet when all is well: one line, the verdict and where it was judged.
    // NS-300: and how the pins hold, so a static presence never reads like a passing run.
    const how = proofWords(pinsOfReceipt(r.outputs));
    const n = held.filter(plainHold).length;
    const said = r.capability.name === "pins" && how ? `✓ pins hold: ${how}` : `${mark} ${name} passed${r.capability.name === "pins" ? (n ? ` · ${n} hold` : "") : how ? ` · pins: ${how}` : ""}`;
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
  const flush = () => {
    for (const e of pending) printEvent(e);
    pending = [];
  };
  const timer = json || verbose ? undefined : setTimeout(flush, 1000);
  const receipt = await execute(ctx, terminalWords({ run, capability: name, inputs: inputs(o), args, origin: "direct" }), (e) =>
    json ? console.log(JSON.stringify(e)) : e.kind === "started" && !verbose ? pending.push(e) : folds && e.kind === "finding" ? held.push(e) : printEvent(e),
  ).finally(() => clearTimeout(timer));
  if (json) console.log(JSON.stringify({ schema: RECEIPT_SCHEMA, ...(mission ? { mission, ...receipt } : receipt) }));
  else printReceipt(receipt, held, verbose);
  return exitOfStatus(receipt.status);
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

/** The ways a defect is found (NS-650), from our own checks to the people who use what we ship; `hs facts report found-by` counts them. */
export const FOUND = ["gate", "ci", "agent", "review", "cold-trial", "owner", "issue", "adopter"] as const;

/** One line a read-only view adds when a committed source cannot be read (NS-421). */
export const partialWords = (p: { source: string; why: string; restore: string }[]) => (p.length ? ` · PARTIAL: ${p.map((x) => `${x.source} is ${x.why} (${x.restore})`).join("; ")}` : "");

/** What `register`, `atlas` and `lint --json` carry first (NS-469): one number, and hsr's main.rs JSON_SCHEMA is the same. */
export const READS_SCHEMA = 1;

export async function register(ctx: RunContext, o: Options): Promise<number> {
  const [, action, id] = o.words;
  const facts = await readRegister(ctx.root, ctx.config.register);
  const json = o.flags.has("json");
  if (!action) {
    const { tally, valuesOf, whereOf, checkFields, viewOf } = await import("../sprint.ts");
    const view = viewOf(ctx.config);
    const by = (one(o, "by") ?? "").split(",").map((f) => f.trim()).filter(Boolean);
    const fields = (one(o, "fields") ?? "").split(",").map((f) => f.trim()).filter(Boolean);
    if ((o.flags.has("by") || o.values.has("by")) && !by.length) throw new Error("--by needs a field, or fields separated by commas");
    if ((o.flags.has("fields") || o.values.has("fields")) && !fields.length) throw new Error("--fields needs a field, or fields separated by commas");
    checkFields(fields);
    // Checked before anything is read: an unknown --by is the same error.
    checkFields(by);
    // --where takes a selector (packages/lang): hs register --where "facet = defects and pri <= P1".
    const pick = whereOf(whereWithGrep(o), view);
    const items = select(asReported(facts.items), {
      state: one(o, "state"),
      kind: one(o, "kind"),
      pri: one(o, "pri"),
      capability: one(o, "capability"),
    }).filter(pick);
    const faults = (facts.faults.length ? ` · ${facts.faults.length} faults (hs verify)` : "") + partialWords(facts.partial);
    if (by.length) {
      const t = tally(items, by, view);
      if (json) console.log(JSON.stringify(facts.partial.length ? { ...t, partial: facts.partial } : t, null, 2));
      else {
        const rows = t.counts.map((c) => [...by.map((f) => c.key[f]!), String(c.n)]);
        const wide = [...by, "n"].map((h, k) => Math.max(h.length, ...rows.map((r) => r[k]!.length)));
        const line = (r: string[]) => r.map((c, k) => (k === r.length - 1 ? c.padStart(wide[k]!) : c.padEnd(wide[k]!))).join("  ");
        for (const l of [line([...by, "n"]), ...rows.map(line)]) console.log(l);
        console.log(`${items.length} items${faults}`);
      }
      return 0;
    }
    if (json) {
      const stale = (await import("../staleness.ts")).staleNotes();
      console.log(JSON.stringify({ schema: READS_SCHEMA, items, faults: facts.faults, ...(facts.partial.length ? { partial: facts.partial } : {}), ...(stale.length ? { stale: stale[0], providers: stale } : {}) }, null, 2));
    } else {
      // A terminal cuts a line at its width; a pipe and --json never do.
      const cols = process.stdout.isTTY ? process.stdout.columns : undefined;
      const cut = (l: string) => (cols && l.length > cols ? `${l.slice(0, Math.max(0, cols - 1))}…` : l);
      let lines: string[];
      if (fields.length) {
        const cells = items.map((i) => fields.map((f) => valuesOf(i, f, view).join(",")));
        const wide = fields.map((_, k) => Math.max(...cells.map((r) => r[k]!.length)));
        lines = cells.map((r) => r.map((c, k) => (k === r.length - 1 ? c : c.padEnd(wide[k]!))).join(" ").trimEnd());
      } else lines = items.map(itemLine);
      for (const l of lines) console.log(cut(l));
      console.log(`${items.length} items${faults}`);
    }
    return 0;
  }
  if (action === "show") {
    const ids = o.words.slice(2);
    if (!ids.length) throw new Error("hs register show ID [ID ...]");
    const found = ids.map((want) => ({ want, item: facts.items.find((i) => i.id === want) }));
    const items = found.flatMap((f) => (f.item ? [f.item] : []));
    // One id prints the item as before; several print each, or a list in --json. The explanation (NS-214) is a new key
    // in --json, the short form by default, and the whole of it under --why or --verbose.
    const { explain, renderExplain, proofOf } = await import("../explain.ts");
    const { readAtlas } = await import("../facts.ts");
    const atlas = items.length ? (await readAtlas(ctx.root, ctx.config, facts.items)).atlas : undefined;
    const why = items.length ? await Promise.all(items.map((item) => explain({ root: ctx.root, config: ctx.config, item, items: facts.items, atlas }))) : [];
    const every = new Set(facts.items.map((i) => i.id));
    // NS-377: what would permit closing it. Read from the last recorded runs; nothing is run.
    await Promise.all(items.map(async (item, k) => (why[k]!.proof = await proofOf({ root: ctx.root, item, atlas, ids: every }))));
    if (json) {
      const withWhy = items.map((item, k) => ({ ...item, explain: why[k] }));
      console.log(JSON.stringify(ids.length === 1 ? withWhy[0] : withWhy, null, 2));
    } else
      items.forEach((item, k) => console.log(`${k ? "\n" : ""}${itemLine(item)}\nsource: ${why[k]!.row.at}${item.section ? ` (${item.section})` : ""}\n${renderExplain(why[k]!, o.flags.has("why") || o.flags.has("verbose"))}`));
    const missing = found.filter((f) => !f.item).map((f) => f.want);
    for (const m of missing) console.error(`hs: no item ${m}`);
    return missing.length ? 1 : 0;
  }
  if (action === "history") {
    if (!id) throw new Error("hs register history ID [--json]");
    const { registerHistory, renderRegisterHistory } = await import("../register-history.ts");
    const h = await registerHistory(ctx.root, ctx.config.register ?? {}, id);
    if (!h) {
      console.error(`hs: no item ${id}, and nothing in git, landings, lanes or files mentions it`);
      return 1;
    }
    console.log(json ? JSON.stringify(h, null, 2) : renderRegisterHistory(h));
    return 0;
  }
  if (action === "similar") {
    const text = o.words.slice(2).join(" ").trim();
    if (!text) throw new Error("hs register similar TEXT [--json]");
    const { similar } = await import("../tidy.ts");
    const found = similar(text, facts.items);
    if (json) console.log(JSON.stringify(found, null, 2));
    else if (!found.length) console.log("no item shares enough words with that text (three or more meaningful words are compared)");
    else for (const f of found) console.log(`${f.score.toFixed(2)}  ${f.id.padEnd(8)} ${f.state.padEnd(6)}  ${f.what.length > 80 ? `${f.what.slice(0, 79)}…` : f.what}`);
    return 0;
  }
  if (action === "issues") {
    const { issueRows, issuesSeen, lookAtIssues, renderIssues, unanswered, withState } = await import("../issues.ts");
    const seen = o.flags.has("refresh") ? await lookAtIssues(ctx.root) : issuesSeen(ctx.root);
    const rows = withState(issueRows(facts.items), seen);
    const waits = unanswered(seen, facts.items);
    const { since } = await import("../execute.ts");
    console.log(json ? JSON.stringify({ schema: READS_SCHEMA, issues: rows, unanswered: waits, observed_at: seen?.observed_at ?? null }, null, 2) : renderIssues(rows, seen, waits, seen && since(seen.observed_at)));
    return 0;
  }
  if (action === "add" || action === "set") {
    // One way to change the register: in place, or through the repository's adapter (NS-274).
    const { planChange } = await import("../adapters.ts");
    const { shell } = await import("../execute.ts");
    // NS-456: set takes several ids, or --where SELECTOR, as one dry-run patch (each item is one change, planned and written in turn).
    let setIds: string[] = [];
    if (action === "set") {
      const { whereOf, viewOf } = await import("../sprint.ts");
      const sel = one(o, "where");
      // Writes pick by the row's own state: the effective one would skip rows an initiative holds.
      const picked = sel ? facts.items.filter(whereOf(sel, viewOf(ctx.config))).map((i) => i.id) : [];
      if (sel && !picked.length) throw new Error(`--where ${sel}: no item matches`);
      setIds = [...new Set([...o.words.slice(2), ...picked])];
      if (!setIds.length) throw new Error("hs register set ID [ID ...] [--where SELECTOR] [--state S ...]");
    }
    const from = action === "add" ? one(o, "from-issue") : undefined;
    if (from !== undefined && !/^#?[1-9]\d*$/.test(from)) throw new Error(`--from-issue ${from}: expected an issue's number`);
    const { readIssue, itemFrom } = await import("../issues.ts");
    const issue = from ? itemFrom(await readIssue(ctx.root, Number(from.replace("#", ""))), { what: one(o, "what"), kind: one(o, "kind") }) : undefined;
    // NS-650: how a defect was found is a tag on the row, so any register can hold it and any reader select it (tag = found-ci).
    const found = action === "add" ? one(o, "found") : undefined;
    if (found !== undefined && !(FOUND as readonly string[]).includes(found)) throw new Error(`--found ${found}: expected one of ${FOUND.join(", ")}`);
    const told = found ? ` #found-${found}` : "";
    const changes: Change[] =
      action === "add"
        ? [{
            op: "add" as const,
            item: {
              // No --id: the next free one (NS-177); the description names it.
              id: one(o, "id") ?? "",
              what: `${issue?.what ?? need(o, "what")}${told}`,
              kind: issue?.kind ?? one(o, "kind"),
              pri: one(o, "pri"),
              capability: one(o, "capability"),
              section: one(o, "section"),
              source: one(o, "source"),
              initiative: one(o, "initiative"),
              needs: one(o, "needs"),
              owner: one(o, "owner"),
              // In a lane that holds an id lease the id comes from its range (NS-438); otherwise nothing changes.
              ...(one(o, "id") ? {} : { lease: await laneLease(ctx.root, ctx.config.register, facts.items) }),
            },
          }]
        : setIds.map((sid) => ({ op: "set" as const, id: sid, fields: setFields(o, facts.items, sid) }));
    const run = (command: string, env: Record<string, string>, timeout?: number) => shell(command, ctx.root, env, undefined, undefined, timeout);
    // Every refusal comes before the first write.
    for (const change of changes) if (change.op === "set" && change.fields.state) await checkFunnel(ctx, change.id, change.fields.state, change.fields.reason, facts.items);
    const { seeRegister, commitChange } = await import("../register-write.ts");
    const seen = await seeRegister(ctx.root, ctx.config);
    const apply = o.flags.has("apply");
    // NS-377: closing an item with no passing proof on record still closes it, and says so (nothing is refused).
    const closing = new Set<string>();
    {
      const { dispositionWord, stateOf, stateWords } = await import("../register.ts");
      // A won't-fix delivers nothing, so it needs no proof.
      for (const c of changes)
        if (c.op === "set" && !dispositionWord(c.fields.state ?? "") && c.fields.state && stateOf(c.fields.state, stateWords(ctx.config.register)) === "closed" && facts.items.find((i) => i.id === c.id)?.state !== "closed") closing.add(c.id);
    }
    const proofWarning = async (id: string) => {
      if (!closing.has(id)) return;
      const item = facts.items.find((i) => i.id === id);
      if (!item) return;
      const { proofOf, noProofLine } = await import("../explain.ts");
      const { readAtlas } = await import("../facts.ts");
      const p = await proofOf({ root: ctx.root, item, atlas: (await readAtlas(ctx.root, ctx.config, facts.items)).atlas, ids: new Set(facts.items.map((i) => i.id)) });
      if (!p.proven) console.log(noProofLine(id, apply ? "closed" : "would close"));
    };
    for (const change of changes) {
      // A dry run plans here; --apply plans only under the lock, so a concurrent writer cannot split its reads (NS-430).
      const plan = apply ? undefined : await planChange(ctx.root, ctx.config, change, run);
      if (change.op === "add") {
        const { similar, LOOKALIKE } = await import("../tidy.ts");
        const like = similar(change.item.what, facts.items.filter((i) => i.state !== "closed"), 1)[0];
        if (like && like.score >= LOOKALIKE) console.error(`warning: reads like open item ${like.id} (score ${like.score.toFixed(2)}): ${like.what.length > 70 ? `${like.what.slice(0, 69)}…` : like.what}; hs register similar shows more`);
        await warnNearby(change.item.what, facts.items);
        await warnCapability(ctx, change.item.capability, facts.items);
      }
      if (!plan) {
        // --apply. The warnings above may be slow (embeddings); the lock is taken only now, and the id reported is the one written (NS-423).
        const written = await commitChange(ctx.root, ctx.config, change, undefined, seen, run);
        console.log(json ? JSON.stringify({ schema: 1, applied: true, id: written.ids[0], ids: written.ids, description: written.description }) : written.description);
        if (change.op === "set" && !json) await proofWarning(change.id);
        continue;
      }
      if (json) {
        console.log(JSON.stringify({ schema: 1, applied: false, id: plan.ids[0], ids: plan.ids, description: plan.description }));
        continue;
      }
      console.log(`dry run: ${plan.description}`);
      if (plan.adapter) for (const f of plan.files) console.log(`  would write ${f.path}`);
      for (const d of plan.diff) {
        console.log(`  ${d.created ? "new file " : ""}${d.path}:${d.line}${d.section ? ` (section "${d.section}")` : ""}`);
        for (const l of d.removed) console.log(`  - ${l}`);
        for (const l of d.added) console.log(`  + ${l}`);
      }
      if (change.op === "set") await proofWarning(change.id);
    }
    if (!apply && !json) console.log("re-run with --apply");
    return 0;
  }
  throw new Error(`unknown register action ${action}`);
}

/**
 * NS-449: a delivered closing must be of work in the running sprint (or #hotfix). Closing as a duplicate, superseded or won't-fix is
 * grooming, never checked; an item already closed is not a new closing.
 */
async function checkFunnel(ctx: RunContext, id: string, state: string, reason: string | undefined, items: Item[]): Promise<void> {
  const { stateOf, stateWords, dispositionOfReason, dispositionWord } = await import("../register.ts");
  if (stateOf(state, stateWords(ctx.config.register)) !== "closed") return;
  const said = dispositionWord(state);
  if (said && said !== "delivered") return;
  if (reason && dispositionOfReason(reason)) return;
  const item = items.find((i) => i.id === id);
  if (!item || item.state === "closed") return;
  const S = await import("../sprint.ts");
  S.enforceFunnel(await S.funnel(ctx.root, ctx.config, [id], new Date(), items));
}

/** The lane's live leases in the register's main prefix, when this checkout is a lane that holds any (NS-438). */
async function laneLease(root: string, config: HaystackConfig["register"], items: Item[]) {
  const [{ laneHere }, { readLeases }, { mainPrefix }] = await Promise.all([import("../lanes.ts"), import("../leases.ts"), import("../register.ts")]);
  const lane = await laneHere(root);
  if (!lane) return undefined;
  const mine = readLeases(root).live.filter((l) => l.lane === lane);
  const prefix = mainPrefix(items) ?? config?.prefixes?.[0];
  const fits = mine.filter((l) => l.prefix === prefix);
  return fits.length ? fits : undefined;
}

/** What `hs register set` changes (NS-190): --duplicate-of closes with the other item named, which must exist. */
function setFields(o: Options, items: Item[], id: string) {
  const append = one(o, "append")?.trim();
  if (append && one(o, "what")) throw new Error("--append adds to a row's text and --what replaces it: give one of them");
  const was = items.find((i) => i.id === id)?.what;
  const dup = one(o, "duplicate-of");
  if (dup && !items.some((i) => i.id === dup)) throw new Error(`--duplicate-of ${dup}: no such item`);
  if (one(o, "reason") && !one(o, "state") && !dup && !["pri", "capability", "owner", "what", "append"].some((f) => one(o, f))) throw new Error("--reason says why a change was made: give --state, --pri, --capability, --owner, --what or --append with it");
  return {
    state: dup ? (one(o, "state") ?? "closed") : one(o, "state"),
    reason: dup ? `duplicate of ${dup}${one(o, "reason") ? `; ${one(o, "reason")}` : ""}` : one(o, "reason"),
    pri: one(o, "pri"),
    capability: one(o, "capability"),
    owner: one(o, "owner"),
    what: append && was !== undefined ? `${was} ${append}` : one(o, "what"),
  };
}

/** Near-duplicate warnings on stderr (NS-199): the writer merges or rewords; nothing is refused. */
export async function warnNearby(text: string, items: Item[]): Promise<void> {
  const { embedderOf, nearby, nearbyLines } = await import("../nearby.ts");
  const { shortlist } = await import("../tidy.ts");
  for (const line of nearbyLines(await nearby(text, shortlist(text, items), embedderOf()))) console.error(line);
}

/** A capability the atlas does not place is a warning on stderr (NS-411), as lint's unmapped-capability; nothing is refused. */
export async function warnCapability(ctx: RunContext, capability: string | undefined, items: Item[]): Promise<void> {
  if (!capability || !ctx.config.atlas?.source) return;
  const { loadAtlas, placer } = await import("../atlas.ts");
  const atlas = await loadAtlas(ctx.root, ctx.config.atlas, items);
  // A provider's map is not read here: with no capabilities to compare to there is nothing to say.
  if (!atlas.roots.length) return;
  if (placer(atlas, ctx.config.atlas.aliases)(capability)) return;
  // NS-455: name the nearest capability (a substring either way, else a near miss), so the writer can fix it now rather than at lint.
  const { allCapabilities } = await import("../atlas.ts");
  const { within } = await import("../register.ts");
  const want = capability.toLowerCase();
  const names = [...allCapabilities(atlas).keys()];
  const nearest = names.find((n) => want.length >= 3 && (n.toLowerCase().includes(want) || want.includes(n.toLowerCase()))) ?? names.find((n) => within(want, n.toLowerCase(), Math.max(1, Math.floor(n.length / 3))));
  console.error(`warning: capability "${capability}" is not in the atlas (${ctx.config.atlas.source}); ${nearest ? `did you mean "${nearest}"? ` : ""}hs register --by capability lists those in use`);
}

/** One pin's proof strength and freshness, in words (NS-300). */
function proofLine(p: { proof?: string; stale?: string }, revision: string, last?: { holds?: boolean; revision: string }): string {
  if (p.proof === "provider") return "provider: vouched for by the repository's own runner (hs verify asks it; hs proofs run SPEC runs what proves it)";
  if (p.proof === "reference") return p.stale ? `reference: its test exists; it last ran at another revision (${p.stale}), so that run is stale · hs pins --run runs it` : "reference: declared and present, no recorded run · hs pins --run runs it";
  if (!last) return p.proof === "runner" ? "runner: ran and passed at this revision" : "never run here";
  return `runner: ${last.holds ? "ran and passed" : "ran and failed"} at ${last.revision}${last.revision === revision ? " (this revision)" : " (stale: another revision)"}`;
}

type CheckVerb = "define" | "remove" | "show" | "run" | "tighten";

/** Per-name verbs on one pin, ratchet or measure. */
export async function check(ctx: RunContext, kind: "pin" | "ratchet" | "measure", name: string, o: Options, verb: CheckVerb): Promise<number> {
  const { checkPins, isExistence, pinNext, takeMeasures, measureRatchets, readBaseline, ratchetMark, ratchetOutcome, withVerdict } = await import("../execute.ts");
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
  if (!def) throw new Error(`no ${kind} ${name} in .haystack; define it with \`haystack ${kind} ${name} --command ...\``);
  if (verb === "tighten") {
    if (kind !== "ratchet") throw new Error("only a ratchet has a baseline to tighten");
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
      console.log(`${ratchetMark(result)} ratchet ${name} ${result.reading ?? "?"} (baseline ${result.baseline ?? "—"}) ${result.status}${result.existence ? " · existence test" : ""}${ratchetOutcome(result) === "holds" ? "" : ` · ${ratchetOutcome(result)}`}${result.detail ? `\n  ${result.detail}` : ""}`);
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
