// hs register's verbs (NS-6): the list, one item, its history, what is like it, its issues, and the two ways to change it. A file whose name starts
// with _ is not itself a command: register.ts is.

import type { Change, ChangePlan } from "../../adapters.ts";
import type { HaystackConfig } from "../../../../../packages/protocol/src/index.ts";
import { closeProblem, noteText, type CloseNote } from "../../close-note.ts";
import { asReported } from "../../effective.ts";
import { waiting } from "../../phase.ts";
import type { RunContext } from "../../run-context.ts";
import { itemLine, select } from "../../register-item.ts";
import { readRegister, type Item } from "../../register.ts";
import { stateOf, stateWords } from "../../register-words.ts";
import { need, one, partialWords, READS_SCHEMA, warnNearby, wheres, type Options } from "../kit.ts";

/** What each verb is given. */
interface Asked {
  ctx: RunContext;
  o: Options;
  facts: Awaited<ReturnType<typeof readRegister>>;
  json: boolean;
  /** The words after the verb. */
  words: string[];
}

export async function register(ctx: RunContext, o: Options): Promise<number> {
  const [, action, ...words] = o.words;
  const facts = await readRegister(ctx.root, ctx.config.register);
  const asked: Asked = { ctx, o, facts, json: o.flags.has("json"), words };
  if (!action) return list(asked);
  const verb = { show, history, similar: alike, issues, add: change, set: change }[action];
  if (!verb) throw new Error(`unknown register action ${action}`);
  return verb(asked);
}

/** On the register, --grep is shorthand for a selector over id and what, joined to any --where: one filter, not two. */
function whereWithGrep(o: Options): string | undefined {
  const where = wheres(o);
  const p = one(o, "grep");
  if (p === undefined) return where;
  if (p.includes('"')) throw new Error('--grep on the register is a selector (what ~ "TEXT"): TEXT cannot hold a double quote');
  const g = `(id ~ "${p}" or what ~ "${p}")`;
  return where ? `(${where}) and ${g}` : g;
}

/**
 * NS-930: the filters as the register can answer them. A state said by another of its words (done) is that state. A value nothing here has
 * or could have is refused, with the nearest there is; one that is known and no item has now is a true none.
 */
async function selection({ ctx, o, facts }: Asked) {
  const asked = { state: one(o, "state"), kind: one(o, "kind"), pri: one(o, "pri"), capability: one(o, "capability") };
  const words = stateWords(ctx.config.register);
  if (asked.state && !facts.items.some((i) => i.state === asked.state)) asked.state = stateOf(asked.state, words) ?? asked.state;
  // Over a register not wholly read, no value is known to be absent.
  if (facts.faults.length || facts.partial.length || select(asReported(facts.items), asked).length) return asked;
  const { mapUnread, registerNames, resolveRegisterRule, nearest } = await import("../../requirements.ts");
  const states = [...new Set([...Object.keys(words), ...facts.items.map((i) => i.state)])].filter(Boolean);
  if (asked.state && !states.includes(asked.state)) {
    const near = nearest(asked.state, [...states, ...Object.values(words).flat()]);
    throw new Error(`no state ${asked.state} (${states.join(", ")})${near ? `; did you mean ${stateOf(near, words) ?? near}?` : ""}`);
  }
  const atlas = asked.capability ? (await (await import("../../facts.ts")).readAtlas(ctx.root, ctx.config, facts.items)).atlas : undefined;
  const names = registerNames(ctx.config, facts.items, atlas, asked.capability ? mapUnread(ctx.root, ctx.config, atlas) : undefined);
  // The words are a register rule's, so a name is judged as a gate judges it; a map that was not read refuses no capability.
  for (const rule of [asked.pri && `no open ${/^P\d+$/i.test(asked.pri) ? asked.pri : "defect"}`, asked.kind && `no open ${asked.kind}`, asked.capability && `no open P1 in ${asked.capability}`]) {
    const found = rule ? resolveRegisterRule(rule, names, false) : undefined;
    if (found?.problem !== undefined && found.cause === "config") throw new Error(found.problem);
  }
  if (asked.pri && !/^P\d+$/i.test(asked.pri) && !facts.items.some((i) => i.pri.toLowerCase() === asked.pri!.toLowerCase())) throw new Error(`no priority ${asked.pri} (${names.priorities.join(", ")})`);
  return asked;
}

/** --owner NAME (NS-1126). A name that no item has is refused with those there are, unless the register was not wholly read. */
function ownedBy({ o, facts }: Asked): (i: Item) => boolean {
  const asked = one(o, "owner")?.toLowerCase();
  if (!asked) return () => true;
  const owners = [...new Set(facts.items.flatMap((i) => i.owner || []))].sort();
  if (!owners.some((n) => n.toLowerCase() === asked) && !facts.faults.length && !facts.partial.length) throw new Error(`no item is ${one(o, "owner")}'s (${owners.join(", ") || "none has an owner"})`);
  return (i) => i.owner?.toLowerCase() === asked;
}

/** What `--state open` leaves out that is open work to whoever asks: what somebody has begun (NS-1121). With --where it is not said. hsr says the same. */
async function alsoBegun(all: Asked): Promise<string> {
  const asked = await selection(all);
  if (asked.state !== "open" || whereWithGrep(all.o)) return "";
  const n = select(asReported(all.facts.items), { ...asked, state: "active" }).filter(ownedBy(all)).length;
  return n ? ` · ${n} more begun: --state active` : "";
}

/** hs register: the items a selection picks, or with --by how many of each. */
async function list(all: Asked): Promise<number> {
  const { ctx, o, facts, json } = all;
  const { valuesOf, whereOf, checkFields, viewOf } = await import("../../sprint.ts");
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
  const items = select(asReported(facts.items), await selection(all)).filter(pick).filter(ownedBy(all));
  const faults = (facts.faults.length ? ` · ${facts.faults.length} faults (hs verify)` : "") + partialWords(facts.partial);
  if (by.length) return printCounts(items, by, view, faults, json ? facts.partial : undefined);
  if (json) {
    const stale = (await import("../../staleness.ts")).staleNotes();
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
    console.log(`${items.length} item${items.length === 1 ? "" : "s"}${await alsoBegun(all)}${faults}`);
  }
  return 0;
}

async function printCounts(items: Item[], by: string[], view: ReturnType<typeof import("../../sprint.ts").viewOf>, faults: string, partial?: Asked["facts"]["partial"]): Promise<number> {
  const { tally } = await import("../../sprint.ts");
  const t = tally(items, by, view);
  if (partial) console.log(JSON.stringify(partial.length ? { ...t, partial } : t, null, 2));
  else {
    const rows = t.counts.map((c) => [...by.map((f) => c.key[f]!), String(c.n)]);
    const wide = [...by, "n"].map((h, k) => Math.max(h.length, ...rows.map((r) => r[k]!.length)));
    const line = (r: string[]) => r.map((c, k) => (k === r.length - 1 ? c.padStart(wide[k]!) : c.padEnd(wide[k]!))).join("  ");
    for (const l of [line([...by, "n"]), ...rows.map(line)]) console.log(l);
    console.log(`${items.length} item${items.length === 1 ? "" : "s"}${faults}`);
  }
  return 0;
}

/** hs register show ID [ID ...] */
async function show({ ctx, o, facts, json, words: ids }: Asked): Promise<number> {
  if (!ids.length) throw new Error("hs register show ID [ID ...]");
  const found = ids.map((want) => ({ want, item: facts.items.find((i) => i.id === want) }));
  const items = found.flatMap((f) => (f.item ? [f.item] : []));
  // One id prints the item as before; several print each, or a list in --json. The explanation (NS-214) is a new key
  // in --json, the short form by default, and the whole of it under --why or --verbose. What they are read from is read once for all of them (NS-994).
  const { snapshotScope } = await import("../../gitmemo.ts");
  const { explain, renderExplain, proofOf } = await import("../../explain.ts");
  const { readAtlas } = await import("../../facts.ts");
  const atlas = items.length ? (await readAtlas(ctx.root, ctx.config, facts.items)).atlas : undefined;
  const every = new Set(facts.items.map((i) => i.id));
  // NS-377: the proof is what would permit closing it. Read from the last recorded runs; nothing is run.
  const why = await snapshotScope(() =>
    Promise.all(items.map(async (item) => ({ ...(await explain({ root: ctx.root, config: ctx.config, item, items: facts.items, atlas })), proof: await proofOf({ root: ctx.root, item, atlas, ids: every }) }))),
  );
  if (json) {
    const withWhy = items.map((item, k) => ({ ...item, explain: why[k] }));
    if (ids.length > 1 || withWhy.length) console.log(JSON.stringify(ids.length === 1 ? withWhy[0] : withWhy, null, 2)); // of one that is not there there is nothing to say but that (NS-1094)
  } else
    items.forEach((item, k) => console.log(`${k ? "\n" : ""}${itemLine(item)}\nsource: ${why[k]!.row.at}${item.section ? ` (${item.section})` : ""}\n${renderExplain(why[k]!, o.flags.has("why") || o.flags.has("verbose"))}`));
  const missing = found.filter((f) => !f.item).map((f) => f.want);
  for (const m of missing) console.error(`hs: no item ${m}`);
  return missing.length ? 1 : 0;
}

async function history({ ctx, json, words: [id] }: Asked): Promise<number> {
  if (!id) throw new Error("hs register history ID [--json]");
  const { registerHistory, renderRegisterHistory } = await import("../../register-history.ts");
  const h = await waiting("looking through the history for this item", () => registerHistory(ctx.root, ctx.config.register ?? {}, id));
  if (!h) {
    console.error(`hs: no item ${id}, and nothing in git, landings, lanes or files mentions it`);
    return 1;
  }
  console.log(json ? JSON.stringify(h, null, 2) : renderRegisterHistory(h));
  return 0;
}

async function alike({ facts, json, words }: Asked): Promise<number> {
  const text = words.join(" ").trim();
  if (!text) throw new Error("hs register similar TEXT [--json]");
  const { similar } = await import("../../tidy.ts");
  const found = similar(text, facts.items);
  if (json) console.log(JSON.stringify(found, null, 2));
  else if (!found.length) console.log("no item shares enough words with that text (three or more meaningful words are compared)");
  else for (const f of found) console.log(`${f.score.toFixed(2)}  ${f.id.padEnd(8)} ${f.state.padEnd(6)}  ${f.what.length > 80 ? `${f.what.slice(0, 79)}…` : f.what}`);
  return 0;
}

async function issues({ ctx, o, facts, json }: Asked): Promise<number> {
  const { issueRows, issuesSeen, lookAtIssues, renderIssues, unanswered, withState } = await import("../../issues.ts");
  const seen = o.flags.has("refresh") ? await lookAtIssues(ctx.root) : issuesSeen(ctx.root);
  const rows = withState(issueRows(facts.items), seen);
  const waits = unanswered(seen, facts.items);
  const { since } = await import("../../style.ts");
  console.log(json ? JSON.stringify({ schema: READS_SCHEMA, issues: rows, unanswered: waits, observed_at: seen?.observed_at ?? null }, null, 2) : renderIssues(rows, seen, waits, seen && since(seen.observed_at)));
  return 0;
}

/** The ways a defect is found (NS-650), from our own checks to the people who use what we ship; `hs facts report found-by` counts them. */
export const FOUND = ["gate", "ci", "agent", "review", "cold-trial", "owner", "issue", "adopter"] as const;

/** The change hs register add asks for: its own words, or an issue's. */
async function addition({ ctx, o, facts }: Asked): Promise<Change> {
  const from = one(o, "from-issue");
  if (from !== undefined && !/^#?[1-9]\d*$/.test(from)) throw new Error(`--from-issue ${from}: expected an issue's number`);
  const { readIssue, itemFrom } = await import("../../issues.ts");
  const issue = from ? itemFrom(await readIssue(ctx.root, Number(from.replace("#", ""))), { what: one(o, "what"), kind: one(o, "kind") }) : undefined;
  // NS-650: how a defect was found is a tag on the row, so any register can hold it and any reader select it (tag = found-ci).
  const found = one(o, "found");
  if (found !== undefined && !(FOUND as readonly string[]).includes(found)) throw new Error(`--found ${found}: expected one of ${FOUND.join(", ")}`);
  const told = found ? ` #found-${found}` : "";
  return {
    op: "add",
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
  };
}

/** NS-456: set takes several ids, or --where SELECTOR, as one dry-run patch (each item is one change, planned and written in turn). */
async function chosen({ ctx, o, facts, words }: Asked): Promise<string[]> {
  const { whereOf, viewOf } = await import("../../sprint.ts");
  const sel = wheres(o);
  // Writes pick by the row's own state: the effective one would skip rows an initiative holds.
  const picked = sel ? facts.items.filter(whereOf(sel, viewOf(ctx.config))).map((i) => i.id) : [];
  if (sel && !picked.length) throw new Error(`--where ${sel}: no item matches`);
  const ids = [...new Set([...words, ...picked])];
  if (!ids.length) throw new Error("hs register set ID [ID ...] [--where SELECTOR] [--state S ...]");
  return ids;
}

/** NS-377: closing an item with no passing proof on record still closes it, and says so (nothing is refused). */
async function closingOf({ ctx, facts }: Asked, changes: Change[]): Promise<Set<string>> {
  const closing = new Set<string>();
  const { dispositionWord, stateOf, stateWords } = await import("../../register-words.ts");
  // A won't-fix delivers nothing, so it needs no proof.
  for (const c of changes)
    if (c.op === "set" && !dispositionWord(c.fields.state ?? "") && c.fields.state && stateOf(c.fields.state, stateWords(ctx.config.register)) === "closed" && facts.items.find((i) => i.id === c.id)?.state !== "closed") closing.add(c.id);
  return closing;
}

async function warnNoProof({ ctx, facts }: Asked, id: string, applied: boolean): Promise<void> {
  const item = facts.items.find((i) => i.id === id);
  if (!item) return;
  const { proofOf, noProofLine } = await import("../../explain.ts");
  const { readAtlas } = await import("../../facts.ts");
  const p = await proofOf({ root: ctx.root, item, atlas: (await readAtlas(ctx.root, ctx.config, facts.items)).atlas, ids: new Set(facts.items.map((i) => i.id)) });
  if (!p.proven) console.log(noProofLine(id, applied ? "closed" : "would close"));
}

/** What a new item reads like, on stderr. The embeddings may be slow. */
async function warnAlike({ ctx, facts }: Asked, item: Extract<Change, { op: "add" }>["item"]): Promise<void> {
  const { similar, LOOKALIKE } = await import("../../tidy.ts");
  const like = similar(item.what, facts.items.filter((i) => i.state !== "closed"), 1)[0];
  if (like && like.score >= LOOKALIKE) console.error(`warning: reads like open item ${like.id} (score ${like.score.toFixed(2)}): ${like.what.length > 70 ? `${like.what.slice(0, 69)}…` : like.what}; hs register similar shows more`);
  await warnNearby(ctx.root, item.what, facts.items);
  await warnCapability(ctx, item.capability, facts.items);
}

/** A planned change as a dry run says it. */
export const planLines = (plan: ChangePlan): string[] => [
  `dry run: ${plan.description}`,
  ...(plan.adapter ? plan.files.map((f) => `  would write ${f.path}`) : []),
  ...plan.diff.flatMap((d) => [`  ${d.created ? "new file " : ""}${d.path}:${d.line}${d.section ? ` (section "${d.section}")` : ""}`, ...d.removed.map((l) => `  - ${l}`), ...d.added.map((l) => `  + ${l}`)]),
];

/** hs register add and set: one way to change the register, in place or through the repository's adapter (NS-274). */
async function change(asked: Asked): Promise<number> {
  const { ctx, o, facts, json } = asked;
  const { planChange } = await import("../../adapters.ts");
  const { shell } = await import("../../shell.ts");
  const changes: Change[] = o.words[1] === "add" ? [await addition(asked)] : (await chosen(asked)).map((id) => ({ op: "set" as const, id, fields: setFields(o, facts.items, id) }));
  const run = (command: string, env: Record<string, string>, timeout?: number) => shell(command, ctx.root, env, undefined, undefined, timeout);
  // Every refusal comes before the first write.
  const note = noteAsked(o);
  for (const c of changes) {
    const wrong = c.op === "set" && closeProblem(ctx.root, ctx.config, facts, { id: c.id, ...c.fields }, note);
    if (wrong) throw new Error(wrong);
  }
  const unshown = note.shown && (await (await import("../../pins.ts")).shownProblem(ctx.root, note.shown));
  if (unshown) throw new Error(`nothing was changed: ${unshown}`);
  for (const c of changes) if (c.op === "set" && c.fields.state) await checkFunnel(ctx, c.id, c.fields.state, c.fields.reason, facts.items);
  const { seeRegister, commitChange } = await import("../../register-write.ts");
  const seen = await seeRegister(ctx.root, ctx.config);
  const apply = o.flags.has("apply");
  const closing = await closingOf(asked, changes);
  for (const c of changes) {
    // A dry run plans here; --apply plans only under the lock, so a concurrent writer cannot split its reads (NS-430).
    const plan = apply ? undefined : await planChange(ctx.root, ctx.config, c, run);
    if (c.op === "add") await warnAlike(asked, c.item);
    // --apply: the lock is taken only now, after the warnings, and the id reported is the one written (NS-423).
    const { ids, description } = plan ?? (await commitChange(ctx.root, ctx.config, c, undefined, seen, run));
    if (json) {
      console.log(JSON.stringify({ schema: 1, applied: apply, id: ids[0], ids, description }));
      continue;
    }
    console.log(plan ? planLines(plan).join("\n") : description);
    if (c.op === "set" && closing.has(c.id)) await warnNoProof(asked, c.id, apply);
  }
  if (!apply && !json) console.log("re-run with --apply");
  return 0;
}

/**
 * NS-449: a delivered closing must be of work in the running sprint (or #hotfix). Closing as a duplicate, superseded or won't-fix is
 * grooming, never checked; an item already closed is not a new closing.
 */
async function checkFunnel(ctx: RunContext, id: string, state: string, reason: string | undefined, items: Item[]): Promise<void> {
  const { stateOf, stateWords, dispositionOfReason, dispositionWord } = await import("../../register-words.ts");
  if (stateOf(state, stateWords(ctx.config.register)) !== "closed") return;
  const said = dispositionWord(state);
  if (said && said !== "delivered") return;
  if (reason && dispositionOfReason(reason)) return;
  const item = items.find((i) => i.id === id);
  if (!item || item.state === "closed") return;
  const S = await import("../../sprint.ts");
  S.enforceFunnel(await S.funnel(ctx.root, ctx.config, [id], new Date(), items));
}

/** The lane's live leases in the register's main prefix, when this checkout is a lane that holds any (NS-438). */
export async function laneLease(root: string, config: HaystackConfig["register"], items: Item[]) {
  const [{ laneHere }, { readLeases }, { mainPrefix }] = await Promise.all([import("../../lanes.ts"), import("../../leases.ts"), import("../../register-plan.ts")]);
  const lane = await laneHere(root);
  if (!lane) return undefined;
  const mine = readLeases(root).live.filter((l) => l.lane === lane);
  const prefix = mainPrefix(items) ?? config?.prefixes?.[0];
  const fits = mine.filter((l) => l.prefix === prefix);
  return fits.length ? fits : undefined;
}

/** What a close says of itself (NS-953): --shown and --left. */
const noteAsked = (o: Options): CloseNote => ({ shown: one(o, "shown")?.trim(), left: one(o, "left")?.trim() });

/** What `hs register set` changes (NS-190): --duplicate-of closes with the other item named, which must exist. */
function setFields(o: Options, items: Item[], id: string) {
  const append = one(o, "append")?.trim();
  if (append && one(o, "what")) throw new Error("--append adds to a row's text and --what replaces it: give one of them");
  const was = items.find((i) => i.id === id)?.what;
  const dup = one(o, "duplicate-of");
  if (dup && !items.some((i) => i.id === dup)) throw new Error(`--duplicate-of ${dup}: no such item`);
  const reason = one(o, "reason");
  if (reason && !one(o, "state") && !dup && !["pri", "capability", "owner", "what", "append"].some((f) => one(o, f))) throw new Error("--reason says why a change was made: give --state, --pri, --capability, --owner, --what or --append with it");
  return {
    state: dup ? (one(o, "state") ?? "closed") : one(o, "state"),
    reason: noteText(noteAsked(o), dup ? `duplicate of ${dup}${reason ? `; ${reason}` : ""}` : reason),
    pri: one(o, "pri"),
    capability: one(o, "capability"),
    owner: one(o, "owner"),
    what: append && was !== undefined ? `${was} ${append}` : one(o, "what"),
  };
}

/** A capability the atlas does not place is a warning on stderr (NS-411), as lint's unmapped-capability; nothing is refused. */
async function warnCapability(ctx: RunContext, capability: string | undefined, items: Item[]): Promise<void> {
  const no = await unplaced(ctx, capability, items);
  if (no) console.error(`warning: ${no}`);
}

/** That the feature map does not have a capability, and the nearest it has; undefined where it has it, or there is no map to ask. */
export async function unplaced(ctx: RunContext, capability: string | undefined, items: Item[]): Promise<string | undefined> {
  if (!capability || !ctx.config.atlas?.source) return;
  const { loadAtlas, placer } = await import("../../atlas.ts");
  const atlas = await loadAtlas(ctx.root, ctx.config.atlas, items);
  // A provider's map is not read here: with no capabilities to compare to there is nothing to say.
  if (!atlas.roots.length) return;
  if (placer(atlas, ctx.config.atlas.aliases)(capability)) return;
  // NS-455: name the nearest capability (a substring either way, else a near miss), so the writer can fix it now rather than at lint.
  const { allCapabilities } = await import("../../atlas.ts");
  const { within } = await import("../../register-words.ts");
  const want = capability.toLowerCase();
  const names = [...allCapabilities(atlas).keys()];
  const nearest = names.find((n) => want.length >= 3 && (n.toLowerCase().includes(want) || want.includes(n.toLowerCase()))) ?? names.find((n) => within(want, n.toLowerCase(), Math.max(1, Math.floor(n.length / 3))));
  return `capability "${capability}" is not in the atlas (${ctx.config.atlas.source}); ${nearest ? `did you mean "${nearest}"? ` : ""}hs register --by capability lists those in use`;
}
