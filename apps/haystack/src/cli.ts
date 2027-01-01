#!/usr/bin/env bun
// hs — the repository appliance. One stable way for people, agents and Space
// Needle to address repository procedure.
//
// The commands live in one registry (commands/, NS-295): each is a plain object with a group, a mode, a summary,
// its help lines and what it is made of. This file finds the root, reads the options, and dispatches.

import { moveOf, movedCall, moveTarget, nowOf } from "./commands/moves.ts";
import { existsSync } from "node:fs";
import { basename, join, resolve as resolvePath } from "node:path";
import { findRoot, readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { resolve } from "./capabilities.ts";
import type { RunContext } from "./run-context.ts";
import type { Call, Command } from "./commands/registry.ts";
import { loadHandlers } from "./handlers.ts";
import { COMMANDS } from "./commands/index.ts";
import { context, options, runTask, GLOBAL_BOOLEAN } from "./commands/kit.ts";
import { applySynonyms, booleanFlags, helpAll, helpFrozen, helpScreen, manPage, nearestCommands, isGone, HELP_LINE, typedAs, unknownFlag, valueless } from "./commands/registry.ts";
import { shapeOf, unknownWord } from "./commands/words.ts";
import { expandAlias } from "./aliases.ts";
import { unreadProviders, unreadSources } from "./register-unread.ts";
import { IDEAS, ideaOf, START, TOPICS, topicOf } from "./commands/texts.ts";
import { noteInvocation, noteStart } from "./invocations.ts";
import { type Envelope, enveloped, takeTold } from "./envelope.ts";
import { dug, elapsed } from "./frame.ts";
import { answer } from "./report.ts";
import { memoScope, snapshotScope } from "./gitmemo.ts";
import { headOf } from "./head.ts";
import { colourOn, paint, styleOutput } from "./style.ts";
import { said } from "./went-wrong.ts";
import { RunItYourself, taken } from "./stays.ts";
import { staleLines } from "./staleness.ts"; // also registers how reads bring a provider up to date (NS-520)

const SAYS_UNREAD = new Set(["next", "doctor", "attention"]);

// Capabilities and gate rules above core register themselves before anything is dispatched (NS-308).
loadHandlers();

let [answers, mayMiss] = [false, false];
/** What was said of something missing, so that a file of the register that is gone is said once, by the command or else below. */
let heard = "";
const listen = () => {
  for (const way of ["log", "error"] as const) {
    const say = console[way];
    console[way] = (...words: unknown[]) => {
      heard += words.filter((w) => typeof w === "string" && /PARTIAL|missing|unreadable/.test(w)).join("\n");
      say(...words);
    };
  }
};
/** NS-797: an answer about a register that was not read says so, whichever command gave it, and also a refusal: "no item X" may be only that (NS-827). */
const sayUnread = () => {
  if (!answers) return;
  if (mayMiss) for (const u of unreadProviders()) console.error(`hs: the register was not read, so what is above leaves it out: ${u}; hs verify runs the provider`);
  // A count of a register that is not all there is wrong and looks right (NS-950).
  for (const u of unreadSources()) if (!heard.includes(u.split(" is ")[0]!)) console.error(`hs: the register is not all here, so what is above leaves some of it out: ${u}`);
};

/** One line for a word that is no command (NS-326): the nearest command or commands, if any, and where the list is. */
function unknownCommand(word: string, what = "command"): string {
  // The word for running one's tests is no command of hs's until the repository says what it runs (NS-1164): nothing is near it.
  if (["test", "tests", "build"].includes(word) && what !== "command") return `hs: this repository has no task "${word}": hs init proposes the ones it finds, or write [support.${word}] command = "…" in .haystack`;
  const near = nearestCommands(COMMANDS, word);
  return `hs: no ${what} "${word}"${near.length ? ` (did you mean hs ${near.join(", hs ")}?)` : ""}; hs help all lists every command`;
}

/** `hs help`, `hs help all`, `hs help COMMAND` and `hs COMMAND --help`. */
async function help(words: string[], root: string): Promise<{ text: string; code: number }> {
  const [first, second] = words;
  const asked = first === "help" ? second : first;
  const topic = asked === "status" && !COMMANDS.find("status") ? "stats" : asked; // bare hs, as it is typed (NS-327)
  if (!topic || topic === "all") {
    // The repository's own words, when there is a .haystack that reads (help works without one).
    const aliases = await readHaystackConfig(root).then((c) => c.alias ?? {}, () => ({}));
    return { text: topic ? helpAll(COMMANDS, aliases) : helpScreen(aliases), code: 0 };
  }
  // hs help COMMAND WORD is that command's page where WORD is one of its own; any other word is refused and not dropped (NS-763).
  const more = first === "help" ? words.slice(2) : [];
  const about = COMMANDS.find(topic);
  if (about?.name === "ideas") return { text: IDEAS, code: 0 };
  // A word the help itself uses is explained, whether or not a command once had its name (NS-1098).
  const said = about?.gone ? (topicOf(topic) ?? ideaOf(topic)) : undefined;
  if (about?.gone) return said ? { text: `${said}\n\n  hs ${typedAs(about, [])} shows yours`, code: 0 } : { text: isGone(about, topic), code: 2 };
  const stray = more.length ? (about ? unknownWord(about, more) : `hs: hs help ${topic} does not take "${more[0]}"`) : undefined;
  if (stray) return { text: stray, code: 2 };
  if (topic === "frozen" && first === "help") return { text: helpFrozen(COMMANDS), code: 0 };
  const c = COMMANDS.find(topic);
  // hs defects and hs features are commands, and their words are still explained: the definition, then the page (NS-938).
  const idea = c && !TOPICS[c.name] ? undefined : topicOf(topic);
  if (idea) return { text: c ? `${idea}\n\n${manPage(c, COMMANDS)}` : idea, code: 0 };
  // An unknown name exits 2, like an unknown flag (NS-474).
  return c ? { text: manPage(c, COMMANDS, nowOf(c)), code: 0 } : { text: unknownCommand(topic), code: 2 };
}

/** Run a command and, where it returned a report, answer with it. */
/** Runs it. One that only shows has one view of what it reads, whichever parts of it ask (NS-1076). */
const ran = async (command: Command, call: Call): Promise<number | undefined> => {
  const run = async () => answer(await command.run(call), call);
  return command.mode === "show" ? snapshotScope(() => memoScope(run)) : run();
};

/**
 * --json is JSON or it is refused (NS-843): a report that would print a sentence there says so on stderr and exits 2, so no program reads prose with
 * an exit code of 0. Only what a command that only reads (`strict`) prints first is looked at; one that acts has acted by then, and its answer is not
 * taken away. An answer of one document gets the envelope (NS-845); a stream of them, one a line, stays as it is and is not held back.
 */
async function inJson(command: Command, root: string, report: string, { strict, compact }: { strict: boolean; compact: boolean }, run: () => Promise<number | undefined>): Promise<number | undefined> {
  const log = console.log;
  const cut = compact ? (await import("./compact.ts")).compactText : (text: string) => text;
  let answer: string | undefined, event: string | undefined;
  takeTold();
  console.log = (...said: unknown[]) => {
    if (answer === undefined) {
      const first = String(said[0] ?? "");
      // With --compact a run's events are not said, and its receipt is one answer like another (NS-1134).
      if (compact && first.startsWith('{"type":"event"')) return void (event = first);
      if (compact && event) return void ((event = undefined), (answer = first));
      if (/^\s*[{[]/.test(first) && !first.startsWith('{"type":"event"')) return void (answer = first);
      console.log = log;
      if (strict && !/^\s*(?:["{]|(?:-?\d[\d.eE+-]*|null|true|false)\s*$)/.test(first)) throw new Error(`hs ${command.name}: there is no JSON for this. It says: ${first.split("\n")[0]!.trim()}`);
      return log(...said);
    }
    console.log = log;
    log(answer); // a stream, a record to a line: it is read as far as is wanted, and --compact cuts none of it, but for a receipt's events (above)
    answer = undefined;
    log(...said);
  };
  let done = false;
  try {
    const code = await run();
    done = true;
    return code;
  } finally {
    console.log = log;
    if (event) log(event); // it ended with no receipt
    if (answer !== undefined) {
      const { about = [], ...known } = takeTold();
      const gaps = [...unreadProviders(), ...unreadSources()];
      const e: Envelope = { report, about: [basename(resolvePath(root)), ...about], at: { revision: headOf(root) }, ...known, ...(gaps.length ? { gaps } : {}) };
      log(done ? cut(enveloped(answer, e)) : answer);
    }
  }
}

/** The words and flags of this call without --json and where it ran: what to type to see the report itself. */
const typed = (argv: string[]) => argv.filter((a) => a !== "--json" && a !== "--compact").join(" ");

async function main(argv: string[], expandingAliases = true): Promise<number> {
  // The nearest .haystack; before there is one, the repository's top (where .git is).
  let root = existsSync(join(findRoot(process.cwd(), ".haystack"), ".haystack")) ? findRoot(process.cwd(), ".haystack") : findRoot(process.cwd(), ".git");
  if (argv[0] === "--root") {
    root = argv[1] ?? root;
    argv = argv.slice(2);
  }
  if (argv[0] === "--update") argv = ["update", ...argv.slice(1)]; // as people type it (NS-679)
  let o = options(argv, booleanFlags(COMMANDS));
  // --root means the same after the command as before it. It was accepted there and ignored, so a write went to the repository hs was run in.
  if (o.flags.has("root")) throw new Error("--root needs a directory");
  // Whole, since it is also linked to and run in from elsewhere: under --root . a throwaway worktree's node_modules pointed nowhere (NS-1006).
  root = resolvePath(o.values.get("root")?.at(-1) ?? root);
  // `hs status` is bare `hs`, because people type it first (NS-327); a command of that name would win.
  if (o.words[0] === "status" && !COMMANDS.find("status")) o = { ...o, words: o.words.slice(1) };
  if (o.flags.has("compact")) o = { ...o, flags: new Set([...o.flags, "json"]) }; // --json, with its long lists cut (NS-1104)
  // Register ids print as links to their row on a terminal (NS-442); piped output and --json stay plain.
  if (process.stdout.isTTY || process.env.HAYSTACK_LINKS) {
    const { linkScheme, linkStdout } = await import("./links.ts");
    const scheme = linkScheme(o.flags.has("json"));
    if (scheme) linkStdout(root, scheme);
  }
  // Bare `hs` in a repository is where things stand; anywhere else it is the way in.
  const bare = !o.words.length && !o.flags.has("version") && !o.flags.has("help");
  const inRepo = existsSync(join(root, ".haystack")) || existsSync(join(root, ".git"));
  if (bare && !inRepo) {
    console.log(START);
    return 0;
  }
  let [subject = o.flags.has("version") ? "version" : bare ? "stats" : "help", action, name] = o.words;
  // `hs COMMAND help` is its page too (NS-744).
  if (subject === "help" || o.flags.has("help") || (action === "help" && !name && COMMANDS.find(subject))) {
    const h = await help(o.words, root);
    (h.code ? console.error : console.log)(h.text);
    return h.code;
  }
  if (subject === "version" || o.flags.has("version")) {
    // The version a repository pins, and the revision it was built from (NS-273).
    const { toolVersion } = await import("./version.ts");
    const t = toolVersion();
    console.log(`hs ${t.version} (${t.revision})`);
    return 0;
  }
  let command = COMMANDS.find(subject);
  if (command?.gone) { // the word is free again: the repository's own task or alias of that name runs
    if (!(await readHaystackConfig(root).then((c) => c.support?.[subject] ?? c.alias?.[subject], () => undefined))) return console.error(isGone(command, subject, argv.slice(argv.indexOf(subject) + 1))), 2;
    command = undefined;
  }
  // The synonyms, once, for every command (NS-327): rm, ls, new and --match, where the command teaches the long form.
  if (command) {
    o = applySynonyms(command, o);
    [, action, name] = o.words;
  }
  // A pure run reads no local state and writes none (NS-297): set before anything resolves the state directory.
  // This process only: the checks it starts (bun test, providers) keep their own state as usual.
  if (o.flags.has("pure") && command?.context !== false) (await import("./state.ts")).setPure(true);
  let ctx: Promise<RunContext> | undefined;
  let call: Call = { commands: COMMANDS, root, o, json: o.flags.has("json"), subject, action, name, context: () => (ctx ??= context(root, o.flags.has("fresh"), o.flags.has("json"))) };

  // NS-500: a command that moved under another runs as itself: its flags, output and exit code are what its old name gave.
  const now = command && nowOf(command);
  const move = command ? moveOf(command.name, o) : undefined;
  if (command && move) {
    call = movedCall(call, move);
    command = moveTarget(COMMANDS, move);
  }
  // Every aspect of a report is a word to type next; one that another command answers runs as that command.
  const next = command && dug(command, call.action, argv);
  if (next) return main(["--root", root, ...next], false);
  if (command) {
    // A flag the command does not take is refused before it runs (NS-467). A task of the repository is asked below.
    const refused = unknownFlag(command, call.o) ?? valueless(command, call.o, new Set([...GLOBAL_BOOLEAN, ...booleanFlags(COMMANDS)]));
    if (refused) {
      console.error(refused);
      return 2;
    }
    // `-` is the ids on stdin, for any command (NS-663). None is nothing to do: never "every item".
    if (call.o.words.includes("-")) {
      if (process.stdin.isTTY) throw new Error("- reads ids from stdin: pipe them in (hs register --state open --ids | hs show -)");
      const { withIds } = await import("./commands/ids.ts");
      const words = withIds(call.o.words, await Bun.stdin.text());
      if (words.length < call.o.words.length) return 0;
      call = { ...call, o: { ...call.o, words }, action: words[1], name: words[2] };
    }
    // So is a word it has no place for (NS-763): it would be answered as if it were not there.
    const stray = unknownWord(command, call.o.words.slice(1));
    if (stray) {
      console.error(stray);
      return 2;
    }
    const noted = command.mode !== "serve";
    if (noted) noteStart(root, shapeOf(command, call.o));
    let code: number | undefined;
    try {
      code = await (call.o.flags.has("ids") ? (await import("./commands/ids.ts")).idsOnly(command, call, ran) : call.json && command.mode !== "serve" ? inJson(command, root, typed(argv) || "stats", { strict: command.mode === "show" || command.mode === "check" || (command.mode === "plan" && !call.action && !call.o.flags.has("apply")), compact: call.o.flags.has("compact") }, () => ran(command!, call)) : ran(command, call));
    } finally {
      // Its time counts from the start of the process: that is what a native answer would save. One that threw has no code yet: 2.
      if (noted) noteInvocation(root, shapeOf(command, call.o), taken(), code ?? 2);
      answers = (["show", "plan"].includes(command.mode) || (command.mode === "write" && !!command.reads?.includes("items")) || (command.name === "assess" && (call.json || call.o.flags.has("ids"))));
      mayMiss = answers && !SAYS_UNREAD.has(command.name);
    }
    if (code !== undefined) sayUnread();
    if (bare && code === 0 && !call.json) console.log(HELP_LINE);
    // Every command says how long it took (NS-482), on stderr and only at a terminal: scripts and --json read nothing new.
    if (process.stderr.isTTY && !call.json) {
      if (now) console.error(`hs: hs ${subject} is now hs ${now}; this name still works`);
      const took = `  ${elapsed(taken())}`;
      console.error(colourOn(process.stderr) ? paint("aside", took) : took);
    }
    if (code !== undefined) return code;
    console.error(`hs: that is not a use of ${command.name}\n\n${manPage(command, COMMANDS)}`);
    return 2;
  }
  const c = await call.context();
  // A repository alias (NS-327): the target is hs argv, run with the user's own words after it. It cannot point at another alias.
  if (expandingAliases && !command && !c.config.support?.[subject]) {
    const expanded = expandAlias(c.config, argv, subject);
    if (expanded) return main(["--root", root, ...expanded], false);
  }
  if (resolve(c.config, subject) && subject.includes(":")) return runTask(c, subject, subject, o);
  // The repository's own support by its own name: `hs test` is repo:test, `hs release v2` is repo:release v2.
  if (c.config.support?.[subject]) return o.flags.has("last") ? main(["--root", root, "support", ...argv], false) : runTask(c, subject, `repo:${subject}`, o);
  // An idea is explained, not refused; with anything more it is a command that is not there.
  const idea = topicOf(subject);
  if (idea && (!action || (action === "help" && !name))) {
    console.log(idea);
    return 0;
  }
  console.error(idea ? `hs: ${subject} is an idea and not a command; hs help ${subject} explains it` : unknownCommand(subject, "command or support task"));
  return 2;
}

/** One command, whole: what it prints and its exit code. */
export async function once(argv: string[]): Promise<number> {
  [answers, mayMiss, heard] = [false, false, ""];
  listen();
  try {
    styleOutput(argv);
    return await main(argv);
  } catch (error) {
    if (error instanceof RunItYourself) throw error; // the process that stays was asked for something that runs a command
    console.error(`hs: ${said(error)}`);
    sayUnread();
    return 2;
  } finally {
    for (const line of staleLines()) console.error(colourOn(process.stderr) ? paint("aside", line) : line);
  }
}

if (process.argv[2] === "stay" && process.argv[3]?.endsWith(".sock")) await (await import("./stay-answer.ts")).start(process.argv[3], once);
else process.exitCode = await once(process.argv.slice(2));
