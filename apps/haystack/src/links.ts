// Register ids in hs's text output are links to their register line (NS-442): an OSC 8 hyperlink, so the text stays
// "NS-42" and a click opens docs/register.md at the row (vscode://file/ABS:LINE, which VS Code's terminal, iTerm2,
// Ghostty, kitty and WezTerm all open). Only on a terminal: piped output and --json stay plain text.
// HAYSTACK_LINKS=off turns it off; =on forces it (tests, `| less -R`); any other word is the URL scheme (cursor, …).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeHaystackConfig, type HaystackConfig } from "../../../packages/protocol/src/config.ts";
import { expandSources } from "./register.ts";
import { parseRegister } from "./register-parse.ts";

const ID = /\b[A-Z][A-Z0-9]*-\d+\b/g;
const SHAPED = /^[A-Z][A-Z0-9]*-\d+$/;

/** Where each id is written: the source and line of its row. Synchronous, and only read once an id is printed. */
export function idIndex(root: string): Map<string, { source: string; line: number }> {
  const index = new Map<string, { source: string; line: number }>();
  const at = join(root, ".haystack");
  if (!existsSync(at)) return index;
  let config: HaystackConfig;
  try {
    config = normalizeHaystackConfig(Bun.TOML.parse(readFileSync(at, "utf8")) as HaystackConfig);
  } catch {
    return index;
  }
  for (const source of expandSources(root, config.register?.sources)) {
    if (source.startsWith("provider:") || !existsSync(join(root, source))) continue;
    for (const row of parseRegister(readFileSync(join(root, source), "utf8"), source)) {
      const id = SHAPED.test(row.cells.id ?? "") ? row.cells.id! : Object.values(row.cells).find((v) => SHAPED.test(v));
      if (id && !index.has(id)) index.set(id, { source: row.source, line: row.line });
    }
  }
  return index;
}

const osc8 = (url: string, text: string) => `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;

/** `text` with every id the index knows wrapped as a link; text that already holds a link is left alone. */
export function linkify(text: string, root: string, index: Map<string, { source: string; line: number }>, scheme = "vscode"): string {
  if (text.includes("\x1b]8;")) return text;
  return text.replace(ID, (id) => {
    const at = index.get(id);
    return at ? osc8(`${scheme}://file${encodeURI(join(root, at.source))}:${at.line}`, id) : id;
  });
}

/** The scheme to link with, or undefined when ids stay plain: not a terminal, --json, or HAYSTACK_LINKS=off. */
export function linkScheme(json: boolean, env = process.env, tty = !!process.stdout.isTTY): string | undefined {
  const want = (env.HAYSTACK_LINKS ?? "").trim().toLowerCase();
  if (["off", "0", "no", "false"].includes(want)) return undefined;
  if (json) return undefined;
  if (!tty && !["on", "1", "yes", "true"].includes(want)) return undefined;
  return want && !["on", "1", "yes", "true"].includes(want) ? want : "vscode";
}

/** Links ids in everything this process prints to stdout from here on. The index is built on the first id seen. */
export function linkStdout(root: string, scheme: string): void {
  let index: Map<string, { source: string; line: number }> | undefined;
  const link = (s: string) => {
    ID.lastIndex = 0;
    if (!ID.test(s)) return s;
    index ??= idIndex(root);
    return linkify(s, root, index, scheme);
  };
  const log = console.log.bind(console);
  console.log = (...args: unknown[]) => log(...args.map((a) => (typeof a === "string" ? link(a) : a)));
  const write = process.stdout.write.bind(process.stdout) as (chunk: unknown, ...rest: unknown[]) => boolean;
  process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => write(typeof chunk === "string" ? link(chunk) : chunk, ...rest)) as typeof process.stdout.write;
}
