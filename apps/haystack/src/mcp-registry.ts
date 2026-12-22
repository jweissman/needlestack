// MCP tools from the command registry (NS-340): a command added once reaches people, the steward and MCP alike.
// Every listed command that only reads becomes a tool: its name, its summary as the description, its flags as the
// input, and its `--json` answer as the result, taken by running the command in this process (no shell).
// What is exposed is decided here and is closed: a tool never passes --apply, never reaches a flag that runs
// checks, measures or models, and a command that can write is exposed only for the verbs that read.

import { acceptedFlags, type Call, type Command, type Registry } from "./commands/registry.ts";
import { booleanFlags } from "./commands/registry.ts";
import { GLOBAL_BOOLEAN, options, type Options } from "./commands/kit.ts";
import type { RunContext } from "./execute.ts";
import { sealed } from "./observation.ts";

/** Flags no tool takes: they write (--apply, --update, --adopt, --force), run checks or commands (--run, --gate), or call a model. */
const NEVER = new Set(["root", "input", "apply", "run", "update", "adopt", "gate", "force", "sketch", "model", "watch", "fresh", "pure", "help", "version", "json", "verbose", "dry-run", "accept-config", "allow-reverts"]);

/**
 * Commands that read only for some words: plan-mode (dry run unless --apply) and run-mode commands, named one by one.
 * `verbs` are the first words that read ("" is none); `flags`, when given, are the only flags that tool takes.
 */
const READS: Record<string, { verbs: string[]; flags?: string[] }> = {
  release: { verbs: [""], flags: ["version", "all", "no-gate"] },
  decide: { verbs: [""] },
  register: { verbs: ["", "show", "history", "similar"], flags: ["state", "kind", "pri", "capability", "where", "fields", "by"] },
  sprint: { verbs: ["", "initiatives"], flags: ["sprint"] },
  mission: { verbs: ["", "list", "show"] },
  landing: { verbs: ["", "queue", "history"], flags: ["all", "days", "since"] },
  notes: { verbs: [""], flags: ["all"] },
  repo: { verbs: [""], flags: ["days"] },
  pins: { verbs: [""] },
  facts: { verbs: ["", "report"], flags: [] },
  proofs: { verbs: [""], flags: [] },
  ratchets: { verbs: [""], flags: [] },
  support: { verbs: ["", "list", "explain"], flags: [] },
};

/** Modes that read at every word; a command here is exposed unless listed in LEFT_OUT. */
const READ_MODES = new Set(["show"]);
/** Reads, but not as a tool: calls a model, or runs before there is a repository to read. */
const LEFT_OUT = new Set(["guru", "ideas", "profile", "kernel"]);

export interface RegistryTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  call(args: Record<string, any>): Promise<unknown>;
}

/** The commands that become tools, in registry order. `taken` names tools that already exist and keep their own. */
export function readCommands(commands: Registry, taken: Set<string> = new Set()): Command[] {
  return commands.all.filter((c) => !c.hidden && !taken.has(c.name) && !LEFT_OUT.has(c.name) && (READ_MODES.has(c.mode) || c.name in READS));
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
  return { type: "object", properties: { ...properties, full: { type: "boolean", description: "the whole answer, which can be large; by default lists are cut to 10 and long text clipped" } }, required: [], additionalProperties: false };
}

// A command prints with console.log; one at a time, so the capture never mixes two answers.
let queue: Promise<unknown> = Promise.resolve();

/** Run a command in this process with --json and return what it printed. */
async function capture(commands: Registry, c: Command, o: Options, ctx: RunContext): Promise<{ code: number | undefined; out: string }> {
  const run = async () => {
    const lines: string[] = [];
    const log = console.log;
    const write = process.stdout.write;
    console.log = (...a: unknown[]) => void lines.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
    process.stdout.write = ((s: string | Uint8Array) => (lines.push(typeof s === "string" ? s.replace(/\n$/, "") : new TextDecoder().decode(s)), true)) as typeof process.stdout.write;
    try {
      const [subject, action, name] = [c.name, o.words[1], o.words[2]];
      const call: Call = { commands, root: ctx.root, o, json: true, subject, action, name, context: async () => sealed(ctx) };
      const code = await c.run(call);
      return { code, out: lines.join("\n") };
    } finally {
      console.log = log;
      process.stdout.write = write;
    }
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

/** The registry comes from the caller (Call.commands), so this module need not import the index that lists it. */
export function registryTools(ctx: RunContext, commands: Registry, taken: Set<string> = new Set()): RegistryTool[] {
  return readCommands(commands, taken).map((c) => ({
    name: c.name,
    description: c.name in READS ? `${c.summary} (as a tool it only reads)` : c.summary,
    inputSchema: schemaOf(c),
    call: async (a) => {
      const argv = ((a.args ?? []) as unknown[]).map(String);
      const rule = READS[c.name];
      if (rule && !rule.verbs.includes(argv[0] ?? "") && !(c.name === "register" && argv[0] === undefined)) throw new Error(`${c.name} as a tool reads only: ${rule.verbs.filter(Boolean).join(", ") || "no words"} (what changes things is not reachable from here)`);
      if (argv.some((w) => w.startsWith("--"))) throw new Error("give flags as properties, not in args");
      const { booleans, strings } = flagsOf(c);
      const allowed = new Set([...booleans, ...strings]);
      const given = Object.keys(a).filter((k) => k !== "args" && k !== "full");
      const bad = given.filter((k) => !allowed.has(k));
      if (bad.length) throw new Error(`${c.name} does not take ${bad.join(", ")} here`);
      const flagWords = given.flatMap((k) => (a[k] === false ? [] : booleans.includes(k) ? [`--${k}`] : [`--${k}`, String(a[k])]));
      const o = options([c.name, ...argv, ...flagWords, "--json"], booleanFlags(commands));
      const { code, out } = await capture(commands, c, o, ctx);
      if (code === undefined || code >= 2) throw new Error(out || `hs ${c.name}: that is not a use of ${c.name}`);
      try {
        return JSON.parse(out);
      } catch {
        return { text: out };
      }
    },
  }));
}
