// Repository aliases (NS-327, docs/design/2026-12-11-vocabulary.md): `[alias] morning = "stats attention"` in .haystack
// maps the repository's word onto an hs command and its arguments. Nothing is implemented twice, and no shell runs:
// the target is split into words and handed back to hs as argv.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";

/** The words hs itself answers to (commands, their aliases, help, version, status), set once at start-up by cli.ts: core does not import the commands. */
let builtin: Set<string> | undefined;
export const setBuiltinWords = (words: Iterable<string>) => (builtin = new Set(words));
export const builtinWords = () => builtin;

/** Words of a target, split on spaces; "double" and 'single' quotes keep spaces inside one word. No expansion of any kind. */
export function splitWords(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
}

/** What is wrong with the repository's aliases: one line each, empty when sound. Without the built-in words (set by the CLI) only the alias-to-alias check can run. */
export function aliasProblems(config: HaystackConfig): { alias: string; problem: string }[] {
  const out: { alias: string; problem: string }[] = [];
  const names = Object.keys(config.alias ?? {});
  for (const [name, target] of Object.entries(config.alias ?? {})) {
    const words = typeof target === "string" ? splitWords(target) : [];
    if (!words.length) {
      out.push({ alias: name, problem: 'must be a string naming an hs command and its arguments (e.g. morning = "stats attention")' });
      continue;
    }
    if (builtin?.has(name)) out.push({ alias: name, problem: `shadows the built-in command ${name}; an alias takes a word hs does not use` });
    if (config.support?.[name]) out.push({ alias: name, problem: `shadows the support task ${name} (support.${name}); an alias takes a word nothing else uses` });
    const head = words[0]!;
    if (names.includes(head)) out.push({ alias: name, problem: `points at another alias (${head}); an alias names an hs command` });
    else if (builtin && !builtin.has(head)) out.push({ alias: name, problem: `points at "${head}", which is not an hs command` });
  }
  return out;
}

/** The argv an alias stands for: the target's words, then the user's own. Only the first word that is the alias is replaced. */
export function expandAlias(config: HaystackConfig, argv: string[], word: string): string[] | undefined {
  const target = config.alias?.[word];
  const at = argv.indexOf(word);
  if (typeof target !== "string" || at < 0) return undefined;
  return [...argv.slice(0, at), ...splitWords(target), ...argv.slice(at + 1)];
}
