// The command registry (NS-295): every hs command is a plain object with the same metadata, so the CLI, help,
// the steward and the warden read one list instead of each keeping its own. A command says what it is made of:
// `reads` names the kernel operations (docs/haystack/kernel.md) whose answers it composes, and `beyond` names
// what it reads that the kernel does not serve yet. Porcelain with an empty `beyond` could run on any kernel.

import type { RunContext } from "../execute.ts";
import type { Op } from "../kernel.ts";
import type { Options } from "./kit.ts";

export const GROUPS = {
  core: "the evidence: the register, the atlas and its pins, ratchets, measures, gates, boundaries",
  workflow: "moving work: notes and triage, the plan, sprints, the board, lanes and landing",
  people: "where things stand, for a person: health, doctor, tutor, recon, the fleet",
  agents: "agents at work: profiles, work, cold tests, the warden and the steward",
  plumbing: "for programs: the kernel, the runner, MCP, capabilities by name",
} as const;
export type Group = keyof typeof GROUPS;

/** What a command does at most. Writes are dry runs unless --apply, whatever the mode. */
export const MODES = {
  show: "reads only",
  check: "reads, runs checks, and exits 1 when one fails",
  plan: "reads; writes only with --apply",
  write: "changes files at once, without a dry run",
  run: "runs a named capability and leaves a receipt",
  dispatch: "starts agents",
  publish: "puts reports on the postbox shelf",
  land: "moves trunk",
  serve: "answers requests until stopped",
} as const;
export type Mode = keyof typeof MODES;

/** One invocation: the words after the command, and the run context, built only when the command asks for it. */
export interface Call {
  root: string;
  o: Options;
  json: boolean;
  /** The word typed: a command's name or one of its aliases. */
  subject: string;
  action?: string;
  name?: string;
  /** The registry itself, for a command that must name other commands (the warden), so it need not import the index. */
  commands: Registry;
  context(): Promise<RunContext>;
}

export interface Command {
  name: string;
  aliases?: string[];
  group: Group;
  mode: Mode;
  /** Where it sits among its group's commands in help (ascending); commands without one follow, by name. */
  order?: number;
  summary: string;
  /** Its lines in the full help: a synopsis, then what it does (continuation lines are indented). */
  usage: string[];
  /** The kernel operations whose answers it is made of. */
  reads?: Op[];
  /** What it reads that the kernel does not serve: the plumbing's gaps for this command. */
  beyond?: string[];
  /** false: it runs before any .haystack is read (init, ideas). */
  context?: boolean;
  /** An old name, kept working, not listed. */
  hidden?: boolean;
  /** Its flags that take no value (NS-407). The parser runs before the command is known, so it takes the union of every command's. */
  booleans?: string[];
  /** May change or go; not for a required gate. */
  experimental?: boolean;
  /** The exit code, or undefined when the words do not make a use of it (its page is shown, exit 2). */
  run(call: Call): Promise<number | undefined>;
}

export interface Registry {
  all: readonly Command[];
  find(word: string): Command | undefined;
}

/** The registry's order: by group as GROUPS lists them, then `order`, then name. The directory has no order of its own. */
export function ordered(list: readonly Command[]): Command[] {
  const rank = (c: Command) => Object.keys(GROUPS).indexOf(c.group);
  return [...list].sort((a, b) => rank(a) - rank(b) || (a.order ?? Infinity) - (b.order ?? Infinity) || a.name.localeCompare(b.name));
}

/** A registry over a list; a name or alias used twice is a programming error, refused at once. */
export function registry(list: Command[]): Registry {
  const by = new Map<string, Command>();
  for (const c of list)
    for (const w of [c.name, ...(c.aliases ?? [])]) {
      if (by.has(w)) throw new Error(`command word ${w} is taken by ${by.get(w)!.name}`);
      by.set(w, c);
    }
  return { all: list, find: (w) => by.get(w) };
}

/** Every flag some command declares as boolean: what the parser is given (kit.ts adds the global ones). */
export function booleanFlags(r: Registry): Set<string> {
  return new Set(r.all.flatMap((c) => c.booleans ?? []));
}

/**
 * Whether these words only read (local evidence aside: readings and receipts under the git directory): a show or
 * check command, or a plan command without --apply. The steward's read grant reaches only these.
 */
export function readsOnly(c: Command, argv: string[]): boolean {
  return c.mode === "show" || c.mode === "check" || (c.mode === "plan" && !argv.includes("--apply"));
}

/** `hs help all`: every listed command, by group, with its help lines. */
export function helpAll(r: Registry): string {
  const out = ["hs — repository appliance", "", "  hs [--root PATH] <command>        hs help COMMAND shows one command's page", ""];
  for (const [g, about] of Object.entries(GROUPS)) {
    const cmds = r.all.filter((c) => c.group === g && !c.hidden);
    if (!cmds.length) continue;
    out.push(`${g} — ${about}`, "");
    for (const c of cmds) for (const l of c.usage) out.push(`  ${l}${c.experimental && l === c.usage[0] ? "   (experimental)" : ""}`);
    out.push("");
  }
  out.push("Mutations are dry runs unless --apply is given. Direct runs leave receipts for", "Space Needle when .needle/ exists or HAYSTACK_TELEMETRY is set.");
  return out.join("\n");
}

/** `hs help COMMAND`: its page. */
export function manPage(c: Command): string {
  const made = c.reads?.length ? `kernel ${c.reads.join(", ")}` : "no kernel operation yet";
  return [
    `hs ${c.name} — ${c.summary}`,
    "",
    ...c.usage.map((l) => (l.startsWith(" ") ? `     ${l}` : `  hs ${l}`)),
    "",
    `  group     ${c.group}${c.experimental ? " (experimental: may change or go; not for a required gate)" : ""}`,
    `  mode      ${c.mode}: ${MODES[c.mode]}`,
    `  needs     ${made}${c.beyond?.length ? ` · beyond the kernel: ${c.beyond.join(", ")}` : ""}`,
    ...(c.aliases?.length ? [`  aliases   ${c.aliases.join(", ")}`] : []),
  ].join("\n");
}

/** How far the porcelain is from the plumbing: commands made only of kernel answers, and the gaps of the rest. */
export function plumbingGaps(r: Registry): { onKernel: string[]; gaps: Map<string, string[]> } {
  const onKernel: string[] = [];
  const gaps = new Map<string, string[]>();
  for (const c of r.all) {
    if (c.hidden) continue;
    if (c.reads?.length && !c.beyond?.length) onKernel.push(c.name);
    for (const b of c.beyond ?? []) gaps.set(b, [...(gaps.get(b) ?? []), c.name]);
  }
  return { onKernel, gaps };
}
