#!/usr/bin/env bun
// hs — the repository appliance. One stable way for people, agents and Space
// Needle to address repository procedure.

import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { userInfo } from "node:os";
import { findRoot, normalizeHaystackConfig, readHaystackConfig, readNeedleConfig, type HaystackConfig, type Ratchet, type Receipt, type RunEvent } from "../../../packages/protocol/src/index.ts";
import { catalog, resolve } from "./capabilities.ts";
import { execute, revisionOf, tightenRatchets, type RunContext } from "./execute.ts";
import { itemLine, readRegister, select, type Item } from "./register.ts";
import { discover, init, propose } from "./init.ts";
import { listen } from "./listen.ts";
import { serveStdio } from "./serve.ts";
import { report } from "./telemetry.ts";
import { loadHandlers } from "./handlers.ts";
import { self } from "../../../packages/protocol/src/build.ts";

// Capabilities and gate rules above core register themselves before anything is dispatched (NS-308).
loadHandlers();

// The short help: the journey in order, for someone who has just arrived. `hs help all` is everything.
const START = `hs — the evidence for what your repository claims, from the files it already has

  first     hs stats                where things stand: open work, flow, the last gates (reads only)
            hs init                 what hs found here: one register, your tasks, CI (--apply keeps it, wires hs verify in)
            hs verify               the cheap first gate: register, pins, ratchets, boundaries (CI runs this first)
  then      hs register             the register in its own words (show · add · set; dry run unless --apply)
            hs atlas --items        the feature map, and the claims that prove it (pins)
            hs ratchets             numbers that may only get better (hs ratchet add NAME --command CMD)
            hs health               where things stand, by part: defects, features, debt, newcomers
            hs ci --base main       the pull request comment: touched pins, ratchet deltas, items

  hs ideas explains register, pin, ratchet, boundary, measure, gate and task.
  hs help all lists every command by layer (core, workflow, people, experimental); hs --version names your hs.
  Docs: docs/adopt.md (an existing repository), docs/haystack.md.`;

const IDEAS = `hs — the ideas, each checkable, each useful alone (docs/ontology.md)

  register   one list of what is wrong and wanted, a Markdown table in your words     hs register · hs lint
  pin        a claim bound to the test that proves it, under a capability in the atlas hs verify · hs pins --run
               - pin: a dozen is a tenth off → test/basket.test.ts › a dozen of one fruit is a tenth off
  ratchet    a number that may only move one way from its baseline; at zero, a rule   hs verify · hs ratchet NAME --update
               kinds: count (TODOs) · floor (passing tests) · size (longest file) · existence (0 console.log)
  boundary   which modules may import which; no cycles; known crossings only shrink   hs boundaries [--adopt]
  measure    a number with history, watched and not judged                            hs measure · hs trend NAME
  gate       a named policy over all of these, the same locally and in CI             hs gate NAME
  task       your own commands by name, run alike by people, CI and agents            hs test · hs land X

  Built on them: hs health (defects, features, debt) · hs kanban · hs sprint · hs doctor · hs guru · hs tutor
  Adopt one rung at a time: hs init → verify in CI → a ratchet → pins → a boundary → a gate → sprints (hs tutor says which)`;

const HELP = `hs — repository appliance

  hs [--root PATH] <command>

  Layers (docs/decisions/2026-12-04-retro-and-the-waist.md):
    core          init stats verify register lint atlas pins validate ratchets measure gate boundaries ci providers
    workflow      notes triage punchlist plan sprint streams kanban tidy burnzone work lane land listen
    people        health doctor tutor recon publish fleet intake handoffs cold
    experimental  guru --sketch, steward, evolve, warden: may change or go; not for a required gate

  init [--apply] [--register PATH]      propose a .haystack from package scripts, tests, CI and one register first
  note -m TEXT [--as NAME]              write down a raw complaint or observation for triage
  notes [--all] [--json]                untriaged notes (--all: every note)
  notes triage --match TEXT --to ID|none [--apply]
                                        mark the notes that say TEXT as carried by an item (or none: REASON)
  handoffs [--json|--count]             times a person stepped in on an agent's work, per agent and task kind
                                        (from notes "Handoff (AGENT, ITEM): …"), apart from agent friction
  stats [--days N] [--json]             what is happening: register, flow, plan, blockers, gates (reads only: never runs a gate;
                                        a slow step says so on stderr, HS_PHASES=all shows every step)
  boundaries [NAME] [--all] [--update|--adopt] [--json]
                                        module boundaries: imports crossing a line, module cycles, the largest knot
                                        of files; a ratchet over the set of violations (--adopt writes the first baseline)
  health [--json]                       the meter: defects, features and debt, from the register, pins, ratchets, notes
  fleet [--focus F] [--json]            several repositories side by side, read-only: health and next work
  fleet next [--focus defects|features|debt] [--limit N] [--json]
                                        the next work across the fleet, best first
  fleet add PATH [--name N] | fleet remove NAME
                                        your own list (~/.haystack/fleet.toml); [fleet] projects in .haystack too
  atlas [--items] [--open] [--depth N] [--json]
                                        the feature map with the register rolled up onto it
  punchlist [--kind K] [--why] [--json] open defects and friction in work order: P0s, then severity × impact
  cold [run NAME|--all] [report NAME] [--bar 0.8] [--json]
                                        cold tests: a newcomer agent in a fresh copy, judged by criteria (file, contains,
                                        hs ARGS, judge: QUESTION); reports in docs/cold; a fifth of hs health
  cold add NAME --prompt P --criteria C... [--fixture PATH] [--profile local] [--about A] [--apply]
  baselines [--json]                    held numbers already checked in (JSON baseline, ratchet and census files),
                                        whether a ratchet gates each; not valid JSON exits 1
  validate ITEM|CAPABILITY|ASPECT|all [--json]
                                        run the proofs those pins claim (dynamic truth) and record the results,
                                        which the next hs verify reads; a quarantined spec's proofs do not hold
  burnzone [--where S] [--all] [--json] the tranche an agent may work with nobody watching (agent-owned, ready,
                                        not P0, not protected, checkable), and near items with what keeps each out
  warden [--per N] [--profile P] [--apply [--max N]] [--json]
                                        one round of the fire warden: a green base, a running sprint, lanes landed
                                        in order, a lane per stream from the burnzone; --apply runs the safe steps
  steward [once] [--every S] [--no-mind]
                                        Haystack's agent with a pal's face (🧭): answers @steward in the rooms by
                                        running hs's named commands under [steward] grant (read by default)
  steward digest [--apply]              the day in the household and the meter; --apply posts it (and to Slack)
  evolve ITEM [--n 10] [--parallel 3] [--profile local] [--timeout S] [--genes a,b] [--keep-all]
                                        an evolutionary cycle for the agent brief: N variants (genes) work ITEM in
                                        their own lanes; gates, a hidden judge (.git/haystack/judges/ITEM.test.ts)
                                        and the diff score them; the next cycle mutates the winner. evolve history
  kanban [--by state|owner|initiative|stream|kind] [--sprint] [--json]
                                        the register as a board, cards with state and priority icons
  doctor [QUESTION] [--json]            the health manager: checks on this hs and the project (exit 1 on a failure);
                                        a question is answered from the findings by a local model ([doctor] endpoint)
  guru [--sketch [QUESTION]] [--model M] [--json]
                                        critical paths through the register; --sketch: a frontier model's plan (inference)
  tutor [all] [--json]                  which widgets this repository uses, and the next to adopt, with a snippet
  streams [--json]                      the work streams ([stream.NAME] where = SELECTOR) and how many items each holds
  sprint [--json]                       the running sprint: each stream's items and how many are closed
  sprint cycle [--size N] [--apply] [--force]
                                        the ceremony: verify must pass, the running sprint is frozen with a review
                                        (done, carried, left), tagged sprint/S-N, and the next is planned with what
                                        carries over first
  sprint plan [--stream S] [--size N] [--apply]
                                        a sprint from each stream's ready items by severity × prevalence; --apply writes
                                        docs/sprints/S-N.md (edit it freely); while it runs its items rise in the plan
  tidy [--json]                         grooming: look-alike items, items with no owner, items with no capability
  intake [--apply] [--json]             what the pals proposed in the outbox (READY, NOTE, LOOKALIKE), taken within bounds
  nominations [--json]                  items the pals think are ready this week (they lift the plan; never change state)
  lint [--strict] [--json]              can every downstream tool read the register and atlas?
  wake                                  wake up: put this repository's sheets on the shelf (more to come: due tasks)
  publish [--topics stats,punchlist,verify,atlas]
                                        put Haystack's reports on the postbox shelf (~/.postbox)
  recon [--days N] [--json]             repository portrait: areas, tests, hotspots, largest, authorship
  capabilities [--json]                 what this repository can do
  explain NAME [--json]                 which definition wins and why
  run NAME [--input k=v]... [--json]    run a capability (also: hs NAME)
  verify | pins | ratchets [--json]     intrinsic gates; --pure reads no local state and writes none (CI runs it so)
  state [--json]                        what hs keeps in <git-dir>/haystack, by class: authority, evidence, cache, history, personal
  gate [NAME] [--json]                  list the gates, or run [gate.NAME] (verify is the default gate)
  pins --run                            run the atlas pins' tests and record the results
  attention [--json]                    what needs you now, what is being watched, and that the rest is quiet
  assess [--base REF] [--run] [--json]  what this change may affect, what proves it, what ran here, what nothing covers
  shadow [--run] · shadow report [--days N] [--apply]   watch a repository without changing it, then propose the smallest first gate
  upkeep [--days N] [--json] [--number haystack-only|pin-churn|false-failures]
                                        what Haystack costs to keep: haystack-only edits (%), pin churn, false gate failures
  offboard [--apply] [--json]           what to remove so plain Markdown and tests remain; --apply removes it (no commit)
  ci [--base REF] [--json]              PR comment: touched pins, ratchet deltas, register items since REF
  ci --workflow [--apply]               a GitHub Action that gates on verify and posts that comment
  measure [--fresh] [--json]            pins, ratchets and measures with trends (cached by inputs)
  trend NAME                            one ratchet's or measure's readings by revision
  pin|ratchet|measure [add] NAME --command C [--description D] [--inputs "glob,glob"]
        [--compare nonincreasing|nondecreasing] [--unit U] [--apply]
  pin|ratchet NAME [--json]             its definition, baseline and last reading
  pin|ratchet NAME --run                re-run that one check (--fresh skips the cache)
  measure NAME                          re-run the pin, ratchet or measure called NAME
  metric ...                            the old name for measure: [metric.NAME] and metric add still work
  ratchet NAME --update                 tighten its baseline; at zero it becomes an existence test
  ratchets --update                     tighten improved or missing baselines
  land LANE... [--into T] [--strategy rebase-ff|squash|merge] [--dry-run] [--json]
                                        stack lanes (or branches) on trunk, gate the batch once, fast-forward, receipt
  land CHANGE                           else, with [land] support, the repository's own landing procedure
  lane list [--json]                    every lane: recorded lanes plus worktrees git knows, ahead/behind trunk
  lane new ID [--from REF] [--item I] [--path P]
                                        branch lane/ID + a working copy: a clone under [land] clone_under_mb, else a worktree
  lane adopt PATH [--item I] [--id ID]  claim an existing worktree as a lane
  lane rm ID [--delete-branch] [--force]
                                        remove the working copy (an adopted one is only released); keeps the branch
  register [--state S] [--kind K] [--pri P] [--capability C] [--json]
  register show ID [--json]
  register add --id ID --what TEXT [--kind K] [--pri P] [--capability C] [--section S]
               [--initiative I] [--needs "A B"] [--owner agent|human] [--apply]
  register set ID [--state S [--reason WHY]] [--duplicate-of ID] [--pri P] [--capability C] [--owner O] [--what TEXT] [--apply]
  kernel [OP ['{"arg": …}']]            the plumbing contract: NDJSON queries over stdio (hello summary items item atlas
                                        pins providers verify) against a warm snapshot; with OP, one answer (docs/haystack/kernel.md)
  serve --stdio                         runner mode (NDJSON runner protocol)
  mcp [--grant read,register]           MCP server over stdio: read, order and run the project
  agent run --lane ID [--profile P] [--goal TEXT]
                                        start an agent profile in a lane, fetch its commits back, gate, receipt
  work [ITEM] [--profile P] [--attempts N] [--budget USD]
                                        next item, brief, lane, agent, land; send back on failure, then escalate
  listen [--needle URL] [--once]       persistent actor: claims agent jobs from needle serve
  agents                                declared agent profiles
  profile | support list | support explain NAME

Mutations are dry runs unless --apply is given. Direct runs leave receipts for
Space Needle when .needle/ exists or HAYSTACK_TELEMETRY is set.`;

interface Options {
  values: Map<string, string[]>;
  flags: Set<string>;
  words: string[];
}

const BOOLEAN = new Set(["pure", "version", "explain", "no-mind", "keep-all", "adopt", "sketch", "sprint", "json", "apply", "update", "stdio", "help", "once", "fresh", "items", "open", "why", "strict", "all", "run", "workflow", "force", "delete-branch", "dry-run"]);

function options(args: string[]): Options {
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
    else if (!BOOLEAN.has(key) && args[i + 1] !== undefined && !args[i + 1]!.startsWith("--")) push(args[++i]!);
    else flags.add(key);
  }
  return { values, flags, words };
}

const one = (o: Options, key: string) => o.values.get(key)?.at(-1);
const need = (o: Options, key: string) => {
  const v = one(o, key);
  if (!v) throw new Error(`--${key} is required`);
  return v;
};

function inputs(o: Options): Record<string, string> {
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
async function configOf(root: string, quiet = false): Promise<HaystackConfig> {
  if (await Bun.file(`${root}/.haystack`).exists()) return readHaystackConfig(root);
  const { phase } = await import("./phase.ts");
  const proposed = propose(await phase("no .haystack yet: finding this repository's register, tests and CI", () => discover(root)));
  if (!quiet) console.error(`hs: no .haystack yet; reading this repository as \`hs init\` would (hs init --apply keeps it)`);
  return normalizeHaystackConfig(Bun.TOML.parse(proposed) as HaystackConfig);
}

async function context(root: string, fresh = false, quiet = false): Promise<RunContext> {
  return {
    fresh: fresh || process.env.HAYSTACK_FRESH === "1",
    root,
    config: await configOf(root, quiet),
    runner: process.env.HAYSTACK_RUNNER ?? `local:${userInfo().username}`,
    revision: await revisionOf(root),
  };
}

function printEvent(e: RunEvent) {
  if (e.kind === "output") console.log(`  │ ${e.message}`);
  else console.log(`  ${e.kind === "finding" ? "•" : "›"} ${e.message ?? e.kind}`);
}

/** Words for a cause (NS-324): only "product" says the software is wrong. */
const CAUSE_WORDS: Record<string, string> = { product: "the product", broke: "a check broke", refused: "the environment refused", stale: "stale evidence", unauthorized: "no authority", cancelled: "cancelled" };

function printReceipt(r: Receipt, spooled?: string) {
  const e = (r.outputs as { evidence?: { verdicts?: { outcome: string; causes?: string[]; next?: string[] }[] } } | undefined)?.evidence;
  const bad = (e?.verdicts ?? []).filter((v) => v.outcome !== "holds");
  // A run that failed only because checks could not run says "?": no verdict on the product.
  const mark = r.status === "passed" ? "✓" : bad.length && bad.every((v) => v.outcome === "unknown") ? "?" : "✗";
  console.log(`${mark} ${r.capability.name} ${r.status} at ${r.revision} on ${r.runner} (${r.capability.version})${r.tool ? ` · hs ${r.tool.version}@${r.tool.revision}` : ""}`);
  if (bad.length) {
    const causes = [...new Set(bad.flatMap((v) => v.causes ?? []))];
    if (causes.length) console.log(`  why: ${causes.map((c) => CAUSE_WORDS[c] ?? c).join(" · ")}`);
    const next = [...new Set(bad.flatMap((v) => v.next ?? []))].slice(0, 5);
    if (next.length) console.log(`  next: ${next.join("  ·  ")}`);
  }
  if (spooled) console.log(`  receipt → ${spooled}`);
}

async function runCapability(ctx: RunContext, name: string, o: Options, args: string[] = []): Promise<number> {
  const json = o.flags.has("json");
  const run = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const receipt = await execute(ctx, { run, capability: name, inputs: inputs(o), args, origin: "direct" }, (e) =>
    json ? console.log(JSON.stringify(e)) : printEvent(e),
  );
  const spooled = await report(ctx.root, receipt);
  if (json) console.log(JSON.stringify(receipt));
  else printReceipt(receipt, spooled);
  return receipt.status === "passed" ? 0 : 1;
}

async function patchFile(root: string, path: string, next: string, description: string, apply: boolean) {
  if (!apply) {
    console.log(`dry run: ${description}\nre-run with --apply`);
    return 0;
  }
  await Bun.write(`${root}/${path}`, next);
  console.log(description);
  return 0;
}

async function register(ctx: RunContext, o: Options): Promise<number> {
  const [, action, id] = o.words;
  const facts = await readRegister(ctx.root, ctx.config.register);
  const json = o.flags.has("json");
  const find = (want: string): Item => {
    const item = facts.items.find((i) => i.id === want);
    if (!item) throw new Error(`no item ${want}`);
    return item;
  };
  if (!action) {
    // --where takes a selector (packages/lang): hs register --where "facet = defects and pri <= P1".
    const where = one(o, "where");
    const pick = where ? (await import("../../../packages/lang/src/select.ts")).selector(where) : null;
    const { itemFields } = await import("./sprint.ts");
    const items = select(facts.items, {
      state: one(o, "state"),
      kind: one(o, "kind"),
      pri: one(o, "pri"),
      capability: one(o, "capability"),
    }).filter((i) => !pick || pick(itemFields(i, ctx.config.health)));
    if (json) console.log(JSON.stringify({ items, faults: facts.faults }, null, 2));
    else {
      for (const i of items) console.log(itemLine(i));
      console.log(`${items.length} items${facts.faults.length ? ` · ${facts.faults.length} faults (hs verify)` : ""}`);
    }
    return 0;
  }
  if (action === "show") {
    const item = find(id ?? "");
    if (json) console.log(JSON.stringify(item, null, 2));
    else console.log(`${itemLine(item)}\nsource: ${item.source}:${item.line}${item.section ? ` (${item.section})` : ""}`);
    return 0;
  }
  if (action === "add" || action === "set") {
    // One way to change the register: in place, or through the repository's adapter (NS-274).
    const { planChange } = await import("./adapters.ts");
    const { shell } = await import("./execute.ts");
    const change =
      action === "add"
        ? {
            op: "add" as const,
            item: {
              // No --id: the next free one (NS-177); the description names it.
              id: one(o, "id") ?? "",
              what: need(o, "what"),
              kind: one(o, "kind"),
              pri: one(o, "pri"),
              capability: one(o, "capability"),
              section: one(o, "section"),
              source: one(o, "source"),
              initiative: one(o, "initiative"),
              needs: one(o, "needs"),
              owner: one(o, "owner"),
            },
          }
        : { op: "set" as const, id: id ?? "", fields: setFields(o, facts.items) };
    const plan = await planChange(ctx.root, ctx.config, change, (command, env, timeout) => shell(command, ctx.root, env, undefined, undefined, timeout));
    if (change.op === "add") await warnNearby(change.item.what, facts.items);
    if (!o.flags.has("apply")) {
      console.log(`dry run: ${plan.description}`);
      if (plan.adapter) for (const f of plan.files) console.log(`  would write ${f.path}`);
      console.log("re-run with --apply");
      return 0;
    }
    for (const f of plan.files) await Bun.write(`${ctx.root}/${f.path}`, f.next);
    console.log(plan.description);
    return 0;
  }
  throw new Error(`unknown register action ${action}`);
}

/** What `hs register set` changes (NS-190): --duplicate-of closes with the other item named, which must exist. */
function setFields(o: Options, items: Item[]) {
  const dup = one(o, "duplicate-of");
  if (dup && !items.some((i) => i.id === dup)) throw new Error(`--duplicate-of ${dup}: no such item`);
  if (one(o, "reason") && !one(o, "state") && !dup) throw new Error("--reason says why a state changed: give --state too");
  return {
    state: dup ? (one(o, "state") ?? "closed") : one(o, "state"),
    reason: dup ? `duplicate of ${dup}${one(o, "reason") ? `; ${one(o, "reason")}` : ""}` : one(o, "reason"),
    pri: one(o, "pri"),
    capability: one(o, "capability"),
    owner: one(o, "owner"),
    what: one(o, "what"),
  };
}

/** Near-duplicate warnings on stderr (NS-199): the writer merges or rewords; nothing is refused. */
async function warnNearby(text: string, items: Item[]): Promise<void> {
  const { embedderOf, nearby, nearbyLines } = await import("./nearby.ts");
  for (const line of nearbyLines(await nearby(text, items, embedderOf()))) console.error(line);
}

type CheckVerb = "define" | "show" | "run" | "tighten";

/** Per-name verbs on one pin, ratchet or measure. */
async function check(ctx: RunContext, kind: "pin" | "ratchet" | "measure", name: string, o: Options, verb: CheckVerb): Promise<number> {
  const { checkPins, isExistence, takeMeasures, measureRatchets, readBaseline } = await import("./execute.ts");
  const json = o.flags.has("json");
  if (verb === "define") {
    const { planCheckAdd } = await import("./checks.ts");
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
  if (!def) throw new Error(`no ${kind} ${name} in .haystack; define it with \`haystack ${kind} ${name} --command ...\``);
  if (verb === "tighten") {
    if (kind !== "ratchet") throw new Error("only a ratchet has a baseline to tighten");
    const changed = await tightenRatchets(ctx, name);
    console.log(changed[0] ?? `${name}: baseline did not improve`);
    return 0;
  }
  if (verb === "run") {
    const result =
      kind === "pin" ? (await checkPins(ctx, name))[0]! : kind === "ratchet" ? (await measureRatchets(ctx, name))[0]! : (await takeMeasures(ctx, name))[0]!;
    if (json) console.log(JSON.stringify({ kind, ...result }, null, 2));
    else if ("holds" in result) console.log(`${result.holds ? "✓" : "✗"} pin ${name} ${result.holds ? "holds" : "does not hold"}${result.detail.length ? `\n  │ ${result.detail.join("\n  │ ")}` : ""}`);
    else if ("status" in result)
      console.log(`${result.status === "regressed" || result.status === "error" ? "✗" : "✓"} ratchet ${name} ${result.reading ?? "?"} (baseline ${result.baseline ?? "—"}) ${result.status}${result.existence ? " · existence test" : ""}${result.detail ? `\n  ${result.detail}` : ""}`);
    else console.log(`· measure ${name} ${result.value ?? "?"}${result.unit ? ` ${result.unit}` : ""}${result.error ? ` — ${result.error}` : ""}`);
    const failed = "holds" in result ? !result.holds : "status" in result && (result.status === "regressed" || result.status === "error");
    return failed ? 1 : 0;
  }
  const { readings, series, sparkline } = await import("./measure.ts");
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
  console.log(`  last      ${reading}${last ? ` at ${last.revision} ${last.at.slice(0, 16).replace("T", " ")}` : ""}${s.length > 1 ? `  ${sparkline(s.map((x) => x.value))}` : ""}`);
  return 0;
}

async function projectId(root: string): Promise<string> {
  try {
    return (await readNeedleConfig(root)).repository.id;
  } catch {
    return basename(root);
  }
}

/** `hs COMMAND --help`: the lines of the full help about that command. */
function helpFor(command: string): string {
  const lines = HELP.split("\n");
  const out: string[] = [];
  lines.forEach((l, n) => {
    if (new RegExp(`^  (\\S+\\|)*${command}\\b`).test(l)) {
      out.push(l);
      for (let k = n + 1; k < lines.length && /^ {6,}/.test(lines[k]!); k++) out.push(lines[k]!);
    }
  });
  return out.length ? `hs ${command}\n\n${out.join("\n")}` : START;
}

async function main(argv: string[]): Promise<number> {
  // The nearest .haystack; before there is one, the repository's top (where .git is).
  let root = existsSync(join(findRoot(process.cwd(), ".haystack"), ".haystack")) ? findRoot(process.cwd(), ".haystack") : findRoot(process.cwd(), ".git");
  if (argv[0] === "--root") {
    root = argv[1] ?? root;
    argv = argv.slice(2);
  }
  const o = options(argv);
  const [subject = o.flags.has("version") ? "version" : "help", action, name] = o.words;
  if (subject === "help" || o.flags.has("help")) {
    console.log(subject === "help" && action === "all" ? HELP : subject === "help" && action === "ideas" ? IDEAS : o.words.length && subject !== "help" ? helpFor(subject) : START);
    return 0;
  }
  if (subject === "version" || o.flags.has("version")) {
    // The version a repository pins, and the revision it was built from (NS-273).
    const { toolVersion } = await import("./execute.ts");
    const t = toolVersion();
    console.log(`hs ${t.version} (${t.revision})`);
    return 0;
  }
  if (subject === "init") return init(root, o.flags.has("apply"), o.values.get("register") ?? []);
  // A pure run reads no local state and writes none (NS-297): set before anything resolves the state directory.
  // This process only: the checks it starts (bun test, providers) keep their own state as usual.
  if (o.flags.has("pure")) (await import("./state.ts")).setPure(true);
  const ctx = await context(root, o.flags.has("fresh"), o.flags.has("json"));
  const json = o.flags.has("json");

  switch (subject) {
    case "profile":
      console.log(ctx.config.repository?.profile ?? "default");
      return 0;
    case "support":
      if (action === "list") {
        for (const [n, t] of Object.entries(ctx.config.support ?? {})) console.log(`${n}\t${t.description ?? ""}`.trimEnd());
        return 0;
      }
      if (action === "explain" && name) return explain(ctx, name, true);
      break;
    case "capabilities": {
      const all = catalog(ctx.config);
      if (json) console.log(JSON.stringify(all, null, 2));
      else for (const c of all) console.log(`${c.name.padEnd(16)} ${c.permissions.join(",").padEnd(36)} ${c.description}`);
      return 0;
    }
    case "explain":
      if (action) return explain(ctx, action, json);
      break;
    case "run":
      if (action) return runCapability(ctx, action, o);
      break;
    case "ratchets":
      if (o.flags.has("update")) {
        const changed = await tightenRatchets(ctx);
        console.log(changed.length ? changed.join("\n") : "no baseline improved");
        return 0;
      }
      return runCapability(ctx, "ratchets", o);
    case "land": {
      if (!action) throw new Error("usage: hs land LANE... | hs land CHANGE");
      const landing = await import("./land.ts");
      const names = o.words.slice(1);
      // Lanes and branches land here; anything else goes to the repository's own [land] support, if it has one.
      if (!ctx.config.land?.support || names.length > 1 || (await landing.findChange(root, action))) {
        const l = await landing.land(ctx, names, { into: one(o, "into"), strategy: one(o, "strategy"), dryRun: o.flags.has("dry-run") });
        console.log(json ? JSON.stringify(l, null, 2) : landing.renderLanding(l));
        return l.status === "landed" || l.status === "dry-run" ? 0 : 1;
      }
      o.values.set("input", [...(o.values.get("input") ?? []), `change=${action}`]);
      return runCapability(ctx, "land", o, [action!]);
    }
    case "lane": {
      const lanes = await import("./lanes.ts");
      const opts = { trunk: ctx.config.land?.trunk, cloneUnderMb: ctx.config.land?.clone_under_mb };
      const show = (l: { id: string; kind: string; branch: string; path: string }) =>
        console.log(json ? JSON.stringify(l, null, 2) : `${l.id}: ${l.kind} on ${l.branch}\n${l.path}`);
      if (!action || action === "list") {
        const all = await lanes.listLanes(root, opts);
        console.log(json ? JSON.stringify(all, null, 2) : lanes.renderLanes(all));
        return 0;
      }
      if (action === "new" && name) {
        show(await lanes.newLane(root, name, { ...opts, from: one(o, "from"), item: one(o, "item") ?? name, path: one(o, "path") }));
        return 0;
      }
      if (action === "adopt" && name) {
        show(await lanes.adoptLane(root, name, { ...opts, item: one(o, "item"), id: one(o, "id") }));
        return 0;
      }
      if (action === "rm" && name) {
        const l = await lanes.removeLane(root, name, { deleteBranch: o.flags.has("delete-branch"), force: o.flags.has("force") });
        console.log(`removed lane ${l.id}${l.kind === "adopted" ? " (released; the worktree stays)" : ""}${o.flags.has("delete-branch") && l.kind !== "adopted" ? ` and branch ${l.branch}` : ""}`);
        return 0;
      }
      break;
    }
    case "register":
      return register(ctx, o);
    case "wake": {
      // The haystack wakes itself: it takes what the pals asked for (when [pals] intake says it may), then puts its
      // sheets on the shelf, so the backlog they read next shows their nominations. (Due tasks join here: NS-166.)
      if (ctx.config.pals?.intake?.length) {
        const { intake, renderIntake } = await import("./intake.ts");
        const r = await intake(ctx.root, ctx.config, { apply: true });
        if (r.read && !json) console.log(renderIntake(r, true));
      }
      return runCapability(ctx, "publish", o);
    }
    case "publish": {
      if (one(o, "topics")) o.values.set("input", [`topics=${one(o, "topics")}`]);
      return runCapability(ctx, "publish", o);
    }
    case "note": {
      const { addNote } = await import("./notes.ts");
      const text = one(o, "m") ?? o.words.slice(1).filter((w) => w !== "-m").join(" ");
      const { path, note } = await addNote(ctx.root, ctx.config.register ?? {}, text, one(o, "as") ?? userInfo().username);
      console.log(json ? JSON.stringify(note) : `noted in ${path}:${note.line} — triage will turn it into an item`);
      await warnNearby(text, (await readRegister(ctx.root, ctx.config.register)).items);
      return 0;
    }
    case "notes": {
      const { readNotes, planTriage } = await import("./notes.ts");
      if (action === "triage") {
        const id = need(o, "to");
        if (/^[A-Za-z][\w-]*-\d+$/.test(id) && !(await readRegister(ctx.root, ctx.config.register)).items.some((i) => i.id === id)) throw new Error(`no item ${id}`);
        const plan = await planTriage(ctx.root, ctx.config.register ?? {}, need(o, "match"), id);
        for (const n of plan.marked) console.log(`${n.at.slice(0, 10)}  ${n.author.padEnd(12)} ${n.text.slice(0, 90)}  → ${id}`);
        if (!plan.marked.length) console.log("no untriaged note matches");
        else if (o.flags.has("apply")) (await Bun.write(`${ctx.root}/${plan.path}`, plan.next), console.log(`triaged ${plan.marked.length} note(s)`));
        else console.log(`dry run: ${plan.marked.length} note(s); re-run with --apply`);
        return 0;
      }
      const all = await readNotes(ctx.root, ctx.config.register ?? {});
      const shown = o.flags.has("all") ? all : all.filter((n) => !n.triaged);
      if (json) console.log(JSON.stringify(shown, null, 2));
      else if (!shown.length) console.log(all.length ? "every note is triaged" : "no notes yet — haystack note -m \"…\"");
      else for (const n of shown) console.log(`${n.at.slice(0, 10)}  ${n.author.padEnd(12)} ${n.text}${n.triaged ? `  → ${n.triaged}` : ""}`);
      return 0;
    }
    case "handoffs": {
      const { readNotes } = await import("./notes.ts");
      const { frictionReport, renderFriction } = await import("./friction.ts");
      const facts = await readRegister(ctx.root, ctx.config.register);
      const report = frictionReport(await readNotes(ctx.root, ctx.config.register ?? {}), Object.fromEntries(facts.items.map((i) => [i.id, i.kind])));
      if (o.flags.has("count")) console.log(report.handoffs.length);
      else console.log(json ? JSON.stringify(report, null, 2) : renderFriction(report));
      return 0;
    }
    case "lint": {
      const { renderLint } = await import("./lint.ts");
      const { lintFacts } = await import("./execute.ts");
      const r = await lintFacts(ctx);
      console.log(json ? JSON.stringify(r, null, 2) : renderLint(r));
      return r.errors.length || (o.flags.has("strict") && r.warnings.length) ? 1 : 0;
    }
    case "atlas": {
      const { atlasView, renderAtlas } = await import("./atlas.ts");
      const { readAtlas } = await import("./facts.ts");
      const facts = await readRegister(ctx.root, ctx.config.register);
      // Read-only: the accepted provider results, their capabilities and pins, and a word when they are stale (NS-317).
      const read = await readAtlas(ctx.root, ctx.config, facts.items);
      const view = { ...atlasView(read.atlas, facts.items, ctx.config.atlas?.aliases), ...(read.stale ? { stale: read.stale } : {}) };
      console.log(json ? JSON.stringify(view, null, 2) : renderAtlas(view, { items: o.flags.has("items"), open: o.flags.has("open"), depth: one(o, "depth") ? Number(one(o, "depth")) : undefined }));
      return 0;
    }
    case "intake": {
      // What the pals proposed (READY / NOTE / LOOKALIKE in the outbox), taken within Haystack's bounds.
      const { intake, renderIntake } = await import("./intake.ts");
      const r = await intake(ctx.root, ctx.config, { apply: o.flags.has("apply") });
      console.log(json ? JSON.stringify(r, null, 2) : renderIntake(r, o.flags.has("apply")));
      return 0;
    }
    case "nominations": {
      const { readNominations } = await import("./intake.ts");
      const all = [...readNominations(ctx.root)];
      if (json) console.log(JSON.stringify(Object.fromEntries(all), null, 2));
      else if (!all.length) console.log("no nominations this week (pals nominate with READY: ID — why; hs intake --apply takes them)");
      else for (const [id, ns] of all) console.log(`${id.padEnd(8)} ${ns.map((n) => `${n.face ?? ""} ${n.by}`.trim()).join(", ")}${ns[0]!.why ? `: ${ns[0]!.why}` : ""}`);
      return 0;
    }
    case "tidy": {
      const { tidy, renderTidy } = await import("./tidy.ts");
      const facts = await readRegister(ctx.root, ctx.config.register);
      const t = tidy(facts.items);
      console.log(json ? JSON.stringify(t, null, 2) : renderTidy(t, facts.items));
      return 0;
    }
    case "punchlist": {
      const { punchlist, renderPunchlist } = await import("./punchlist.ts");
      const { registerVersions, transitions } = await import("./history.ts");
      const facts = await readRegister(ctx.root, ctx.config.register);
      const history = transitions(await registerVersions(ctx.root, ctx.config.register)).items;
      const list = punchlist(facts.items, {
        kinds: one(o, "kind") ? [one(o, "kind")!] : ctx.config.punchlist?.kinds,
        atlas: (await (await import("./facts.ts")).readAtlas(ctx.root, ctx.config, facts.items)).atlas,
        firstSeen: new Map([...history].map(([id, h]) => [id, h.firstSeen])),
      });
      console.log(json ? JSON.stringify(list, null, 2) : renderPunchlist(list, { why: o.flags.has("why") }));
      return 0;
    }
    case "recon": {
      const { recon } = await import("./recon.ts");
      const r = await recon(ctx.root, one(o, "days") ? Number(one(o, "days")) : undefined);
      if (json) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(`${r.files.tracked} tracked files · ${r.tests.files} test files for ${r.tests.source_files} source files (${r.tests.ratio}) · ${r.markers.todo} TODO · ${r.markers.fixme} FIXME`);
        console.log(`areas      ${r.files.by_area.map((a) => `${a.area} ${a.files}${a.tests ? `/${a.tests}t` : ""}`).join(" · ")}`);
        console.log(`hotspots   ${r.hotspots.map((h) => `${h.path} ×${h.commits}`).join(" · ") || "none"}   (last ${r.window_days}d)`);
        console.log(`largest    ${r.largest.map((l) => `${l.path} ${l.lines}`).join(" · ")}`);
        console.log(`authorship ${r.authorship.commits} commits · ${r.authorship.agent} by agents${Object.keys(r.authorship.agents).length ? ` (${Object.entries(r.authorship.agents).map(([a, n]) => `${a} ${n}`).join(", ")})` : ""} · ${r.authorship.human} other`);
      }
      return 0;
    }
    case "stats": {
      const { stats, render } = await import("./stats.ts");
      const { projectHealth, healthLine } = await import("./health.ts");
      const s = await stats(ctx, { windowDays: one(o, "days") ? Number(one(o, "days")) : undefined });
      const { phase } = await import("./phase.ts");
      const { items: _, ...health } = await phase("reading health: pins, notes, cold reports", () => projectHealth(ctx.root, ctx.config));
      if (json) console.log(JSON.stringify({ ...s, health }, null, 2));
      else {
        const lines = render(s).split("\n");
        // The meter goes under the title: the first thing to know is how the project is.
        lines.splice(1, 0, `  health     ${healthLine(health)} — hs health`);
        // And the sprint, if one runs: how far each stream has got.
        const S = await import("./sprint.ts");
        const sp = S.currentSprint(ctx.root, ctx.config);
        if (sp) {
          const facts = await readRegister(ctx.root, ctx.config.register);
          const prog = S.progress(sp, facts.items);
          lines.splice(2, 0, `  sprint     ${sp.id} to ${sp.end} · ${prog.map((p) => `${p.stream} ${p.done}/${p.total}`).join(" · ")} — hs sprint`);
        }
        console.log(lines.join("\n"));
      }
      return 0;
    }
    case "boundaries":
    case "boundary": {
      // The architecture as a check (boundaries.ts): which imports cross a line, and which files knot together.
      const { checkBoundary, renderBoundary, updateBaseline } = await import("./boundaries.ts");
      const all = Object.entries(ctx.config.boundary ?? {}).filter(([n]) => !action || n === action);
      if (!all.length) {
        console.log(action ? `no boundary ${action} (.haystack [boundary.${action}])` : "no boundaries declared: add [boundary.NAME] modules = {…} allow = {…} to .haystack (docs/ontology.md#boundaries)");
        return action ? 2 : 0;
      }
      let code = 0;
      const results = [];
      for (const [n, b] of all) {
        const r = await checkBoundary(ctx.root, n, b);
        if (o.flags.has("update") || o.flags.has("adopt")) {
          const next = updateBaseline(ctx.root, b, r, o.flags.has("adopt"));
          console.error(`${n}: baseline now ${next.violations.length} known violation(s), knot ${next.knot} → ${b.baseline}`);
        }
        if (r.status === "regressed" && !o.flags.has("adopt")) code = 1;
        results.push(r);
        if (!json) console.log(renderBoundary(r, { all: o.flags.has("all") }));
      }
      if (json) console.log(JSON.stringify(results, null, 2));
      return code;
    }
    case "sprint":
    case "sprints":
    case "streams": {
      // Work streams and sprints (sprint.ts): the register by stream, a sprint by severity × prevalence.
      const S = await import("./sprint.ts");
      const { readNotes } = await import("./notes.ts");
      const { tidy } = await import("./tidy.ts");
      const { readNominations } = await import("./intake.ts");
      const facts = await readRegister(ctx.root, ctx.config.register);
      const streams = S.streamsOf(ctx.config);
      if (!streams.length) throw new Error('no streams: add [stream.NAME] where = "capability in (…)" to .haystack');
      const which = S.streamOf(streams, ctx.config.health);
      if (subject === "streams" || action === "streams") {
        const open = facts.items.filter((i) => i.state !== "closed" && i.kind !== "initiative");
        const out = streams.map((s) => ({ ...s, open: open.filter((i) => which(i) === s.name).length }));
        const unsorted = open.filter((i) => which(i) === S.UNSORTED);
        if (json) console.log(JSON.stringify({ streams: out, unsorted: unsorted.map((i) => i.id) }, null, 2));
        else {
          for (const s of out) console.log(`${s.name.padEnd(14)} ${String(s.open).padStart(3)} open  ${s.about ?? ""}\n${" ".repeat(19)}where ${s.where}`);
          if (unsorted.length) console.log(`${S.UNSORTED.padEnd(14)} ${String(unsorted.length).padStart(3)} open  ${unsorted.slice(0, 12).map((i) => i.id).join(" ")}${unsorted.length > 12 ? " …" : ""}`);
        }
        return 0;
      }
      if (action === "plan") {
        const lookalikes = new Map<string, number>();
        for (const l of tidy(facts.items).lookalikes) for (const id of [l.a, l.b]) lookalikes.set(id, (lookalikes.get(id) ?? 0) + 1);
        const notes = (await readNotes(ctx.root, ctx.config.register ?? {})).filter((n) => !n.triaged).map((n) => n.text);
        const picks = S.rank(facts.items, streams, { lookalikes, notes, nominations: readNominations(ctx.root) }, ctx.config.health);
        const only = one(o, "stream");
        const sprint = S.planSprint(only ? picks.filter((p) => p.stream === only) : picks, streams, Number(one(o, "size") ?? 6));
        if (json) return console.log(JSON.stringify(Object.fromEntries(sprint), null, 2)), 0;
        const text = S.renderSprintFile("S-?", new Date(), ctx.config, streams, sprint);
        if (o.flags.has("apply")) {
          const path = S.writeSprint(ctx.root, ctx.config, text);
          console.log(`wrote ${path}: ${[...sprint.values()].flat().length} items in ${sprint.size} streams. Edit it freely; hs reads the ids.`);
        } else console.log(`${text}\n(dry run: --apply writes it to ${S.sprintDir(ctx.config)}/)`);
        return 0;
      }
      if (action === "cycle") {
        // The ceremony: get to stable, close and freeze the running sprint with a review, tag it, plan the next
        // with what carries over first. A dry run unless --apply.
        const closing = S.currentSprint(ctx.root, ctx.config) ?? S.readSprints(ctx.root, ctx.config).filter((x) => !x.closed).at(-1);
        if (!closing) throw new Error("no sprint to cycle: hs sprint plan --apply starts one");
        const { verify } = await import("./execute.ts");
        const v = await verify(ctx);
        const stable = !v.failures.length;
        const lookalikes = new Map<string, number>();
        for (const l of tidy(facts.items).lookalikes) for (const id of [l.a, l.b]) lookalikes.set(id, (lookalikes.get(id) ?? 0) + 1);
        const notes = (await readNotes(ctx.root, ctx.config.register ?? {})).filter((n) => !n.triaged).map((n) => n.text);
        const picks = S.rank(facts.items, streams, { lookalikes, notes, nominations: readNominations(ctx.root) }, ctx.config.health);
        const c = S.cycle(closing, facts.items, picks, streams, ctx.config, { size: Number(one(o, "size") ?? 6) });
        if (json) return console.log(JSON.stringify({ stable, failures: v.failures, done: c.done, carried: c.carried, dropped: c.dropped, next: c.next.id }, null, 2)), 0;
        console.log(`CYCLE ${closing.id} → ${c.next.id}`);
        console.log(`  stable     ${stable ? "✓ verify passes" : `✗ verify fails (${v.failures.length}): ${v.failures[0]}`}`);
        console.log(`  done       ${c.done.length} of ${closing.streams.flatMap((x) => x.ids).length}: ${c.done.join(" ") || "nothing"}`);
        console.log(`  carried    ${c.carried.join(" ") || "nothing"}`);
        if (c.dropped.length) console.log(`  left       ${c.dropped.map((d) => `${d.id} (${d.why})`).join(", ")}`);
        console.log(`  next       ${c.next.id}: ${[...c.next.sprint.entries()].map(([k, v]) => `${k} ${v.length}`).join(" · ")}`);
        if (!o.flags.has("apply")) return console.log("\n(dry run: --apply freezes the sprint with its review, tags it, and writes the next)"), 0;
        if (!stable && !o.flags.has("force")) throw new Error("get to stable first: verify must pass before a sprint closes (--force closes it anyway)");
        const { appendFileSync } = await import("node:fs");
        appendFileSync(join(ctx.root, closing.path), c.review);
        const tag = Bun.spawnSync(["git", "tag", `sprint/${closing.id}`], { cwd: ctx.root });
        const path = S.writeSprint(ctx.root, ctx.config, c.next.text);
        console.log(`\nfroze ${closing.path} with its review${tag.exitCode === 0 ? `, tagged sprint/${closing.id}` : " (not tagged: " + tag.stderr.toString().trim() + ")"}, wrote ${path}`);
        return 0;
      }
      const sp = S.currentSprint(ctx.root, ctx.config);
      if (!sp) {
        console.log("no sprint running: hs sprint plan shows one, --apply starts it");
        return 0;
      }
      const prog = S.progress(sp, facts.items);
      if (json) console.log(JSON.stringify({ ...sp, progress: prog }, null, 2));
      else {
        const { meter } = await import("./health.ts");
        console.log(`SPRINT ${sp.id}  ${sp.start} → ${sp.end}  (${sp.path})`);
        for (const p of prog) console.log(`  ${p.stream.padEnd(14)} ${meter(p.total ? (100 * p.done) / p.total : 0)} ${p.done}/${p.total}  ${p.open.join(" ")}`);
      }
      return 0;
    }
    case "kanban":
    case "board": {
      // The register as a board (kanban.ts): columns by state, or --by owner|initiative|stream|kind; --sprint for the sprint's.
      const { board, renderBoard } = await import("./kanban.ts");
      const facts = await readRegister(ctx.root, ctx.config.register);
      const by = (one(o, "by") ?? "state") as import("./kanban.ts").By;
      if (!["state", "owner", "initiative", "stream", "kind"].includes(by)) throw new Error("--by is state, owner, initiative, stream or kind");
      const S = await import("./sprint.ts");
      const streams = S.streamsOf(ctx.config);
      const sp = o.flags.has("sprint") ? S.currentSprint(ctx.root, ctx.config) : undefined;
      if (o.flags.has("sprint") && !sp) throw new Error("no sprint running (hs sprint plan --apply)");
      const cols = board(facts.items, { by, streamOf: streams.length ? S.streamOf(streams, ctx.config.health) : undefined, sprint: sp ? new Set(sp.streams.flatMap((x) => x.ids)) : undefined });
      if (json) console.log(JSON.stringify(cols.map((c) => ({ title: c.title, cards: c.cards.map((i) => ({ id: i.id, what: i.what, state: i.state, pri: i.pri })) })), null, 2));
      else console.log(`${sp ? `SPRINT ${sp.id}\n\n` : ""}${renderBoard(cols, { width: Math.min(process.stdout.columns || 110, 140), by, color: !!process.stdout.isTTY && !process.env.NO_COLOR, limit: Number(one(o, "limit") ?? 12) })}`);
      return 0;
    }
    case "doctor": {
      // The health manager (doctor.ts): checks on this Haystack and the project; a question gets an answer from them.
      const { consult, examine, mindOf, renderFindings } = await import("./doctor.ts");
      const { renderHealthColor, renderHealth } = await import("./health.ts");
      const { findings, health } = await examine(ctx);
      const question = o.words.slice(1).join(" ").trim();
      if (json) return console.log(JSON.stringify({ findings, health }, null, 2)), findings.some((f) => f.verdict === "fail") ? 1 : 0;
      const color = !!process.stdout.isTTY && !process.env.NO_COLOR;
      if (!question) console.log(color ? renderHealthColor(health, basename(ctx.root)) : renderHealth(health, basename(ctx.root)));
      console.log(`\n${renderFindings(findings, color)}`);
      if (question) {
        const mind = mindOf(ctx.config);
        try {
          console.log(`\n  🩺 ${(await consult(question, findings, health, mind)).split("\n").join("\n     ")}`);
        } catch (e) {
          console.log(`\n  🩺 I can't think just now (${(e as Error).message}); the findings above are what I know. [doctor] endpoint and model in .haystack choose my mind.`);
        }
      }
      return findings.some((f) => f.verdict === "fail") ? 1 : 0;
    }
    case "tutor": {
      const { lessons, renderLessons } = await import("./tutor.ts");
      const ls = await lessons(ctx);
      console.log(json ? JSON.stringify(ls, null, 2) : renderLessons(ls, action === "all"));
      return 0;
    }
    case "guru": {
      // The project lead (guru.ts): critical paths for free; --sketch asks a frontier model for a plan over them.
      const { criticalPaths, renderPaths, sketch } = await import("./guru.ts");
      const facts = await readRegister(ctx.root, ctx.config.register);
      const paths = criticalPaths(facts.items, Number(one(o, "limit") ?? 5));
      if (json && !o.flags.has("sketch")) return console.log(JSON.stringify(paths, null, 2)), 0;
      if (!o.flags.has("sketch")) return console.log(renderPaths(paths)), 0;
      const { projectHealth } = await import("./health.ts");
      const { plan } = await import("./plan.ts");
      const { readNominations } = await import("./intake.ts");
      const S = await import("./sprint.ts");
      const { items: _, ...health } = await projectHealth(ctx.root, ctx.config);
      const sp = S.currentSprint(ctx.root, ctx.config);
      const next = plan(facts.items, undefined, readNominations(ctx.root), S.sprintLift(ctx.root, ctx.config)).next.slice(0, 8).map((c) => ({ id: c.item.id, what: c.item.what, for: c.for, reasons: c.reasons }));
      console.log(renderPaths(paths));
      let text: string;
      try {
        text = await sketch({ project: basename(ctx.root), paths, health, sprint: sp && { id: sp.id, progress: S.progress(sp, facts.items) }, next, ask: o.words.slice(1).join(" ") || undefined }, { model: one(o, "model") });
      } catch (e) {
        const m = (e as Error).message;
        console.log(`\nSKETCH  not available: ${/authentication|api key|credentials/i.test(m) ? "no Claude credentials here (ANTHROPIC_API_KEY, or ant auth login)" : m}. The paths above need no model.`);
        return 0;
      }
      console.log(`\nSKETCH  inference by ${one(o, "model") ?? "claude-opus-5-5"}: read it, then file what you agree with\n\n${text}`);
      return 0;
    }
    case "ideas":
    case "concepts":
      console.log(IDEAS);
      return 0;
    case "health": {
      const { projectHealth, renderHealth } = await import("./health.ts");
      const { items: _, ...h } = await projectHealth(ctx.root, ctx.config);
      const { renderHealthColor } = await import("./health.ts");
      // Each reading is kept (one per revision), so the meter has a trend.
      const { readings, recordReading, series } = await import("./measure.ts");
      if (h.word !== "unknown") recordReading(ctx.root, { kind: "measure", name: "health", at: new Date().toISOString(), revision: ctx.revision, value: h.score, cached: false });
      const trend = series(readings(ctx.root, { kind: "measure", name: "health" }), 16).map((x) => x.value);
      const color = process.stdout.isTTY && !process.env.NO_COLOR;
      console.log(
        json
          ? JSON.stringify({ ...h, trend }, null, 2)
          : color
            ? renderHealthColor(h, basename(ctx.root), { trend, explain: o.flags.has("explain"), width: process.stdout.columns })
            : `${renderHealth(h, basename(ctx.root))}\n\n  defects: defect and friction items by priority · features: delivered, and proven by pins · debt: debt items, slipped ratchets, untriaged notes · cold: newcomer journeys`,
      );
      return 0;
    }
    case "fleet": {
      // The repositories you look after, side by side, read-only: health and what is next (fleet.ts).
      const { addToFleet, fleetNext, fleetOf, fleetView, removeFromFleet, renderFleet } = await import("./fleet.ts");
      const focus = one(o, "focus") as import("./health.ts").Facet | undefined;
      if (focus && !["defects", "features", "debt"].includes(focus)) throw new Error("--focus is defects, features or debt");
      if (action === "add") {
        const e = addToFleet(name ?? need(o, "path"), one(o, "name"));
        console.log(`added ${e.name} (${e.path}) to your fleet`);
        return 0;
      }
      if (action === "remove") {
        console.log(removeFromFleet(name ?? need(o, "name")) ? `removed ${name}` : `no ${name} in your fleet`);
        return 0;
      }
      const view = await fleetView(fleetOf(ctx.root, ctx.config), { focus, per: action === "next" ? 10 : 3 });
      if (action === "next") {
        const next = fleetNext(view, Number(one(o, "limit") ?? 10));
        if (json) console.log(JSON.stringify(next, null, 2));
        else for (const n of next) console.log(`${n.project.padEnd(14)} ${n.id.padEnd(8)} ${n.pri.padEnd(3)} ${(n.facet ?? "-").padEnd(8)} ${n.for.padEnd(5)} ${n.what.slice(0, 80)}`);
        return 0;
      }
      console.log(json ? JSON.stringify(view, null, 2) : renderFleet(view, { focus }));
      return 0;
    }
    case "measure": {
      if (action === "add" && name) return check(ctx, "measure", name, o, "define");
      if (action) {
        const { sectionOf } = await import("./checks.ts");
        return check(ctx, sectionOf(ctx.config, action) ?? "measure", action, o, one(o, "command") ? "define" : "run");
      }
      if (json) return runCapability(ctx, "measure", o);
      const { checkPins, measureRatchets, takeMeasures } = await import("./execute.ts");
      const { readings, series, sparkline } = await import("./measure.ts");
      const trend = (kind: "ratchet" | "measure", name: string) => {
        const s = series(readings(ctx.root, { kind, name }));
        return s.length > 1 ? `${sparkline(s.map((x) => x.value))} over ${s.length} revisions` : "";
      };
      const tag = (hit?: boolean) => (hit ? " (cached)" : "");
      const pins = await checkPins(ctx);
      for (const p of pins) console.log(`${p.holds ? "✓" : "✗"} pin      ${p.name.padEnd(16)} ${p.holds ? "holds" : "does not hold"}${tag(p.cached)}`);
      const ratchets = await measureRatchets(ctx);
      for (const r of ratchets)
        console.log(`${r.status === "regressed" || r.status === "error" ? "✗" : "✓"} ratchet  ${r.name.padEnd(16)} ${String(r.reading ?? "?").padStart(6)} ${r.compare.includes("non-decreasing") || r.compare.includes("nondecreasing") ? "≥" : "≤"} ${String(r.baseline ?? "—").padEnd(6)} ${r.status.padEnd(11)} ${r.existence ? "existence " : ""}${trend("ratchet", r.name)}${tag(r.cached)}`);
      const measures = await takeMeasures(ctx);
      for (const m of measures) {
        const delta = m.value !== undefined && m.previous !== undefined && m.value !== m.previous ? ` (${m.value > m.previous ? "+" : ""}${+(m.value - m.previous).toFixed(3)})` : "";
        console.log(`· measure  ${m.name.padEnd(16)} ${String(m.value ?? "?").padStart(6)} ${(m.unit ?? "").padEnd(8)}${delta.padEnd(10)} ${m.error ?? trend("measure", m.name)}${tag(m.cached)}`);
      }
      if (!pins.length && !ratchets.length && !measures.length) console.log("no pins, ratchets or measures; add one with `hs measure add NAME --command ...`");
      const bad = !pins.every((p) => p.holds) || ratchets.some((r) => r.status === "regressed" || r.status === "error");
      return bad ? 1 : 0;
    }
    case "attention": {
      // NS-322: one feed, by rules; the steward, needle and the pals read the same answer.
      const { gatherAttention, renderAttention } = await import("./attention.ts");
      const a = await gatherAttention(ctx);
      console.log(json ? JSON.stringify(a, null, 2) : renderAttention(a));
      return 0;
    }
    case "assess": {
      // NS-321: four questions about a change, in plain words; --run runs only the proofs that matter.
      const { gather, renderAssessment } = await import("./assess.ts");
      const a = await gather(ctx, { base: one(o, "base"), run: o.flags.has("run") });
      console.log(json ? JSON.stringify(a, null, 2) : renderAssessment(a));
      return a.affected.some((x) => x.state === "failed") ? 1 : 0;
    }
    case "state": {
      // NS-297: every local store, its class, schema and size; and anything no store declares.
      const st = await import("./state.ts");
      const inv = st.inventory(ctx.root);
      console.log(json ? JSON.stringify(inv, null, 2) : st.renderInventory(inv));
      return 0;
    }
    case "upkeep": {
      // NS-306: the maintenance Haystack itself costs, from history already there.
      const U = await import("./upkeep.ts");
      const u = U.upkeep(ctx.root, ctx.config, one(o, "days") ? Number(one(o, "days")) : 90);
      const n = one(o, "number"); // one reading, for a [measure.*]
      const numbers: Record<string, number> = { "haystack-only": u.haystackOnly.share, "pin-churn": u.pinChurn.count, "false-failures": u.gate.falseFailures };
      if (n && !(n in numbers)) throw new Error(`--number is ${Object.keys(numbers).join(", ")}`);
      console.log(n ? numbers[n] : json ? JSON.stringify(u, null, 2) : U.renderUpkeep(u));
      return 0;
    }
    case "offboard": {
      // NS-306: leaving is a command too. Only the working tree changes; committing is the person's.
      const U = await import("./upkeep.ts");
      const plan = U.offboardPlan(ctx.root, ctx.config);
      const apply = o.flags.has("apply");
      if (apply) U.offboard(ctx.root, plan);
      console.log(json ? JSON.stringify(plan, null, 2) : U.renderOffboard(plan, apply));
      return 0;
    }
    case "shadow": {
      // NS-323: observe without changing anything; the report proposes the smallest first gate.
      const sh = await import("./shadow.ts");
      if (action === "report") {
        const r = sh.shadowReport(sh.shadowObservations(ctx.root), new Date(), one(o, "days") ? Number(one(o, "days")) : 7);
        if (o.flags.has("apply")) {
          if (!r.observations) return console.log(sh.renderShadow(r)), 1;
          const { discover, propose } = await import("./init.ts");
          const next = sh.proposedConfig(propose(await discover(ctx.root)), r.gate);
          if (await Bun.file(`${ctx.root}/.haystack`).exists()) return console.log("a .haystack is already here: hs shadow report --json shows the proposed gate to merge by hand"), 1;
          return patchFile(ctx.root, ".haystack", next, `wrote .haystack with the first gate: ${r.gate.requires.join(" + ") || "nothing yet"}`, true);
        }
        console.log(json ? JSON.stringify(r, null, 2) : sh.renderShadow(r));
        return 0;
      }
      const configured = await Bun.file(`${ctx.root}/.haystack`).exists();
      const obs = await sh.observe(ctx, { run: o.flags.has("run"), configured });
      sh.recordShadow(ctx.root, obs);
      if (json) return console.log(JSON.stringify(obs, null, 2)), 0;
      console.log(`observed ${obs.revision}: ${obs.findings.length} finding${obs.findings.length === 1 ? "" : "s"}, ${obs.unread.length} unread${obs.checks.length ? `, ${obs.checks.map((c) => `${c.name} ${c.passed ? "✓" : "✗"} ${c.seconds}s`).join(", ")}` : ""}`);
      console.log(`kept in ${sh.shadowPath(ctx.root)}; nothing in this repository changed. hs shadow report says what the window shows.`);
      return 0;
    }
    case "ci": {
      const ci = await import("./ci.ts");
      if (o.flags.has("workflow")) {
        const hs = (await Bun.file(`${root}/bin/hs`).exists()) ? "bun bin/hs" : "bunx hs";
        if (!o.flags.has("apply")) {
          console.log(`${ci.workflow(hs, (await import("./version.ts")).pinnable())}\n# dry run: re-run with --apply to write .github/workflows/haystack.yml`);
          return 0;
        }
        return patchFile(root,".github/workflows/haystack.yml", ci.workflow(hs, (await import("./version.ts")).pinnable()), "wrote .github/workflows/haystack.yml", o.flags.has("apply"));
      }
      const { readAtlas } = await import("./facts.ts");
      const { checkAtlasPins } = await import("./pins.ts");
      const { measureRatchets } = await import("./execute.ts");
      const { asPins } = await import("./providers.ts");
      const base = ci.mergeBase(root, one(o, "base") ?? process.env.HAYSTACK_CI_BASE ?? "origin/main");
      const changed = ci.changedFiles(root, base);
      const items = (await readRegister(root, ctx.config.register)).items;
      // Provided pins count too (NS-317, once NS-311): touched by the proof locations their manifests name.
      const read = await readAtlas(root, ctx.config, items);
      const atlas = read.atlas;
      const atlasChanged = !!ctx.config.atlas?.source && changed.includes(ctx.config.atlas.source);
      const report = {
        base,
        changed,
        pins: ci.touchedPins(atlas, [...(await checkAtlasPins(root, atlas)), ...asPins(read.providers)], changed, atlasChanged),
        ratchets: await measureRatchets(ctx),
        items: ci.registerChanges(ci.registerAt(root, ctx.config.register ?? {}, base), items, ci.commitMessages(root, base)),
        unclaimed: (await (await import("./assess.ts")).gather(ctx, { base })).unclaimed,
      };
      console.log(json ? JSON.stringify(report, null, 2) : ci.renderComment(report));
      return ci.failed(report) ? 1 : 0;
    }
    case "trend": {
      if (!action) break;
      const { readings, series, sparkline } = await import("./measure.ts");
      const s = series(readings(ctx.root, { name: action }).filter((r) => r.kind !== "pin"), 30);
      if (!s.length) {
        console.log(`no readings for ${action} yet — run hs measure`);
        return 0;
      }
      if (json) console.log(JSON.stringify(s, null, 2));
      else {
        console.log(`${action}  ${sparkline(s.map((x) => x.value))}  min ${Math.min(...s.map((x) => x.value))} · max ${Math.max(...s.map((x) => x.value))} · now ${s.at(-1)!.value}`);
        for (const x of s.slice(-10)) console.log(`  ${x.revision.padEnd(16)} ${String(x.value).padStart(8)}  ${x.at.slice(0, 16).replace("T", " ")}`);
      }
      return 0;
    }
    case "pins":
      if (o.flags.has("run")) o.values.set("input", [...(o.values.get("input") ?? []), "run=true"]);
      return runCapability(ctx, "pins", o);
    case "pin":
    case "ratchet":
    case "metric": {
      const kind = subject === "metric" ? "measure" : subject;
      if (action === "add" && name) return check(ctx, kind, name, o, "define");
      if (!action) break;
      const verb = one(o, "command") ? "define" : o.flags.has("update") ? "tighten" : o.flags.has("run") ? "run" : "show";
      return check(ctx, kind, action, o, verb);
    }
    case "agents":
      for (const [n, p] of Object.entries(ctx.config.agent ?? {}))
        console.log(`${n.padEnd(10)} ${p.command[0]!.padEnd(8)} gates: ${(p.gates ?? []).join(", ") || "none"} · ${p.description ?? ""}`);
      return 0;
    case "agent": {
      if (action !== "run") break;
      const { agentRun } = await import("./actor.ts");
      const r = await agentRun(ctx, { lane: need(o, "lane"), profile: one(o, "profile"), goal: one(o, "goal") }, {
        emit: (e) => console.error(`${e.kind} ${e.message ?? ""}`),
        cancelled: () => false,
      });
      const out = r.outputs as { lane?: { branch: string; head: string; commits: number }; gates?: { name: string; status: string }[]; reason?: string };
      console.log(json ? JSON.stringify(r, null, 2) : [
        `agent run ${r.status}${out.reason ? `: ${out.reason}` : ""}`,
        out.lane && `${out.lane.commits} commit(s) on ${out.lane.branch} at ${out.lane.head.slice(0, 9)}`,
        ...(out.gates ?? []).map((g) => `gate ${g.name} ${g.status}`),
      ].filter(Boolean).join("\n"));
      return r.status === "passed" ? 0 : 1;
    }
    case "work": {
      const { work, renderWork } = await import("./work.ts");
      const num = (k: string) => (one(o, k) === undefined ? undefined : Number(one(o, k)));
      const w = await work(ctx, { item: action, profile: one(o, "profile"), attempts: num("attempts"), budget: num("budget") }, {
        emit: (e) => console.error(`${e.kind} ${e.message ?? ""}`),
        cancelled: () => false,
      });
      console.log(json ? JSON.stringify(w, null, 2) : renderWork(w));
      return w.status === "escalated" ? 1 : 0;
    }
    case "cold": {
      // Cold tests (cold.ts): a newcomer agent in a fresh copy, judged against criteria; reports in docs/cold.
      const C = await import("./cold.ts");
      const regimes = C.regimesOf(ctx.config);
      const bar = Number(one(o, "bar") ?? 0.8);
      if (action === "add") {
        if (!name) throw new Error('hs cold add NAME --prompt "…" --criteria "file .haystack" --criteria "judge: …" [--fixture PATH] [--profile local] [--apply]');
        const criteria = o.values.get("criteria") ?? [];
        if (!criteria.length) throw new Error('at least one --criteria: "file PATH", "contains PATH TEXT", "hs ARGS" or "judge: QUESTION"');
        const q = (v: string) => JSON.stringify(v);
        const block = [
          "",
          `[cold.${name}]`,
          ...(one(o, "about") ? [`about = ${q(one(o, "about")!)}`] : []),
          ...(one(o, "fixture") ? [`fixture = ${q(one(o, "fixture")!)}`] : []),
          `profile = ${q(one(o, "profile") ?? "local")}`,
          `prompt = ${q(need(o, "prompt"))}`,
          `criteria = [`,
          ...criteria.map((c) => `  ${q(c)},`),
          `]`,
          "",
        ].join("\n");
        if (!o.flags.has("apply")) return console.log(`${block}\n(dry run: --apply adds it to .haystack)`), 0;
        const { appendFileSync } = await import("node:fs");
        appendFileSync(join(ctx.root, ".haystack"), block);
        console.log(`added cold regime ${name} to .haystack · hs cold run ${name}`);
        return 0;
      }
      if (action === "run") {
        const pick = o.flags.has("all") ? regimes : regimes.filter((r) => r.name === name);
        if (!pick.length) throw new Error(name ? `no cold regime ${name} (hs cold)` : "hs cold run NAME, or --all");
        const { mindOf } = await import("./doctor.ts");
        for (const r of pick) {
          console.error(`🧊 ${r.name}: a newcomer (${r.profile ?? "local"}) in a fresh copy of ${r.fixture ?? "this repository"}…`);
          const { report, path } = await C.runCold(ctx, r, { mind: mindOf(ctx.config) });
          if (json) console.log(JSON.stringify(report, null, 2));
          else {
            const judged = C.judgedScore(report);
            console.log(`\n🧊 ${r.name}  ${Math.round(C.gateScore(report) * 100)}%${judged !== undefined ? ` · judges ${Math.round(judged * 100)}% (advisory)` : ""}  in ${report.minutes} min  → ${path}`);
            for (const c of report.criteria) console.log(`  ${c.value === 1 ? "✓" : c.value === 0 ? "✗" : "~"} ${c.criterion}  ${c.why}`);
            console.log(`\n  what it did: ${report.commands.slice(0, 8).join(" · ") || "nothing"}`);
            console.log(`  what it said: ${report.said.split("\n").slice(0, 4).join(" ").slice(0, 300)}`);
          }
        }
        return 0;
      }
      const reports = C.readReports(ctx.root, ctx.config);
      if (action === "report") {
        const last = reports.filter((r) => r.regime === name).at(-1);
        if (!last) throw new Error(`no reports for ${name ?? "?"} (hs cold run ${name ?? "NAME"})`);
        console.log(JSON.stringify(last, null, 2));
        return 0;
      }
      if (json) return console.log(JSON.stringify(regimes.map((r) => ({ ...r, standing: C.standing(r.name, reports, bar) })), null, 2)), 0;
      if (!regimes.length) return console.log('no cold regimes yet: hs cold add NAME --prompt "…" --criteria "…" --apply (docs/haystack/cold.md)'), 0;
      console.log(`COLD TESTS  bar ${bar} · a regime passes when 2 of its last 3 runs reach the bar and all 3 are within ${C.WINDOW_DAYS} days\n`);
      for (const r of regimes) {
        const st = C.standing(r.name, reports, bar);
        const runs = st.last.map((x) => `${Math.round(C.gateScore(x) * 100)}%`).join(" ");
        const advisory = C.advisoryOnly(r);
        console.log(`  ${advisory ? "~" : st.passes ? "✓" : "·"} ${r.name.padEnd(20)} ${runs.padEnd(14)} ${advisory ? "advisory: judged by a model only, so not a gate (NS-305)" : st.why}`);
        if (r.about) console.log(`    ${r.about}`);
      }
      return 0;
    }
    case "baselines": {
      // Held numbers the repository already checks in (the gists: every JSON baseline, ratchet and census file is
      // bronze evidence), read whether or not hs gates on them; each says whether a [ratchet.*] names it.
      const { discover } = await import("./init.ts");
      const d = await discover(ctx.root);
      const named = new Set([...Object.values(ctx.config.ratchet ?? {}), ...Object.values(ctx.config.boundary ?? {})].map((r) => r.baseline).filter(Boolean));
      const numbers = (v: unknown, at = ""): [string, number][] =>
        typeof v === "number" ? [[at || "value", v]] : v && typeof v === "object" ? Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => numbers(x, at ? `${at}.${k}` : k)) : [];
      const rows = [];
      for (const path of d.baselines) {
        let held: [string, number][] = [];
        let valid = true;
        try {
          held = numbers(await Bun.file(join(ctx.root, path)).json());
        } catch {
          valid = false;
        }
        rows.push({ path, valid, gated: named.has(path), held });
      }
      if (json) return console.log(JSON.stringify(rows, null, 2)), 0;
      if (!rows.length) return console.log("no baseline, ratchet or census files found (**/*{baseline,ratchet,census}*.json)"), 0;
      for (const r of rows)
        console.log(`${r.valid ? (r.gated ? "✓" : "·") : "✗"} ${r.path}${r.valid ? `  ${r.held.slice(0, 4).map(([k, v]) => `${k} ${v}`).join(" · ")}${r.held.length > 4 ? ` · +${r.held.length - 4} more` : ""}` : "  not valid JSON"}${r.gated ? "  (a ratchet gates it)" : ""}`);
      console.log("\n✓ gated by a [ratchet.*] · held but not gated: hs ratchet add NAME --command CMD --apply adopts one");
      return rows.every((r) => r.valid) ? 0 : 1;
    }
    case "validate": {
      // Dynamic truth (the gists): run the proofs one item, capability or aspect claims, and record the results,
      // which the next quasi-static hs verify reads back. hs validate NS-12 · hs validate pins · hs validate I · all.
      if (!action) throw new Error("hs validate ITEM|CAPABILITY|ASPECT|all");
      const { pinsFor, runAtlasPins } = await import("./pins.ts");
      const facts = await readRegister(ctx.root, ctx.config.register);
      const atlas = (await (await import("./facts.ts")).readAtlas(ctx.root, ctx.config, facts.items)).atlas;
      const only = pinsFor(atlas, action, facts.items);
      if (typeof only === "string") throw new Error(only);
      const results = await runAtlasPins(ctx.root, atlas, ctx.revision, only, (ctx.config as { pins?: { quarantine?: string } }).pins?.quarantine);
      if (json) console.log(JSON.stringify(results, null, 2));
      else {
        if (!results.length) console.log(`no pins claim anything about ${action}: write one under its capability in the atlas`);
        for (const r of results) console.log(`${r.holds ? "✓" : "✗"} ${r.name}${r.holds ? "" : `  ${r.detail.join("; ")}`}`);
        if (results.length) console.log(`\n${results.filter((r) => r.holds).length} of ${results.length} claim(s) about ${action} hold · recorded for hs verify`);
      }
      return results.every((r) => r.holds) ? 0 : 1;
    }
    case "burnzone": {
      // What an agent may work with nobody watching, and what keeps the rest out (warden.ts).
      const W = await import("./warden.ts");
      const z = await W.burnzone(ctx);
      const where = one(o, "where");
      if (where) {
        const { selector } = await import("../../../packages/lang/src/select.ts");
        const { itemFields } = await import("./sprint.ts");
        const pick = selector(where);
        const { items } = await readRegister(ctx.root, ctx.config.register);
        const ok = new Set(items.filter((i) => pick(itemFields(i, ctx.config.health))).map((i) => i.id));
        z.in = z.in.filter((b) => ok.has(b.id));
        z.near = z.near.filter((n) => ok.has(n.id));
      }
      console.log(json ? JSON.stringify(z, null, 2) : W.renderBurnzone(z, o.flags.has("all")));
      return 0;
    }
    case "warden": {
      // The fire warden (warden.ts): one round of what to do next; --apply runs the first safe steps with hs itself.
      const W = await import("./warden.ts");
      const r = await W.round(ctx, { per: one(o, "per") ? Number(one(o, "per")) : undefined, profile: one(o, "profile") });
      if (json) console.log(JSON.stringify(r, null, 2));
      else console.log(W.renderRound(r));
      if (!o.flags.has("apply")) return 0;
      const hs = [...self(join(import.meta.dir, "cli.ts")), "--root", ctx.root];
      let n = 0;
      for (const s of r.steps.filter((x) => x.auto).slice(0, Number(one(o, "max") ?? 1))) {
        console.log(`\n▶ hs ${s.argv.join(" ")}`);
        const p = Bun.spawnSync([...hs, ...s.argv], { cwd: ctx.root, stdout: "inherit", stderr: "inherit" });
        n++;
        if (p.exitCode) return console.log(`  stopped: hs ${s.argv[0]} exited ${p.exitCode}`), 1;
      }
      console.log(`\nwarden: ran ${n} step(s)`);
      return 0;
    }
    case "steward": {
      // Haystack's own agent wearing a pal's face (steward.ts): it answers @steward in the rooms by running Haystack's
      // named commands under [steward] grant, and speaks for the household in a daily digest.
      const St = await import("./steward.ts");
      const { Postbox } = await import("../../../packages/postbox/src/postbox.ts");
      const { mindOf } = await import("./doctor.ts");
      const box = new Postbox();
      if (action === "digest") {
        const { projectHealth, healthLine } = await import("./health.ts");
        const S = await import("./sprint.ts");
        const { items: _, ...h } = await projectHealth(ctx.root, ctx.config);
        const sp = S.currentSprint(ctx.root, ctx.config);
        const facts = await readRegister(ctx.root, ctx.config.register);
        const text = St.digest(box, { health: healthLine(h), sprint: sp ? `${sp.id} · ${S.progress(sp, facts.items).map((p) => `${p.stream} ${p.done}/${p.total}`).join(" · ")}` : undefined });
        console.log(text);
        if (o.flags.has("apply")) {
          box.post({ from: { name: St.STEWARD.name, emoji: St.STEWARD.emoji, kind: "pal" }, board: "room:lounge", body: text });
          const env = (ctx.config as { steward?: { slack_env?: string } }).steward?.slack_env ?? "STEWARD_SLACK_WEBHOOK";
          const slack = await St.toSlack(text, process.env[env]).catch(() => false);
          console.log(`\nposted in the lounge${slack ? " and to Slack" : ` (Slack: set ${env} to a webhook URL)`}`);
        } else console.log("\n(dry run: --apply posts it in the lounge, and to Slack when configured)");
        return 0;
      }
      const hs = self(join(import.meta.dir, "cli.ts"));
      const mind = o.flags.has("no-mind") ? undefined : mindOf(ctx.config);
      const round = async () => {
        const r = await St.steward(ctx, { box, hs, mind });
        for (const a of r.answered) console.log(`${new Date().toISOString().slice(11, 19)} answered ${a.post}: ${a.command ?? "none"}${a.ran ? "" : " (not run)"}`);
      };
      if (o.flags.has("once") || action === "once") return await round(), 0;
      console.log(`🧭 the steward is listening for @steward in the rooms (grants: ${St.grantsOf(ctx.config).join(", ")}) — Ctrl-C to stop`);
      for (;;) {
        await round().catch((e) => console.error(`steward: ${(e as Error).message}`));
        await Bun.sleep(Number(one(o, "every") ?? 10) * 1000);
      }
    }
    case "evolve": {
      // An evolutionary cycle for the brief (evolve.ts): N variants on one item, each in its own lane, scored.
      const E = await import("./evolve.ts");
      if (!action || action === "history") {
        const rows = E.readEvolution(ctx.root);
        if (json) return console.log(JSON.stringify(rows, null, 2)), 0;
        const cycles = [...new Set(rows.map((r) => r.cycle))];
        for (const c of cycles) console.log(`${E.renderEvolution(c, rows.filter((r) => r.cycle === c).sort((a, b) => b.score - a.score))}\n`);
        if (!cycles.length) console.log("no cycles yet: hs evolve ITEM (a judge in .git/haystack/judges/ITEM.test.ts scores them best)");
        return 0;
      }
      const num = (k: string) => (one(o, k) === undefined ? undefined : Number(one(o, k)));
      const parent = one(o, "genes")?.split(",").map((g) => g.trim()).filter(Boolean);
      const r = await E.evolve(ctx, { item: action, n: num("n"), parallel: num("parallel"), profile: one(o, "profile"), timeoutSec: num("timeout"), judgeDir: one(o, "judge-dir"), parent, keepAll: o.flags.has("keep-all") }, {
        emit: (e) => console.error(`${e.kind} ${e.message ?? ""}`),
        cancelled: () => false,
      });
      console.log(json ? JSON.stringify(r, null, 2) : E.renderEvolution(r.cycle, r.ranked));
      return 0;
    }
    case "listen": {
      const { enterLobby } = await import("../../../packages/postbox/src/lobby.ts");
      const { Postbox } = await import("../../../packages/postbox/src/postbox.ts");
      const tokenFile = Bun.file(`${root}/.needle/token`);
      const token = process.env.NEEDLE_TOKEN ?? ((await tokenFile.exists()) ? (await tokenFile.text()).trim() : "");
      if (!token) throw new Error("no runner token: start `needle serve` first or set NEEDLE_TOKEN");
      // The token is the listener's credential alone: agents and gates started from here must not inherit it.
      delete process.env.NEEDLE_TOKEN;
      return listen(ctx, {
        needle: one(o, "needle") ?? process.env.NEEDLE_URL ?? "http://127.0.0.1:7427",
        token,
        project: await projectId(root),
        once: o.flags.has("once"),
        lobby: (p) => enterLobby(new Postbox(), p),
      });
    }
    case "gate": {
      const name = o.words[1];
      if (name) return runCapability(ctx, "gate", { ...o, values: new Map([...o.values, ["input", [`name=${name}`]]]) });
      const { gates } = await import("./gate.ts");
      const all = gates(ctx.config);
      if (o.flags.has("json")) console.log(JSON.stringify(all, null, 2));
      else for (const [n, g] of Object.entries(all)) console.log(`${n.padEnd(12)} ${g.requires.join(", ")}${g.description ? ` · ${g.description}` : ""}`);
      return 0;
    }
    case "mcp": {
      const { GRANTS, serveMcp } = await import("./mcp.ts");
      const grants = (one(o, "grant") ?? "read").split(",").map((g) => g.trim()).filter(Boolean) as (typeof GRANTS)[number][];
      const bad = grants.filter((g) => !(GRANTS as readonly string[]).includes(g));
      if (bad.length) throw new Error(`unknown grant ${bad.join(", ")} (grants: ${GRANTS.join(", ")})`);
      await serveMcp(ctx, { grants, version: "0.1.0" });
      return 0;
    }
    case "kernel": {
      // NS-339: the plumbing contract over stdio (docs/haystack/kernel.md); a warm snapshot, rebuilt when its inputs move.
      const K = await import("./kernel.ts");
      const answer = K.kernel(() => context(root, false, true));
      if (!action) return await K.serveKernel(answer), 0;
      let args: Record<string, unknown> = {};
      try {
        args = o.words[2] ? JSON.parse(o.words[2]) : {};
      } catch {
        throw new Error(`hs kernel ${action} '{"…": …}': the arguments are one JSON object`);
      }
      const r = await answer({ id: 1, op: action, args });
      console.log(JSON.stringify(r));
      return r.ok ? 0 : r.error.code === "failed" ? 2 : 1;
    }
    case "serve":
      if (!o.flags.has("stdio")) throw new Error("only --stdio is implemented");
      await serveStdio(ctx, await projectId(root));
      return 0;
    default:
      if (resolve(ctx.config, subject) && (subject.includes(":") || subject in { verify: 1, pins: 1 }))
        return runCapability(ctx, subject, o, o.words.slice(1));
      // The repository's own support by its own name: `hs test` is repo:test, `hs release v2` is repo:release v2.
      if (ctx.config.support?.[subject]) return runCapability(ctx, `repo:${subject}`, o, o.words.slice(1));
  }
  console.error(`hs: no command or support task "${subject}"\n\n${START}`);
  return 2;
}

function explain(ctx: RunContext, name: string, json: boolean): number {
  const c = resolve(ctx.config, name);
  if (!c) {
    console.error(`unknown capability: ${name}`);
    return 1;
  }
  if (json) console.log(JSON.stringify(c, null, 2));
  else
    console.log(
      [
        `${c.name} — ${c.description}`,
        `  resolved:    ${c.resolution}`,
        `  source:      ${c.source}`,
        `  version:     ${c.version}`,
        `  permissions: ${c.permissions.join(", ") || "none"}`,
        ...(c.command ? [`  command:     ${c.command}`] : []),
        ...Object.entries(c.inputs).map(([k, s]) => `  input ${k}: ${s.description}${s.values ? ` (${s.values.join(" | ")})` : ""}`),
      ].join("\n"),
    );
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`hs: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
}
