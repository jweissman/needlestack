// MCP tools from the command registry (NS-340): a command added once reaches people, the steward and MCP alike.
// Every listed command that only reads becomes a tool: its name, its summary as the description, its flags as the
// input, and its `--json` answer as the result, taken by running the command in this process (no shell).
// What is exposed is decided here and is closed: a tool never passes --apply, never reaches a flag that runs
// checks, measures or models, and a command that can write is exposed only for the verbs that read.

import { proofWords, pinsOfReceipt } from "./anatomy.ts";
import { shapeOf } from "./commands/words.ts";
import { dug } from "./frame.ts";
import { captured } from "./commands/ids.ts";
import { answer } from "./report.ts";
import { acceptedFlags, type Command, type Registry } from "./commands/registry.ts";
import { booleanFlags } from "./commands/registry.ts";
import { GLOBAL_BOOLEAN, options } from "./commands/kit.ts";
import { pinReason, type PinResult } from "./pin-verdict.ts";
import { ratchetReason, type RatchetResult } from "./ratchet-verdict.ts";
import type { Receipt } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { CURRENT, FACT_TABLES } from "./fact-tables.ts";
import { sealed } from "./observation.ts";

/** Flags no tool takes: they write (--apply, --update, --adopt, --force), run checks or commands (--run, --gate), or call a model. */
const NEVER = new Set(["root", "input", "apply", "run", "update", "adopt", "gate", "force", "sketch", "model", "watch", "fresh", "pure", "help", "version", "json", "verbose", "dry-run", "no-gate", "accept-config", "allow-reverts"]);

/**
 * Commands that read only for some words: plan-mode (dry run unless --apply) and run-mode commands, named one by one.
 * `verbs` are the first words that read ("" is none); `flags`, when given, are the only flags that tool takes.
 */
const READS: Record<string, { verbs: string[]; flags?: string[] }> = {
  release: { verbs: [""], flags: ["version", "all", "no-gate"] },
  decide: { verbs: [""] },
  register: { verbs: ["", "show", "history", "similar"], flags: ["state", "kind", "pri", "capability", "where", "fields", "by"] },
  assess: { verbs: [""], flags: ["base"] },
  sprint: { verbs: ["", "initiatives"], flags: ["sprint"] },
  mission: { verbs: ["", "list", "show"] },
  landing: { verbs: ["", "queue", "history"], flags: ["all", "days", "since"] },
  notes: { verbs: [""], flags: ["all"] },
  repo: { verbs: ["", "at-stake", "hotspots", "domains", "boundaries", "nightly", "tasks"], flags: ["days", "within", "runs", "seconds"] },
  pins: { verbs: [""], flags: [] },
  facts: { verbs: ["", "report", ...Object.keys(CURRENT), ...FACT_TABLES], flags: ["where", "by", "fields", "order", "limit"] },
  proofs: { verbs: [""], flags: [] },
  ratchets: { verbs: [""], flags: [] },
  support: { verbs: ["", "list", "explain"], flags: [] },
};

/** Modes that read at every word; a command here is exposed unless listed in LEFT_OUT. */
const READ_MODES = new Set(["show"]);
/** Reads, but not as a tool: calls a model, or runs before there is a repository to read. */
const LEFT_OUT = new Set(["guru", "ideas", "profile", "kernel"]);

/** Tools whose command folded into another (NS-839): an agent that knows the name still finds it. */
const STILL = new Set(["recon", "handoffs"]);

// Every tool answers in a short form sized for a model (NS-164); full: true asks for everything.
export const FULL = { full: { type: "boolean", description: "the whole answer, not the short one" } };

export interface RegistryTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  call(args: Record<string, any>, full?: boolean): Promise<unknown>;
  /** The command and verb a call is noted as (invocations.ts). */
  noted(args: Record<string, any>): string;
}

/** The commands that become tools, in registry order. `taken` names tools that already exist and keep their own. */
export function readCommands(commands: Registry, taken: Set<string> = new Set()): Command[] {
  return commands.all.filter((c) => (!c.hidden || STILL.has(c.name)) && !taken.has(c.name) && !LEFT_OUT.has(c.name) && (READ_MODES.has(c.mode) || c.name in READS));
}

function flagsOf(c: Command): { booleans: string[]; strings: string[] } {
  const only = READS[c.name]?.flags;
  const names = [...acceptedFlags(c)].filter((f) => !NEVER.has(f) && (!only || only.includes(f)));
  const bools = new Set([...(c.booleans ?? []), ...GLOBAL_BOOLEAN]);
  return { booleans: names.filter((f) => bools.has(f)), strings: names.filter((f) => !bools.has(f)) };
}

function schemaOf(c: Command) {
  const { booleans, strings } = flagsOf(c);
  const verbs = READS[c.name]?.verbs.filter(Boolean);
  const properties: Record<string, unknown> = {
    args: { type: "array", items: { type: "string" }, description: `the words after hs ${c.name}${verbs?.length ? ` (a first word of: ${verbs.join(", ")}, or none)` : ""}; usage: ${c.usage[0]!.split(/\s{2,}/)[0]}` },
  };
  for (const f of booleans) properties[f] = { type: "boolean", description: `--${f}` };
  for (const f of strings) properties[f] = { type: ["string", "number"], description: `--${f} VALUE` };
  return { type: "object", properties: { ...properties, ...FULL }, required: [], additionalProperties: false };
}

/** What `hs pins` and `hs ratchets` say, of their receipt: how many hold, and which do not and why. */
function checked(r: Receipt) {
  const o = r.outputs as { pins?: PinResult[]; ratchets?: (RatchetResult & { verdict: string })[] };
  const not = o.pins?.filter((p) => !p.holds).map((p) => ({ name: p.name, why: pinReason(p) })) ?? o.ratchets?.filter((x) => x.verdict !== "holds").map((x) => ({ name: x.name, verdict: x.verdict, why: ratchetReason(x) }));
  const total = (o.pins ?? o.ratchets)?.length;
  return not && { status: r.status, revision: r.revision, checked: total, hold: total! - not.length, not_holding: not, ...(r.status === "unknown" && { next: `run_capability ${r.capability.name} measures what could not be read here` }), ...(o.pins && { how: proofWords(pinsOfReceipt(r.outputs)) }) };
}

// A command prints with console.log; one at a time, so the capture never mixes two answers.
let queue: Promise<unknown> = Promise.resolve();

/** What a command says with --json, run in this process as `ctx` allows. */
export async function answerOf(commands: Registry, c: Command, words: string[], flags: string[], ctx: RunContext, full?: boolean): Promise<unknown> {
  const o = options([...words, ...flags, "--json"], booleanFlags(commands));
  const run = async () => {
    const [subject, action, name] = [c.name, o.words[1], o.words[2]];
    const said: string[] = [];
    const error = console.error;
    console.error = (...a: unknown[]) => void said.push(a.join(" "));
    try {
      const { value, out } = await captured(async () => {
        const call = { commands, root: ctx.root, o, json: true, subject, action, name, context: async () => ctx };
        return answer(await c.run(call), call);
      });
      return { code: value, out, said: said.join("\n") };
    } finally {
      console.error = error;
    }
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  const { code, out, said } = await next;
  // What it would not do it says on stderr, and then there is no answer to give.
  if (code === undefined || code >= 2 || !out) throw new Error(out || said || `hs ${c.name}: that is not a use of ${c.name}`);
  try {
    return JSON.parse(out);
  } catch {}
  // A check answers with the stream of its run; its last line is the receipt, which says it all.
  const last = out.slice(out.lastIndexOf("\n") + 1);
  if (last.includes('"type":"receipt"')) {
    const receipt = JSON.parse(last) as Receipt;
    return (!full && checked(receipt)) || receipt;
  }
  return out.includes("\n") ? { lines: out.split("\n") } : { text: out };
}

/** The registry comes from the caller (Call.commands), so this module need not import the index that lists it. */
export function registryTools(ctx: RunContext, commands: Registry, taken: Set<string> = new Set()): RegistryTool[] {
  return readCommands(commands, taken).map((c) => ({
    name: c.name,
    description: c.name in READS ? `${c.summary} (as a tool it only reads)` : c.summary,
    inputSchema: schemaOf(c),
    noted: (a) => shapeOf(c, { words: [c.name, ...((a.args ?? []) as unknown[]).map(String)], flags: new Set(), values: new Map() }).command,
    call: async (a, full) => {
      const argv = ((a.args ?? []) as unknown[]).map(String);
      const rule = READS[c.name];
      if (c.name === "atlas" && argv.length) throw new Error("atlas as a tool gives the whole map; for one part or capability of it, context {args: [NAME]}");
      if (rule && !rule.verbs.includes(argv[0] ?? "") && !(c.name === "register" && argv[0] === undefined)) {
        const words = rule.verbs.filter(Boolean).join(", ");
        throw new Error(`${c.name} as a tool reads only: ${words || "it takes no word after its name"} (what changes things is not reachable from here)`);
      }
      // A task of the repository's own wins over a word of the report, and running one is run_capability's.
      if (c.name === "repo" && ctx.config.support?.[argv[0] ?? ""]) throw new Error(`repo ${argv[0]} is this repository's own task here: run_capability repo:${argv[0]}`);
      if (argv.some((w) => w.startsWith("--"))) throw new Error("give flags as properties, not in args");
      const { booleans, strings } = flagsOf(c);
      const allowed = new Set([...booleans, ...strings]);
      const given = Object.keys(a).filter((k) => k !== "args" && k !== "full");
      const bad = given.filter((k) => !allowed.has(k));
      if (bad.length) throw new Error(`${c.name} does not take ${bad.join(", ")} here`);
      const flagWords = given.flatMap((k) => (a[k] === false ? [] : booleans.includes(k) ? [`--${k}`] : [`--${k}`, String(a[k])]));
      // A word of repo's that another command answers (domains, boundaries) is asked of that one.
      const words = (c.name === "repo" && dug(c, argv[0], [c.name, ...argv])) || [c.name, ...argv];
      return answerOf(commands, commands.find(words[0]!)!, words, flagWords, sealed(ctx), full);
    },
  }));
}
