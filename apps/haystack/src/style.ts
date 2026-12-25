// hs output style (NS-483, docs/design/2026-12-11-output.md): one palette, applied at the edge.
// Colour is on at a terminal, off under NO_COLOR, forced on under FORCE_COLOR (not "0"). A line that already holds an
// escape is left as its command styled it.

import { format } from "node:util";

const ESC = "\x1b[";
export const ROLES = {
  pass: `${ESC}32m`,
  fail: `${ESC}31m`,
  unknown: `${ESC}33m`,
  heading: `${ESC}1m`,
  id: `${ESC}36m`,
  command: `${ESC}1m`,
  aside: `${ESC}2m`,
} as const;
export type Role = keyof typeof ROLES;
const RESET = `${ESC}0m`;

/** Whether output to this stream is coloured. */
export function colourOn(stream: { isTTY?: boolean } = process.stdout, env = process.env): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0") return true;
  return !!stream.isTTY;
}

export const paint = (role: Role, text: string) => `${ROLES[role]}${text}${RESET}`;

const ID = /\b([A-Z][A-Z0-9]{0,5}-\d+[a-z]?)\b/g;
// A command: hs, its subcommand, then only what reads as arguments (flags, quoted text, PLACEHOLDERS, IDs, paths), not prose.
const HS = /((?<![\w-])`?hs [a-z][\w:.-]*(?: [a-z][\w:-]*)?(?: (?:--?[\w-]+(?:=\S+)?|"[^"]*"|[A-Z][A-Z0-9_]+(?:-\d+[a-z]?)?|[\w.-]*[/.][\w./-]+|\d+))*`?)/g;

/** One line, styled by the shape of what it says. */
export function styleLine(line: string): string {
  if (!line || line.includes("\x1b")) return line;
  const lead = /^(\s*(?:[•›-]\s+)?)/.exec(line)![1]!;
  const body = line.slice(lead.length);
  // The trailer (revision, runner, version, time) is the last line: dim, whole.
  if (/^at [0-9a-f]{7,}\S* on \S+/.test(line) || /^at worktree on /.test(line)) return paint("aside", line);
  // The porcelain line that ends bare `hs`: dim, whole.
  if (/^\s+hs help · /.test(line)) return paint("aside", line);
  // A comment, an aside line, or progress: dim, whole.
  if (/^#/.test(body) || /^›/.test(line.trim())) return paint("aside", line);
  // A verdict or a finding: its mark and the words around it.
  const mark = /^([✓✗?·])(\s)/.exec(body);
  if (mark) {
    const role: Role = mark[1] === "✓" ? "pass" : mark[1] === "✗" ? "fail" : mark[1] === "?" ? "unknown" : "aside";
    const rest = inline(body.slice(2));
    const trailer = / (at [0-9a-f]{7,}\S* on \S+.*)$/.exec(rest);
    const said = trailer ? rest.slice(0, trailer.index) : rest;
    // A verdict at the margin is the headline: bold. A finding under it is not.
    const head = !lead && /^[\w:. -]+(?::| passed| failed)/.test(body.slice(2)) ? paint("heading", said) : said;
    return `${lead}${paint(role, mark[1]!)} ${trailer ? `${head} ${paint("aside", trailer[1]!)}` : head}`;
  }
  // A section heading: an all-caps word at the start of a line.
  const head = /^([A-Z][A-Z ]{2,}[A-Z])(\s{2,}|$)(.*)$/.exec(line);
  if (head) return `${paint("heading", head[1]!)}${head[2]}${inline(head[3]!)}`;
  // A label line ("  next: …", "  why: …").
  const label = /^(\s+)(next|why|kinds|open by|roles|age|pace|oldest|last \d+d|health|ready|work|gates|more|sprint|stale|notes|landing|census|ratchets|measure|facts|unseen)(\s*:?\s+)(.*)$/.exec(line);
  if (label) return `${label[1]}${paint("aside", label[2]! + label[3]!)}${inline(label[4]!)}`;
  return lead + inline(body);
}

/** Inside a line: verdict words, IDs, commands, parenthesised asides. */
export function inline(text: string): string {
  return text
    .replace(/(^|\s)([✓✗])(?=\s)/g, (_m, a, k) => a + paint(k === "✓" ? "pass" : "fail", k))
    .replace(/(^|\s)\?(?= \S)/g, (_m, a) => a + paint("unknown", "?"))
    .replace(/█+/g, (m) => paint("pass", m))
    .replace(/░+/g, (m) => paint("aside", m))
    .replace(HS, (m) => paint("command", m))
    .replace(/(?<!\b(?:no longer|not|nothing|none) )\b(passed|improved|holds)\b/g, (m) => paint("pass", m))
    .replace(/\b(failed|regressed|does not hold|disappeared)\b/g, (m) => paint("fail", m))
    .replace(/\b(unknown|not observed|not run)\b/g, (m) => paint("unknown", m))
    .replace(ID, (m) => paint("id", m))
    .replace(/(\([^()\x1b]*\))/g, (m) => paint("aside", m));
}

export const styleText = (text: string) => text.split("\n").map(styleLine).join("\n");

/** Colour at the edge: every line a command prints through console passes styleText, when its stream is coloured and
 *  the output is not --json. hs reads FORCE_COLOR once and does not pass it on: a test suite or git that hs runs would
 *  colour the output hs reads back (a ratchet read nothing in the first recorded scene). */
export function styleOutput(argv: string[], env: Record<string, string | undefined> = process.env, out = process.stdout, err = process.stderr): void {
  const json = argv.includes("--json");
  const onOut = !json && colourOn(out, env);
  const onErr = !json && colourOn(err, env);
  delete env.FORCE_COLOR;
  if (onOut) {
    const log = console.log.bind(console);
    console.log = (...a: unknown[]) => log(styleText(format(...a)));
  }
  if (onErr) {
    const error = console.error.bind(console);
    console.error = (...a: unknown[]) => error(styleText(format(...a)));
  }
}

/** How much of a whole, as ten cells. It is full only when all is done, and empty only when nothing is: 586 of 599 is not a full bar. The native hs has the same (sprint.rs). */
export function meter(done: number, total: number, width = 10): string {
  const full = !total || done <= 0 ? 0 : done >= total ? width : Math.min(width - 1, Math.max(1, Math.round((done / total) * width)));
  return `${"█".repeat(full)}${"░".repeat(width - full)}`;
}

const BARS = "▁▂▃▄▅▆▇█";
/** A row of numbers as bars, from the least of them to the most. */
export function sparkline(values: number[]): string {
  if (!values.length) return "";
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return values.map((v) => (hi === lo ? BARS[3] : BARS[Math.round(((v - lo) / (hi - lo)) * (BARS.length - 1))])).join("");
}

/** How long ago an ISO time was, in words a person reads at a glance. */
export const since = (at: string, now = Date.now()) => {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  return s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)}m ago` : s < 129600 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;
};
