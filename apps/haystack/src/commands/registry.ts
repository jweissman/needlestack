// The command registry (NS-295): every hs command is a plain object with the same metadata, so the CLI, help,
// the steward and the warden read one list instead of each keeping its own. A command says what it is made of:
// `reads` names the kernel operations (docs/haystack/kernel.md) whose answers it composes, `asks` the tables it asks the database for, `facts` those that hold
// what else it shows (hs facts TABLE gives the same), `acts` what it does besides showing, and `beyond` what it shows that no
// plumbing gives yet: a gap, counted by the porcelain_gaps ratchet (docs/decisions/2026-12-22-questions-and-commands.md).

import type { RunContext } from "../run-context.ts";
import type { Op } from "../kernel.ts";
import type { Report } from "../report.ts";
import { nearest } from "../requirements.ts";
import { GLOBAL_BOOLEAN, type Options } from "./kit.ts";

export const GROUPS = {
  core: "the evidence: the register, the atlas and its pins, ratchets, measures, gates, boundaries",
  workflow: "moving work: notes and triage, the plan, sprints, the board, lanes and landing",
  people: "where things stand, for a person: readiness, doctor, tutor, recon",
  agents: "agents at work: profiles, work, cold tests, the warden and the steward",
  plumbing: "for programs: the kernel, the runner, MCP, capabilities by name",
} as const;
/** The directory a command's file is in. Help is by family, not by this. */
export type Group = keyof typeof GROUPS;

/** What a command is about (NS-662): the one word to look under. Help, the pages, docs/haystack/commands.md and the site list commands by these, in this order. */
export const FAMILIES = {
  status: "where things stand, and what to do about it",
  register: "the work: items, the notes they come from, and the views of them",
  proof: "the evidence: the atlas and its pins, ratchets, measures, boundaries, and the gates that judge them",
  sprint: "work chosen and finished: the plan, sprints, missions, rulings, releases",
  landing: "work in flight: lanes, their leases, landing them on trunk, CI",
  repo: "the code and its history, looked at",
  adoption: "starting, adopting and leaving hs",
  programs: "for programs and agents: the kernel, MCP, support tasks and capabilities by name",
} as const;
export type Family = keyof typeof FAMILIES;

/** The verbs that make or hold something, and the ones that undo them: each needs its other half (a command's `undo`). */
export const DOING = ["add", "new", "adopt", "enqueue", "hold"];
export const UNDOING = ["remove", "resume", "retire", "offboard"];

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

/** What a command may do besides show: one vocabulary, so that what acts can be told from what reads. */
export const ACTS = ["write files", "run what .haystack declares", "make worktrees", "move branches", "ask GitHub", "stop processes"] as const;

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

/**
 * The plumbing contract (NS-335, docs/haystack/plumbing.md): what a script may rely on from `hs NAME --json`.
 * A command that has one is plumbing; the contract test (plumbing.test.ts) runs each against a fixture repository.
 */
export interface Plumbing {
  /** The schema number its --json output carries as a top-level `"schema"`. Bumped only for a breaking reshape. */
  schema: number;
  /** Where it sits: "object" is one JSON document on stdout; "ndjson" is a stream of records whose final line is the receipt, and that line carries it. */
  json: "object" | "ndjson";
  /** Every exit code it may return, and what each means. These appear on its page (hs help NAME). */
  exits: Record<number, string>;
  /** The words after `hs` that the contract test runs (without --json); default: the command's name. */
  probe?: string[];
}

/** The exits of a command that runs checks as a capability and ends with a receipt (verify, gate, ratchets, pins, measure, run). */
export const RECEIPT_EXITS: Record<number, string> = {
  0: "the receipt's status is passed: every check holds",
  1: "the receipt's status is failed, unknown or refused: a check fails, could not be run, or was not allowed to run",
  2: "not a use of the command, or hs itself failed (a message on stderr, no receipt)",
};

export interface Command {
  name: string;
  aliases?: string[];
  group: Group;
  family: Family;
  mode: Mode;
  /** Where it sits among its group's commands in help (ascending); commands without one follow, by name. */
  order?: number;
  summary: string;
  /** Its lines in the full help: a synopsis, then what it does (continuation lines are indented). */
  usage: string[];
  /** The kernel operations whose answers it is made of. */
  reads?: Op[];
  /** The tables of facts (fact-tables.ts) it asks the database for. A test runs the command and compares (NS-733). */
  asks?: string[];
  /** The tables that hold what else it shows, though it reads that with code of its own. A command moved onto questions loses these. */
  facts?: string[];
  /** What it does besides showing. */
  acts?: (typeof ACTS)[number][];
  /** What it shows that no kernel operation and no table gives: a gap in the plumbing. */
  beyond?: string[];
  /** false: it runs before any .haystack is read (init, ideas). */
  context?: boolean;
  /** An old name, kept working, not listed. */
  hidden?: boolean;
  /**
   * The name is dropped (NS-1016): typed first it is refused with what to type instead, which this says, the words that followed it at the end or at …. What it did runs under
   * that name (moves.ts), and a repository may use the word for a task or an alias of its own.
   */
  gone?: string;
  /** Where an old name lives now, where the moves do not say it (moves.ts): "pins [NAME]". */
  now?: string;
  /** Its flags that take no value (NS-407). The parser runs before the command is known, so it takes the union of every command's. */
  booleans?: string[];
  /** Flags it reads that its usage lines do not show (NS-467). Every flag it accepts is in `usage`, `booleans` or here; any other is refused before it runs. */
  flags?: string[];
  /** Words it takes that its usage lines do not show, each written as a usage line would after the name (NS-763). Any other is refused before it runs. */
  words?: string[];
  /**
   * The words of its report (docs/design/2026-12-23-terminal-frame.md): each can be typed after the command. "here" opens that
   * part of the report alone, "" is a report of its own that the command answers, and anything else is the command that does ("facts report code-risk").
   */
  aspects?: Record<string, string>;
  /** Commands to read next, named in its page (`decide` and `decisions` point at each other). */
  see?: string[];
  /** One to three invocations that show it at work, in its page. */
  examples?: string[];
  /** Its opposites (NS-662), by the word after the command ("" for the command itself): "COMMAND [WORD]: what that does", or "none: why it has none". */
  undo?: Record<string, string>;
  /** For a listing (NS-663): where its --json keeps the ids, by the word after the command ("" for none, TABLE for any other). --ids prints those alone. */
  ids?: Record<string, string>;
  /** Present on plumbing commands only: their --json schema number and declared exit codes. */
  plumbing?: Plumbing;
  /** May change or go; not for a required gate. */
  experimental?: boolean;
  /** A report for the caller to answer with (report.ts), or the exit code of one that printed for itself; undefined when the words do not make a use of it (its page is shown, exit 2). */
  run(call: Call): Promise<Report | number | undefined>;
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

/**
 * The synonyms (NS-327): short or old words that mean a long one, in one place, applied once at dispatch so every command
 * takes them alike. Help, pages, examples and docs teach only the long form; the short forms never appear there.
 */
export const SYNONYMS = {
  /** The word after the command: `lane rm X` is `lane remove X`. Applied only where the command's usage has the long form. */
  words: { rm: "remove", ls: "list", new: "add" } as Record<string, string>,
  flags: { match: "grep" } as Record<string, string>,
};

/** Whether a command's usage teaches this word right after its name (`pin add NAME`, `lane list [--json]`, `x a|add NAME`). */
export function takesWord(c: Command, word: string): boolean {
  return c.usage.some((l) => !l.startsWith(" ") && new RegExp(`^${c.name}\\s+(?:[\\w-]+\\|)*${word}\\b`).test(l));
}

/** The options as the command should read them: the synonym words and flags replaced by their long forms. */
export function applySynonyms(c: Command, o: Options): Options {
  let { words, flags, values } = o;
  const long = SYNONYMS.words[words[1] ?? ""];
  if (long && takesWord(c, long)) words = [words[0]!, long, ...words.slice(2)];
  if (acceptedFlags(c).has("grep"))
    for (const [short, to] of Object.entries(SYNONYMS.flags)) {
      if (values.has(short)) {
        values = new Map(values);
        if (!values.has(to)) values.set(to, values.get(short)!);
        values.delete(short);
      }
      if (flags.has(short)) {
        flags = new Set(flags);
        flags.delete(short);
        flags.add(to);
      }
    }
  return { words, flags, values };
}

/** Every flag some command declares as boolean: what the parser is given (kit.ts adds the global ones). */
export function booleanFlags(r: Registry): Set<string> {
  return new Set(r.all.flatMap((c) => c.booleans ?? []));
}

/** Flags every command accepts: the parser's globals, `--root` (read before the command is known) and `--input` (any command that runs a capability). */
const GLOBAL_FLAGS = ["root", "input"];

/** Every flag a command accepts (NS-467): the global ones, its declared booleans and extras, and each `--flag` its usage lines show. */
export function acceptedFlags(c: Command): Set<string> {
  const shown = c.usage.flatMap((l) => [...l.matchAll(/--([a-z][a-z0-9-]*)/g)].map((m) => m[1]!));
  return new Set([...GLOBAL_BOOLEAN, ...GLOBAL_FLAGS, ...(c.booleans ?? []), ...(c.flags ?? []), ...shown]);
}

/** The refusal for the first flag in `o` that `c` does not take, naming the nearest it does; undefined when every flag is known. */
export function unknownFlag(c: Command, o: Options): string | undefined {
  const known = acceptedFlags(c);
  if (!c.ids) known.delete("ids");
  const bad = [...o.flags, ...o.values.keys()].find((k) => !known.has(k));
  if (bad === undefined) return undefined;
  const near = nearest(bad, [...known]);
  return `hs: ${typedAs(c)} does not take --${bad}${near ? ` (did you mean --${near}?)` : ""}`;
}

/** What is typed for a command and the words after it: its own name, or what took a dropped name's place (NS-1016). `lease ids` is `lane ids`: the word is said once. */
export function typedAs(c: Pick<Command, "name" | "gone">, words: string[] = []): string {
  if (!c.gone) return [c.name, ...words].join(" ");
  const [head, tail = ""] = c.gone.split("…");
  const rest = head!.endsWith(` ${words[0]}`) ? words.slice(1) : words;
  return [head!.trim(), ...rest, tail.trim()].filter(Boolean).join(" ");
}

/** The refusal of a dropped name. */
export const isGone = (c: Command, typed: string, words: string[] = []): string => `hs: hs ${typed} is gone; type hs ${typedAs(c, words)}`;

/** The command whose help page shows this one. */
export const pageOf = (c: Command): string => (c.gone ?? c.name).split(" ")[0]!;

/** The refusal for a flag given without the value it takes, which was dropped without a word; `none` are the flags that take none. */
export function valueless(c: Command, o: Options, none: Set<string>): string | undefined {
  // One that means something alone for this command is shown so in its usage: [--json|--count].
  const alone = (k: string) => c.usage.some((l) => new RegExp(`--${k}(?=[\\]|]|\\s{2}|$)`).test(l));
  const bad = [...o.flags].find((k) => !none.has(k) && !alone(k));
  return bad && `hs: --${bad} needs a value; hs help ${pageOf(c)} shows which`;
}

/**
 * The commands a day is made of, by what a person wants to do: what they would say first, the instruments after
 * (docs/design/2026-12-24-five-verbs.md). A name the registry lacks is skipped.
 */
export const EVERYDAY: Record<string, string[]> = {
  "say it": ["note", "bug", "feature", "decide"],
  "know it": ["next", "context", "info", "check"],
  "do it": ["lane", "land", "sprint"],
  "look around": ["show", "set", "register", "atlas", "readiness"],
  "set up": ["init", "verify"],
};

/** The frozen commands: hidden from help, still run by name (docs/decisions/2026-12-09-haystack-alone.md). */
export const FROZEN: string[] = [];

/** The porcelain that exists in this registry, in order. */
export function porcelain(r: Registry): Command[] {
  return Object.values(EVERYDAY).flat().flatMap((n) => r.find(n) ?? []);
}

/** The last line of bare `hs`: where to go next. */
export const HELP_LINE = "  hs help · what you can ask and do, on one screen";

/** What somebody wants, in their words, and what to type for it (NS-1079). A test holds each line to a use its command takes, and the whole to one screen. */
export const WANTS: Record<string, [want: string, type: string][]> = {
  "find out": [
    ["where things stand", "hs"],
    ["what to do next, and why", "hs next"],
    ["what to know before changing a file, or taking an item", "hs context PATH"],
    ["what a name means: an item, a file, a lane, a word", "hs info NAME"],
    ["one item, as it is written", "hs show ID"],
    ["what is broken, one a line", "hs defects list"],
    ["what is wanted, one a line", "hs features list"],
    ["what the product does, and what proves it", "hs atlas"],
  ],
  "write down": [
    ["something is wrong", "hs bug 'what is wrong'"],
    ["something is wanted", "hs feature 'what it should do'"],
    ["anything else, to sort out later", "hs note 'your words'"],
    ["what was decided, and why", "hs decide 'the ruling' --because 'why' --apply"],
    ["an item is done, or matters more", "hs set ID --state closed --reason 'why' --apply"],
  ],
  "make sure": [
    ["each promise still has its test, and no number got worse", "hs verify"],
    ["each promise is true: runs the tests that prove them", "hs check"],
  ],
  "work beside others": [
    ["a working copy of your own", "hs lane add NAME"],
    ["put it on the main branch, once its checks pass", "hs land NAME"],
    ["what this sprint is for, and how far it is", "hs sprint"],
  ],
};

/** The repository's own words, when it has any. */
const ownWords = (aliases: Record<string, string>): string[] => {
  const own = Object.entries(aliases);
  return own.length ? ["this repository's own words (the [alias] section of .haystack)", "", ...own.map(([n, t]) => `  ${n.padEnd(12)}= hs ${t}`), ""] : [];
};

/** `hs help`: one screen of what you may want and what to type (NS-1079). `hs help all` is every command. */
export function helpScreen(aliases: Record<string, string> = {}): string {
  const wide = Math.max(...Object.values(WANTS).flat().map(([want]) => want.length));
  return [
    "hs — what is open, what is promised, and whether it is still true",
    "",
    ...Object.entries(WANTS).flatMap(([head, rows]) => [head, ...rows.map(([want, type]) => `  ${want.padEnd(wide)}  ${type}`), ""]),
    ...ownWords(aliases),
    "bug, feature and note write at once; set and decide only show what they would do, until you add --apply.",
    "more: hs help COMMAND · hs help ideas · hs help all · hs init · any report --json, or --compact for an agent",
  ].join("\n");
}

/** `hs help all`: the porcelain first, then every listed command by family. */
export function helpAll(r: Registry, aliases: Record<string, string> = {}): string {
  const out = ["hs — repository appliance", "", "  hs [--root PATH] <command>        hs help COMMAND shows one command's page", "", "start here — hs (or hs status) shows where things stand", ""];
  for (const [want, names] of Object.entries(EVERYDAY)) {
    out.push(`  ${want}`);
    for (const c of names.flatMap((n) => r.find(n) ?? [])) out.push(`    ${c.name.padEnd(10)}${c.summary}`);
  }
  out.push("");
  for (const [f, about] of Object.entries(FAMILIES)) {
    const cmds = r.all.filter((c) => c.family === f && !c.hidden);
    if (!cmds.length) continue;
    out.push(`${f} — ${about}`, "");
    for (const c of cmds) for (const l of c.usage) out.push(`  ${l}${c.experimental && l === c.usage[0] ? "   (experimental)" : ""}`);
    out.push("");
  }
  out.push(...ownWords(aliases));
  out.push("Frozen commands still run by name (docs/decisions/2026-12-09-haystack-alone.md); hs help frozen lists them.", "");
  out.push("Mutations are dry runs unless --apply is given.");
  return out.join("\n");
}

/** `hs help frozen`: the commands that are hidden and still run. */
export function helpFrozen(r: Registry): string {
  const out = ["hs — frozen commands: hidden from help, still run by name (docs/decisions/2026-12-09-haystack-alone.md)", ""];
  for (const n of FROZEN) {
    const c = r.find(n);
    if (c) out.push(`  ${c.name.padEnd(12)}${c.summary}`);
  }
  out.push("", "hs help COMMAND shows a page.");
  return out.join("\n");
}

/** `hs help COMMAND`: its page. */
export function manPage(c: Command, r: Registry, now?: string): string {
  const near = r.all.filter((x) => x.family === c.family && x !== c && !x.hidden && !c.see?.includes(x.name)).map((x) => `hs ${x.name}`);
  const made = [c.reads?.length ? `kernel ${c.reads.join(", ")}` : "", c.asks?.length ? `facts ${c.asks.join(", ")}` : "", c.beyond?.length ? `no plumbing gives ${c.beyond.join(", ")}` : ""].filter(Boolean).join(" · ");
  return [
    `hs ${c.name} — ${c.summary}`,
    ...(now ? [`  now       hs ${now}; this name still works`] : []),
    "",
    ...c.usage.map((l) => (l.startsWith(" ") ? `     ${l}` : `  hs ${l}`)),
    "",
    `  family    ${c.family}: ${FAMILIES[c.family]}${c.experimental ? " (experimental: may change or go; not for a required gate)" : ""}`,
    `  mode      ${c.mode}: ${MODES[c.mode]}`,
    ...(made || !c.facts?.length ? [`  needs     ${made || "nothing of the repository"}`] : []),
    ...(c.facts?.length ? [`  tables    ${c.facts.join(", ")}: hs facts TABLE gives the same; this command reads them itself`] : []),
    ...(c.acts?.length ? [`  does      ${c.acts.join(", ")}`] : []),
    ...(c.examples?.length ? ["", ...c.examples.map((e, i) => `  ${(i ? "" : "examples").padEnd(10)}hs ${e}`)] : []),
    ...(c.ids ? [`  ids       --ids prints the ids alone, one a line${Object.keys(c.ids).some(Boolean) ? ` (${Object.keys(c.ids).map((w) => `hs ${c.name}${w && ` ${w}`}`).join(", ")})` : ""}; a command that takes ids reads them from stdin as -`] : []),
    ...(Object.keys(c.aspects ?? {}).length ? [`  words     ${Object.entries(c.aspects!).map(([w, by]) => (by && by !== "here" ? `${w} (hs ${by})` : w)).join(", ")}`] : []),
    ...(c.see?.length ? [`  see also  ${c.see.map((s) => `hs ${s}`).join(", ")}`] : []),
    ...(near.length ? [`  near      ${near.join(", ")}`] : []),
    ...(c.aliases?.length ? [`  aliases   ${c.aliases.join(", ")}`] : []),
    ...Object.entries(c.undo ?? {}).map(([w, u], i) => `  ${(i ? "" : "undo").padEnd(10)}${w ? `${w} ↔ ` : ""}${u.startsWith("none:") ? u : `hs ${u}`}`),
    ...(c.plumbing
      ? [
          `  surface   plumbing: --json carries "schema": ${c.plumbing.schema}${c.plumbing.json === "ndjson" ? " on its final line (the receipt)" : " at the top level"}`,
          ...Object.entries(c.plumbing.exits).map(([code, what], i) => `  ${(i ? "" : "exits").padEnd(10)}${code}  ${what}`),
        ]
      : [`  exits     0  done · 1  ${c.mode === "check" ? "a check failed" : "it could not do what was asked"} · 2  not a use of the command, or hs itself failed`]),
  ].join("\n");
}

/** What a listed command lacks of its man page (NS-326): a summary, usage, a group, one to three examples that start with its own name, and see-also names the registry holds. Empty when whole. */
export function manFaults(r: Registry): string[] {
  const faults: string[] = [];
  for (const c of r.all) {
    if (c.hidden) continue;
    if (!c.summary?.trim()) faults.push(`${c.name}: no summary`);
    if (!c.usage?.length) faults.push(`${c.name}: no usage`);
    if (!(c.group in GROUPS)) faults.push(`${c.name}: no group`);
    if (!(c.family in FAMILIES)) faults.push(`${c.name}: no family`);
    const ex = c.examples ?? [];
    if (ex.length < 1 || ex.length > 3) faults.push(`${c.name}: needs one to three examples (has ${ex.length})`);
    for (const e of ex) if (e !== c.name && !e.startsWith(`${c.name} `)) faults.push(`${c.name}: example "${e}" does not start with "${c.name}"`);
    if (!c.see?.length) faults.push(`${c.name}: no see-also`);
    for (const n of c.see ?? []) if (n !== "help" && !r.find(n)) faults.push(`${c.name}: see-also names ${n}, which is not a command`);
  }
  return faults;
}

/** The other halves a listed command lacks (NS-662): a verb that makes something and names no undo, an undo that is not a use of any command, and a verb that undoes what nothing makes. */
export function pairFaults(r: Registry): string[] {
  const faults: string[] = [];
  const undone = new Set<string>();
  const listed = r.all.filter((c) => !c.hidden);
  for (const c of listed) {
    for (const v of DOING) if (takesWord(c, v) && !c.undo?.[v]) faults.push(`${c.name} ${v}: names no undo (what takes it back, or "none: why")`);
    for (const [v, u] of Object.entries(c.undo ?? {})) {
      if (v && !takesWord(c, v)) faults.push(`${c.name}: undo is given for ${v}, which its usage does not show`);
      const [use, why] = [u.split(":")[0]!.trim(), u.slice(u.indexOf(":") + 1).trim()];
      if (!u.includes(":") || !why) faults.push(`${c.name} ${v}: its undo does not say what happens, or why there is none`);
      if (use === "none") continue;
      const [name, word] = use.split(" ");
      const other = r.find(name!);
      if (!other || (word && !takesWord(other, word))) faults.push(`${c.name} ${v}: its undo, hs ${use}, is not a command`);
      undone.add(use);
    }
  }
  for (const c of listed) for (const v of UNDOING) if (takesWord(c, v) && !undone.has(`${c.name} ${v}`)) faults.push(`${c.name} ${v}: undoes something no command says it makes`);
  return faults;
}

/** The nearest listed command words to a mistyped one: its nearest by edit distance, if any. */
export function nearestCommands(r: Registry, word: string): string[] {
  const words = r.all.filter((c) => !c.hidden).flatMap((c) => [c.name, ...(c.aliases ?? [])]);
  const n = nearest(word, words);
  return n ? [n] : [];
}

/** docs/haystack/commands.md: every listed command, by family, with its page (generated; scripts/gen-commands.ts). */
export function commandsDoc(r: Registry): string {
  const out = [
    "# Commands",
    "",
    "<!-- GENERATED by `bun scripts/gen-commands.ts` from the command registry (NS-326). Do not edit: change the command's file. -->",
    "",
    "`hs help` is one screen of what to ask and do, `hs help all` lists these, `hs help NAME` prints a page. Mutations are dry runs unless `--apply` is given.",
    "",
  ];
  for (const [f, about] of Object.entries(FAMILIES)) {
    const cmds = ordered(r.all.filter((c) => c.family === f && !c.hidden));
    if (!cmds.length) continue;
    out.push(`## ${f}`, "", about, "");
    for (const c of cmds) out.push(`- [\`hs ${c.name}\`](#hs-${c.name}): ${c.summary}`);
    out.push("");
  }
  for (const c of ordered(r.all.filter((x) => !x.hidden))) out.push(`### hs ${c.name}`, "", "```", manPage(c, r), "```", "");
  return out.join("\n");
}
