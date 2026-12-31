// The frame every report is drawn in (docs/design/2026-12-23-terminal-frame.md): a name, what it is about, and aspects
// that are each a word to type next. A report is data; only this file pads, wraps and paints one.

import { GLOSS, unexplained } from "./gloss.ts";
import { colourOn, inline, meter, paint, sparkline, type Role } from "./style.ts";

export type Mark = "✓" | "✗" | "?";

export interface Aspect {
  /** The word to type after the command to see it in full. */
  name: string;
  /** The repository gave this name (a stream's, a trend's), so it is not explained as one of our words. */
  theirs?: boolean;
  /** One emoji before the name, for a report short enough to be read at a glance: all of its aspects have one, or none. */
  icon?: string;
  mark?: Mark;
  /** What is so: one phrase, or parts, which wrap between themselves. */
  value: string | string[];
  /** Lines under it, in its own column. */
  lines?: string[];
}

export interface Frame {
  name: string;
  /** Only a report that judges has one. */
  mark?: Mark;
  /** The repository, said first in every title (NS-844), where `about` does not already begin with it. */
  place?: string;
  /** What it is about: the repository, a sprint, a mission. */
  about: string;
  /** Sentences before the aspects. */
  lede?: string[];
  /** Those are the repository's own words, a sprint's goal, and not ours to explain. */
  quoted?: true;
  aspects: Aspect[];
  /** The widest name its aspects can have, where some are not always there: the column then never moves. */
  wide?: number;
  /** Lines after them. */
  after?: string[];
  /** The one number a report is about, drawn large in place of its title at a terminal. A pipe gets the title. */
  dial?: Dial;
}

export interface Dial {
  /** 0 to 100. */
  score: number;
  /** What the number is of: "47% ready". */
  says: string;
  /** Whose number it is, and when. */
  about: string;
  /** The readings before this one, oldest first, and this one last. */
  trend?: number[];
  /** What to say beside it in place of the word for the number (wordFor), and in which colour. */
  verdict?: { word: string; role: "pass" | "fail" | "unknown" };
}

/** One word for a share of a hundred, the same bands wherever one is said (hs help readiness lists them). */
export const wordFor = (score: number) => (score >= 85 ? "thriving" : score >= 70 ? "healthy" : score >= 55 ? "fair" : score >= 40 ? "strained" : "ailing");

/** Digits three rows tall. */
const BIG = [["█▀█", "█ █", "▀▀▀"], ["▀█ ", " █ ", "▀▀▀"], ["▀▀█", "█▀▀", "▀▀▀"], ["▀▀█", " ▀█", "▀▀▀"], ["█ █", "▀▀█", "  ▀"], ["█▀▀", "▀▀█", "▀▀▀"], ["█▀▀", "█▀█", "▀▀▀"], ["▀▀█", "  █", "  ▀"], ["█▀█", "█▀█", "▀▀▀"], ["█▀█", "▀▀█", "▀▀▀"]];
const DIAL_TREND = 12;

function drawDial(d: Dial, as: (role: Role, s: string) => string): string[] {
  const role: Role = d.verdict?.role ?? (d.score >= 70 ? "pass" : d.score >= 40 ? "unknown" : "fail");
  const trend = d.trend?.slice(-DIAL_TREND) ?? [];
  const beside = [`${as(role, d.verdict?.word ?? wordFor(d.score).toUpperCase())}  ${d.says}`, as("aside", d.about), trend.length > 1 ? `${as(role, sparkline(trend))} ${as("aside", `last ${trend.length}`)}` : ""];
  return ["", ...beside.map((b, row) => `   ${as(role, [...String(d.score)].map((n) => BIG[Number(n)]![row]).join(" "))}    ${b}`.trimEnd()), ""];
}

/** A command as far as the frame goes: its name, and its words (commands/registry.ts `aspects`). */
export interface Worded { name: string; aspects?: Record<string, string> }
/** The word opens in place: its part of the report, alone. */
const HERE = "here";

/** Where it is drawn. Without `columns` nothing wraps: a pipe gets one line for each aspect. */
export interface Surface { columns?: number; colour?: boolean }

const ROLE: Record<Mark, Role> = { "✓": "pass", "✗": "fail", "?": "unknown" };
/** The narrowest column a value is wrapped in; on a terminal narrower than this allows, it is left to the terminal. */
const LEAST = 24;

/** Text in lines of at most `width`: broken between the parts of a list, or between words. */
export function wrap(value: string | string[], width: number): string[] {
  const parts = typeof value === "string" ? value.split(" ") : value;
  const by = typeof value === "string" ? " " : " · ";
  if (width < LEAST) return [parts.join(by)];
  const out: string[] = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (last !== undefined && Bun.stringWidth(last + by + p) <= width) out[out.length - 1] = last + by + p;
    // A part too long for a line of its own breaks between its words.
    else out.push(...(typeof value !== "string" && Bun.stringWidth(p) > width ? wrap(p, width) : [p]));
  }
  return out.length ? out : [""];
}

/** The reports of its own a command has that this one does not show: the rest of the way in. A part that is absent has nothing to say, and is not offered. */
const wordsBeyond = (f: Frame, c?: Pick<Worded, "aspects">) => Object.keys(c?.aspects ?? {}).filter((w) => c!.aspects![w] === "" && !f.aspects.some((a) => a.name === w));

export function draw(f: Frame, command?: Worded, on: Surface = {}): string {
  const say = on.colour ? inline : (s: string) => s;
  const as = (role: Role, s: string) => (on.colour ? paint(role, s) : s);
  const iconed = f.aspects.some((a) => a.icon);
  const lead = (a: Aspect) => (iconed ? `${a.icon ?? ""}${" ".repeat(3 - Bun.stringWidth(a.icon ?? ""))}` : "");
  const pad = Math.max(8, f.wide ?? 0, ...f.aspects.map((a) => a.name.length)) + 1 + (iconed ? 3 : 0);
  const room = on.columns ? on.columns - pad - 2 : Infinity;
  const under = " ".repeat(pad + 2);
  const fit = (v: string | string[], width = room) => wrap(v, width).map(say);
  const [about, ...rest] = fit(f.place ? `${f.place} · ${f.about}` : f.about, room + pad - f.name.length - (f.mark ? 2 : 0));
  const out = [`${f.mark ? `${as(ROLE[f.mark], f.mark)} ` : ""}${as("heading", f.name)}  ${about}`, ...rest.map((l) => `${" ".repeat(f.name.length + 2)}${l}`)];
  if (f.dial && on.columns) out.splice(0, out.length, ...drawDial(f.dial, as));
  for (const l of f.lede ?? []) out.push(...fit(l, room + pad).map((x) => `  ${x}`));
  for (const a of f.aspects) {
    const mark = a.mark ? `${as(ROLE[a.mark], a.mark)} ` : "";
    const [first, ...rest] = fit(a.value, a.mark ? room - 2 : room);
    out.push(`  ${lead(a)}${as(command?.aspects && a.name in command.aspects ? "id" : "aside", a.name)}${" ".repeat(pad - a.name.length - (iconed ? 3 : 0))}${mark}${first}`.trimEnd());
    for (const l of rest) out.push(`${under}${a.mark ? "  " : ""}${l}`);
    for (const l of a.lines ?? []) out.push(...fit(l).map((x) => `${under}${x}`));
  }
  const more = wordsBeyond(f, command);
  if (command && more.length) {
    const lines = wrap([`hs ${command.name} ${more[0]}`, ...more.slice(1)], room);
    const hint = "(or any word above)";
    if (f.aspects.length) Bun.stringWidth(`${lines.at(-1)}   ${hint}`) <= room ? (lines[lines.length - 1] += `   ${hint}`) : lines.push(hint);
    lines.forEach((l, n) => out.push(`${n ? under : `  ${as("aside", "more")}${" ".repeat(pad - 4)}`}${as("aside", l)}`));
  }
  for (const l of f.after ?? []) out.push(...fit(l, room + pad).map((x) => (x ? `  ${x}` : "")));
  // The front page says what our own nouns mean, where it has not (NS-864). One part alone was asked for by someone who read that.
  const nouns = command ? unexplained([...(f.place ? [f.about] : f.about.split(" · ").slice(1)), ...(f.quoted ? [] : (f.lede ?? [])), ...f.aspects.flatMap((a) => [a.theirs ? "" : a.name, ...[a.value].flat(), ...(a.lines ?? [])]), ...(f.after ?? [])].join("\n")) : [];
  // In brackets, so that it is not taken for one more word to type.
  if (nouns.length) out.push(...wrap(`(${nouns.map((w) => `${w}: ${GLOSS[w]}`).join("; ")})`, room + pad).map((l) => `  ${as("aside", l)}`));
  return out.join("\n");
}

/** One aspect alone: its parts, one a line, and the lines under it. */
export function only(f: Frame, word: string): Frame {
  if (!f.aspects.length) return f; // a report of nothing says how to start, whatever word was asked for
  const a = f.aspects.find((x) => x.name === word);
  const parts = a ? [a.value].flat() : [`nothing to say of ${word} here`];
  return { name: `${f.name} ${word}`, ...(a?.mark ? { mark: a.mark } : {}), ...(f.place ? { place: f.place } : {}), about: f.about, aspects: [], after: [...parts, ...(a?.lines ?? [])] };
}

/**
 * Draw it on this process's own output: wrapped and coloured at a terminal, plain in a pipe. With `word`, that aspect
 * alone. The exit code: undefined when the word is none of the report's.
 */
export function show(f: Frame, command?: Worded, word?: string): number | undefined {
  if (word !== undefined && command?.aspects?.[word] !== HERE) return undefined;
  console.log(draw(word === undefined ? f : only(f, word), word === undefined ? command : undefined, { colour: colourOn(), columns: process.stdout.isTTY ? process.stdout.columns : undefined }));
  return 0;
}

/** How much of a whole is so, said one way everywhere: the bar, then the numbers and the word for it. */
export const share = (done: number, total: number, word = "done"): string => `${meter(done, total)} ${done} of ${total} ${word}`;

/** What is counted at a glance, and its one icon everywhere (docs/design/2026-12-23-a-report-is-brief.md). */
export const ICONS = { defects: "🐞", features: "✨", debt: "🧱", capabilities: "🧭", measures: "📏" } as const;

/** How many of a list a front page shows. */
export const FEW = 8;
/** A list in one screen: its first few as lines, then how many more and what prints them all (`again`, after "hs"). `whole` cuts nothing. */
export function listed<T>(all: T[], line: (x: T) => string, again: string, on: { whole?: boolean; most?: number } = {}): string[] {
  const most = on.most ?? FEW;
  // One more line is shorter than saying that there is one more.
  const shown = on.whole || all.length <= most + 1 ? all : all.slice(0, most);
  return [...shown.map(line), ...(shown.length < all.length ? [`… ${all.length - shown.length} more: hs ${again}`] : [])];
}

/** A command inside a sentence: from "hs" to the punctuation or the column's gap that ends it. */
const COMMAND = /(?<![\w./-])hs [^;,()·"`→]*?(?= {2}|[;,()·"`→]|[.:](?: |$)|$)/g;

/** A title in one line: cut at a word, so an id is told from its neighbours and nothing wraps. A command is whole or gone (NS-768): the cut goes before it. */
export function clause(raw: string, width = 88): string {
  // A register's own emphasis is for its page, not for a line of a list.
  const text = raw.replace(/\*\*/g, "");
  if (Bun.stringWidth(text) <= width) return text;
  const cut = text.slice(0, width - 1);
  const at = cut.lastIndexOf(" ");
  let end = at > width / 2 ? at : cut.length;
  // Where the command is all there is after an id, that cut would leave nothing: there the words stay.
  for (const c of text.matchAll(COMMAND)) if (!/^([A-Z]+-\d+\s*)?$/.test(text.slice(0, c.index)) && c.index < end && end <= c.index + c[0].length) end = c.index;
  return `${text.slice(0, end).replace(/[\s,;:.(–—→`"…-]+$/, "")}…`;
}

/** The one line of --short: what it is a number of, then the counts. For a prompt or a status bar, so never over 80 columns. */
export const short = (...parts: (string | false | undefined)[]): string => clause(parts.filter(Boolean).join("  "), 80);

/** A time in the unit that fits it. */
export const elapsed = (ms: number) => (ms < 1 ? `${Math.round(ms * 1000)}µs` : ms < 1000 ? `${Math.round(ms)}ms` : ms < 60_000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`);

/** `hs COMMAND WORD` where another command answers the word: what to run in its place, with everything typed after it. */
export function dug(command: Pick<Worded, "aspects">, word: string | undefined, argv: string[]): string[] | undefined {
  const target = word === undefined ? undefined : Object.entries(command.aspects ?? {}).find(([w]) => w === word)?.[1];
  if (!target || target === HERE) return undefined;
  const at = argv.indexOf(word!);
  const before = argv.slice(0, at).filter((a) => a === "--json" || a === "--fresh" || a === "--pure");
  return [...target.split(" "), ...argv.slice(at + 1), ...before];
}
