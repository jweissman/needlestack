#!/usr/bin/env bun
// hs — the repository appliance. One stable way for people, agents and Space
// Needle to address repository procedure.
//
// The commands live in one registry (commands/, NS-295): each is a plain object with a group, a mode, a summary,
// its help lines and what it is made of. This file finds the root, reads the options, and dispatches.

import { moveOf, movedCall, moveTarget } from "./commands/moves.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { findRoot } from "../../../packages/protocol/src/index.ts";
import { resolve } from "./capabilities.ts";
import type { RunContext } from "./execute.ts";
import type { Call } from "./commands/registry.ts";
import { loadHandlers } from "./handlers.ts";
import { COMMANDS } from "./commands/index.ts";
import { context, options, runCapability } from "./commands/kit.ts";
import { booleanFlags, helpAll, helpFrozen, manPage, porcelainLine, unknownFlag } from "./commands/registry.ts";
import { IDEAS, START } from "./commands/texts.ts";
import { linkScheme, linkStdout } from "./links.ts";
import { styleOutput } from "./style.ts";

// Capabilities and gate rules above core register themselves before anything is dispatched (NS-308).
loadHandlers();

/** `hs help`, `hs help all`, `hs help COMMAND` and `hs COMMAND --help`. */
function help(words: string[]): { text: string; code: number } {
  const [first, second] = words;
  const topic = first === "help" ? second : first;
  if (!topic || topic === "all") return { text: helpAll(COMMANDS), code: 0 };
  if (topic === "frozen" && first === "help") return { text: helpFrozen(COMMANDS), code: 0 };
  if (topic === "ideas" && first === "help") return { text: IDEAS, code: 0 };
  const c = COMMANDS.find(topic);
  // An unknown name exits 2, like an unknown flag (NS-474).
  return c ? { text: manPage(c), code: 0 } : { text: `hs: no command "${topic}"\n\n${START}`, code: 2 };
}

async function main(argv: string[]): Promise<number> {
  // The nearest .haystack; before there is one, the repository's top (where .git is).
  let root = existsSync(join(findRoot(process.cwd(), ".haystack"), ".haystack")) ? findRoot(process.cwd(), ".haystack") : findRoot(process.cwd(), ".git");
  if (argv[0] === "--root") {
    root = argv[1] ?? root;
    argv = argv.slice(2);
  }
  const o = options(argv, booleanFlags(COMMANDS));
  // Register ids print as links to their row on a terminal (NS-442); piped output and --json stay plain.
  const scheme = linkScheme(o.flags.has("json"));
  if (scheme) linkStdout(root, scheme);
  // Bare `hs` in a repository is where things stand; anywhere else it is the way in.
  const bare = !o.words.length && !o.flags.has("version") && !o.flags.has("help");
  const inRepo = existsSync(join(root, ".haystack")) || existsSync(join(root, ".git"));
  if (bare && !inRepo) {
    console.log(START);
    return 0;
  }
  const [subject = o.flags.has("version") ? "version" : bare ? "stats" : "help", action, name] = o.words;
  if (subject === "help" || o.flags.has("help")) {
    const h = help(o.words);
    (h.code ? console.error : console.log)(h.text);
    return h.code;
  }
  if (subject === "version" || o.flags.has("version")) {
    // The version a repository pins, and the revision it was built from (NS-273).
    const { toolVersion } = await import("./execute.ts");
    const t = toolVersion();
    console.log(`hs ${t.version} (${t.revision})`);
    return 0;
  }
  let command = COMMANDS.find(subject);
  // A pure run reads no local state and writes none (NS-297): set before anything resolves the state directory.
  // This process only: the checks it starts (bun test, providers) keep their own state as usual.
  if (o.flags.has("pure") && command?.context !== false) (await import("./state.ts")).setPure(true);
  let ctx: Promise<RunContext> | undefined;
  let call: Call = { commands: COMMANDS, root, o, json: o.flags.has("json"), subject, action, name, context: () => (ctx ??= context(root, o.flags.has("fresh"), o.flags.has("json"))) };

  // NS-500: a command that moved under another runs as itself: its flags, output and exit code are what its old name gave.
  const move = command ? moveOf(command.name, o) : undefined;
  if (command && move) {
    call = movedCall(call, move);
    command = moveTarget(COMMANDS, move);
  }
  if (command) {
    // A flag the command does not take is refused before it runs (NS-467). Support tasks and capabilities pass their words through, below.
    const refused = unknownFlag(command, call.o);
    if (refused) {
      console.error(refused);
      return 2;
    }
    const started = performance.now();
    const code = await command.run(call);
    if (bare && code === 0 && !call.json) console.log(porcelainLine(COMMANDS));
    // Every command says how long it took (NS-482), on stderr and only at a terminal: scripts and --json read nothing new.
    if (process.stderr.isTTY && !call.json) console.error(`\x1b[2mhs ${command.name}: ${((performance.now() - started) / 1000).toFixed(2)}s\x1b[0m`);
    if (code !== undefined) return code;
    console.error(`hs: that is not a use of ${command.name}\n\n${manPage(command)}`);
    return 2;
  }
  const c = await call.context();
  if (resolve(c.config, subject) && subject.includes(":")) return runCapability(c, subject, o, o.words.slice(1));
  // The repository's own support by its own name: `hs test` is repo:test, `hs release v2` is repo:release v2.
  if (c.config.support?.[subject]) return runCapability(c, `repo:${subject}`, o, o.words.slice(1));
  console.error(`hs: no command or support task "${subject}"\n\n${START}`);
  return 2;
}

try {
  styleOutput(process.argv.slice(2));
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`hs: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
}
