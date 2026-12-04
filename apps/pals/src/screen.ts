// The pals terminal, full screen. It takes over the window (the alternate screen, so the shell comes back as it
// was) and draws one frame from the room's view model (view.ts), the same one the page draws:
//
//   ╭ header ─ the space, its topic, the time ───────────────╮
//   the room: what was said, scrolling (PgUp / PgDn)
//   the thinking line
//   ╭─ you ───────────────────────────────────────────────╮
//   │ ❯ what you are typing                                │
//   ╰──────────────────────────────── say something · /help ╯
//   🐸♪ 🦦• 🐢ᶻ …   the tray: every pal, always (Tab shows names)
//
// Modals (/help, /todo, /pins) open over the room; Esc closes them. Like the line terminal it replaces, it can
// only show and send words: a pal still has no way to act through it.

import { displayWidth } from "../../../packages/postbox/src/names.ts";
import { face, rule } from "./look.ts";
import { COMMANDS } from "./manual.ts";
import type { ChatIO, Ink } from "./tui.ts";
import type { RGB } from "./themes.ts";
import type { RoomView } from "./view.ts";

const ESC = /\x1b\[[0-9;?]*[a-zA-Z]/y;
/** Keys in what a terminal sends: escape sequences, control keys, and runs of printable text. */
const KEYS = /\x1b\[[0-9;]*[~A-Za-z]|\x1bO[A-Z]|\x1b|[\x00-\x1f\x7f]|[^\x00-\x1f\x7f\x1b]+/g;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** A styled line cut to `width` columns (escape codes kept, never split), padded with spaces when `pad`. */
export function fit(s: string, width: number, pad = false): string {
  return cut(s, 0, width, pad);
}

/** The columns [from, to) of a styled line, escape codes kept (a wide character astride an edge becomes a space). */
export function cut(s: string, from: number, to: number, pad = false): string {
  const width = to;
  let out = "";
  let w = 0;
  let k = 0;
  while (k < s.length) {
    ESC.lastIndex = k;
    const m = ESC.exec(s);
    if (m) {
      out += m[0];
      k += m[0].length;
      continue;
    }
    const next = s.slice(k).search(/\x1b\[/);
    const run = next === -1 ? s.slice(k) : s.slice(k, k + next);
    for (const { segment } of segmenter.segment(run)) {
      const cw = displayWidth(segment);
      if (w + cw > width) return `${out}\x1b[0m${pad ? " ".repeat(width - w) : ""}`;
      out += w >= from ? segment : w + cw > from ? " ".repeat(w + cw - from) : "";
      w += cw;
    }
    k += run.length;
  }
  return pad ? out + " ".repeat(Math.max(0, width - Math.max(w, from))) : out;
}

const plainWidth = (s: string) => displayWidth(s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, ""));

/** What may come next as you type: slash commands at the start, pals after an @ (with @all). */
export interface Suggestions {
  /** The span of the input the chosen item replaces. */
  from: number;
  to: number;
  items: { insert: string; label: string; about: string }[];
  selected: number;
}

/**
 * Suggestions for the word at the cursor: `/ne` → /news and /nudge with what each does; `@ri` → Riley. Nothing once
 * the word is complete and followed by a space, so the box is there only while it helps.
 */
export function suggest(input: string, cursor: number, pals: { name: string; display: string }[], selected = 0): Suggestions | null {
  const chars = [...input];
  let from = cursor;
  while (from > 0 && !/\s/.test(chars[from - 1]!)) from--;
  const word = chars.slice(from, cursor).join("").toLowerCase();
  let items: Suggestions["items"] = [];
  if (word.startsWith("/") && !chars.slice(0, from).join("").trim()) {
    // "/topic TEXT · /pin TEXT" is two commands; each is offered by its own word.
    const all = COMMANDS.flatMap(([label, about]) => label.split(" · ").filter((l) => l.startsWith("/")).map((l) => ({ label: l, about })));
    items = all.filter((c) => c.label.split(" ")[0]!.startsWith(word)).map((c) => ({ insert: `${c.label.split(" ")[0]} `, label: c.label, about: c.about }));
  } else if (word.startsWith("@")) {
    const handle = (p: { name: string; display: string }) => `@${p.display.replace(/\s+/g, "").toLowerCase()}`;
    const everyone = [{ insert: "@all ", label: "@all", about: "everyone: a short conversation, not a report from each" }];
    const one = pals.filter((p) => handle(p).startsWith(word) || `@${p.name}`.startsWith(word)).map((p) => ({ insert: `${handle(p)} `, label: handle(p), about: p.name }));
    items = [...everyone.filter((e) => e.label.startsWith(word)), ...one];
  }
  // A word already complete needs no box.
  if (!items.length || (items.length === 1 && items[0]!.insert.trim() === word)) return null;
  return { from, to: cursor, items: items.slice(0, 8), selected: Math.max(0, Math.min(selected, Math.min(items.length, 8) - 1)) };
}

/** The suggestions box: a small rounded card that floats just above the input, the chosen line lit. */
export function suggestBox(sg: Suggestions, width: number, accent: RGB, quiet: RGB): string[] {
  const w = Math.min(width - 2, Math.max(...sg.items.map((x) => plainWidth(x.label) + 3 + Math.min(48, plainWidth(x.about)))) + 4);
  const rows = sg.items.map((x, k) => {
    const text = `${x.label}  ${fg(quiet, fit(x.about, Math.max(0, w - 6 - plainWidth(x.label)), false))}`;
    const line = fit(` ${text}`, w - 2, true);
    return `${fg(accent, "│")}${k === sg.selected ? `\x1b[7m${line}\x1b[27m` : line}${fg(accent, "│")}`;
  });
  const keys = " ↑↓ · tab · esc ";
  return [fg(accent, `╭${"─".repeat(Math.max(0, w - 2))}╮`), ...rows, fg(accent, `╰${"─".repeat(Math.max(0, w - 3 - keys.length))}`) + fg(quiet, keys) + fg(accent, "─╯")];
}

export interface Frame {
  rows: number;
  cols: number;
  transcript: string[];
  /** Lines scrolled up from the bottom. */
  scroll: number;
  status: string | null;
  input: string;
  cursor: number;
  trayOpen: boolean;
  view: RoomView;
  modal?: { title: string; lines: string[]; offset: number };
  /** Slash commands or pals that may come next, over the bottom of the room. */
  suggestions?: Suggestions | null;
  you: string;
  now?: Date;
}

const fg = (c: RGB, s: string) => `\x1b[38;2;${c[0]};${c[1]};${c[2]}m${s}\x1b[39m`;
const bg = (c: RGB, s: string) => `\x1b[48;2;${c[0]};${c[1]};${c[2]}m${s}\x1b[49m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[22m`;
const INK: Ink = { on: true, fg, bold, dim: (s) => `\x1b[2m${s}\x1b[22m` };

const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const sup = (n: number) => [...String(n)].map((d) => SUP[Number(d)]).join("");

/** The tray: every pal, always. Closed, a face and how it is; open, its name and what it keeps too. */
export function tray(v: RoomView, width: number, open: boolean): string[] {
  const q = v.theme.quiet;
  const cells = v.tray.map((p) => {
    // A thinking pal's dots come and go with the frames; a chatty one's note is in its colour.
    const sign = p.mood === "thinking" ? fg(p.rgb, ["·  ", "·· ", "···", " ··", "  ·", "   "][Math.floor(Date.now() / 180) % 6]!) : p.mood === "chatty" ? fg(p.rgb, p.sign) : fg(q, p.sign);
    const name = p.mood === "asleep" || p.mood === "dozing" ? fg(q, p.display) : fg(p.rgb, p.display);
    // Closed, the keeper's open items are a small count by its face.
    const count = !open && p.note && /^\d+ to do$/.test(p.note) ? fg(p.rgb, sup(Number.parseInt(p.note, 10))) : "";
    const text = open ? `${face(p)} ${name} ${sign}${p.note ? fg(q, ` ${p.note}`) : ""}` : `${face(p)}${sign}${count}`;
    return text;
  });
  const sep = open ? "   " : "  ";
  const rows: string[] = [];
  let line = "";
  for (const c of cells) {
    if (line && plainWidth(line) + sep.length + plainWidth(c) > width) (rows.push(line), (line = c));
    else line = line ? line + sep + c : c;
  }
  if (line) rows.push(line);
  const people = v.people.length ? fg(q, `  ·  ${v.people.join(", ")} here`) : "";
  const key = fg(q, open ? "  ·  tab hides names" : "  ·  tab");
  const last = rows.length - 1;
  if (last >= 0 && plainWidth(rows[last]!) + plainWidth(people + key) <= width) rows[last] += people + key;
  return rows;
}

/** The input box: a rounded frame in the theme's accent, your words with a cursor, and a hint under it. */
export function inputBox(f: Pick<Frame, "input" | "cursor" | "you" | "view" | "cols" | "status">, width: number): string[] {
  const t = f.view.theme;
  const inner = width - 4;
  const label = ` ${f.you} `;
  const top = fg(t.accent, `╭─${label}${"─".repeat(Math.max(0, width - 3 - label.length))}╮`);
  const chars = [...f.input];
  const room = inner - 3;
  const start = Math.max(0, f.cursor - room + 1);
  const shown = chars.slice(start, start + room);
  const at = f.cursor - start;
  const typed = f.input
    ? shown.map((c, k) => (k === at ? `\x1b[7m${c}\x1b[27m` : c)).join("") + (at >= shown.length ? "\x1b[7m \x1b[27m" : "")
    : `\x1b[7m \x1b[27m${fg(t.quiet, ` ${f.view.hint}`)}`;
  const middle = `${fg(t.accent, "│")} ${fg(t.accent, "❯")} ${fit(typed, room + 2, true)}${fg(t.accent, "│")}`;
  const hint = " enter to send · pgup/pgdn scroll · esc · ctrl-c to leave ";
  const bottom = fg(t.accent, `╰${"─".repeat(Math.max(0, width - 2 - hint.length - 1))}`) + fg(t.quiet, hint) + fg(t.accent, "─╯");
  return [top, middle, width > hint.length + 8 ? bottom : fg(t.accent, `╰${"─".repeat(width - 2)}╯`)];
}

/** The header: a tinted band with the space, its topic and the time. */
export function header(v: RoomView, width: number, now = new Date()): string[] {
  const t = v.theme;
  const when = now.toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }).toLowerCase();
  const title = `${fg(t.accent, "✦")} ${bold(v.space.title)}${v.space.topic ? fg(t.quiet, `  ${v.space.topic}`) : ""}`;
  const right = fg(t.quiet, `${t.name} · ${when} `);
  const gap = Math.max(1, width - 1 - plainWidth(title) - plainWidth(right));
  const band = fit(` ${title}${" ".repeat(gap)}${right}`, width, true);
  const pins = v.space.pins.slice(-2).map((p) => fit(fg(t.quiet, `  📌 ${p}`), width, true));
  return [bg(t.ground, band), ...pins.map((p) => bg(t.ground, p)), rule(v.tray.map((p) => p.rgb).concat([t.glow]), width, INK, "─")];
}

/** A modal over the room: a rounded box, centred, with a title; the rest of the frame stays behind it. */
export function modalBox(m: NonNullable<Frame["modal"]>, rows: number, cols: number, accent: RGB, quiet: RGB): { top: number; left: number; lines: string[] } {
  const width = Math.min(cols - 4, Math.max(40, ...m.lines.map((l) => plainWidth(l) + 4), plainWidth(m.title) + 8));
  const room = Math.max(3, rows - 6);
  const body = wrapColumns(m.lines, width - 4).slice(m.offset, m.offset + room);
  const more = wrapColumns(m.lines, width - 4).length > m.offset + room;
  const top = fg(accent, `╭─ ${bold(m.title)} ${"─".repeat(Math.max(0, width - 5 - plainWidth(m.title)))}╮`);
  const foot = more ? " ↓ more · esc " : " esc ";
  const bottom = fg(accent, `╰${"─".repeat(Math.max(0, width - 3 - foot.length))}`) + fg(quiet, foot) + fg(accent, "─╯");
  const lines = [top, `${fg(accent, "│")}${" ".repeat(width - 2)}${fg(accent, "│")}`, ...body.map((l) => `${fg(accent, "│")} ${fit(l, width - 4, true)} ${fg(accent, "│")}`), `${fg(accent, "│")}${" ".repeat(width - 2)}${fg(accent, "│")}`, bottom];
  return { top: Math.max(1, Math.floor((rows - lines.length) / 2)), left: Math.max(0, Math.floor((cols - width) / 2)), lines };
}

/**
 * Lines wrapped to `width`: a line too long is broken at a space, and what follows hangs under its second column
 * (where a run of two spaces starts the description: "/help      this list"). Colour is kept on lines that fit.
 */
export function wrapColumns(lines: string[], width: number): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (plainWidth(line) <= width) {
      out.push(line);
      continue;
    }
    const plain = line.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");
    const hang = Math.min(width - 10, Math.max(plain.search(/\S/), (/^\s*\S+\s{2,}/.exec(plain)?.[0].length ?? 0)));
    let rest = plain;
    let first = true;
    while (rest) {
      const room = first ? width : width - hang;
      let piece = rest;
      if (displayWidth(piece) > room) {
        const at = rest.lastIndexOf(" ", room);
        piece = rest.slice(0, at > hang / 2 ? at : room);
      }
      out.push(first ? piece : `${" ".repeat(hang)}${piece}`);
      rest = rest.slice(piece.length).trimStart();
      first = false;
    }
  }
  return out;
}

/**
 * A portrait for one pal: an aura in its colour (a radial glow of background cells, brightest at the face), the face
 * at the centre, its name and how it is beneath. `width` columns by `rows` rows.
 */
export function portrait(p: NonNullable<RoomView["portrait"]>, width: number, rows: number, ground: RGB, t = Date.now()): string[] {
  const cy = Math.floor(rows * 0.42);
  const cx = width / 2;
  const breath = 0.9 + 0.1 * Math.sin(t / 1100);
  const out: string[] = [];
  for (let r = 0; r < rows; r++) {
    let line = "";
    for (let c = 0; c < width; c++) {
      // Cells are about twice as tall as wide: stretch the rows so the glow is round.
      const d = Math.hypot((c - cx) / (width * 0.5), ((r - cy) * 2.1) / (width * 0.5)) / breath;
      const k = Math.max(0, 1 - d) ** 1.6;
      const col = ground.map((g, n) => Math.round(g + (p.rgb[n]! - g) * k * 0.85)) as RGB;
      line += `\x1b[48;2;${col[0]};${col[1]};${col[2]}m `;
    }
    out.push(`${line}\x1b[49m`);
  }
  // The face, then the name and its mood, centred over the glow.
  const put = (row: number, text: string, style = "") => {
    if (row < 0 || row >= rows) return;
    const w = displayWidth(text.replace(/\x1b\[[0-9;]*m/g, ""));
    const at = Math.max(0, Math.floor((width - w) / 2));
    out[row] = `${cut(out[row]!, 0, at)}${style}${text}\x1b[0m${cut(out[row]!, at + w, width)}`;
  };
  put(cy, `${face(p)}`, "\x1b[1m");
  put(cy + 3, p.display, `\x1b[1m\x1b[38;2;255;255;255m`);
  put(cy + 4, p.mood, "\x1b[38;2;220;220;230m");
  put(cy + 6, p.line, "\x1b[2m\x1b[38;2;200;200;210m");
  return out;
}

/** One whole frame, a line per terminal row. */
export function draw(f: Frame): string[] {
  if (f.view.portrait && f.cols >= 72) return drawPortrait(f);
  const { rows, cols, view: v } = f;
  const top = header(v, cols, f.now);
  const box = inputBox(f, cols);
  const dock = tray(v, cols - 2, f.trayOpen).map((l) => ` ${l}`);
  const status = f.status ?? (f.scroll ? fg(v.theme.quiet, `  ↓ ${f.scroll} more below · pgdn`) : "");
  const room = Math.max(1, rows - top.length - 1 - box.length - dock.length);
  const end = Math.max(0, f.transcript.length - f.scroll);
  const shown = f.transcript.slice(Math.max(0, end - room), end);
  const body = [...Array(room - shown.length).fill(""), ...shown];
  const frame = [...top, ...body, status, ...box, ...dock].slice(0, rows).map((l) => fit(l, cols));
  while (frame.length < rows) frame.push("");
  if (f.suggestions) {
    const card = suggestBox(f.suggestions, cols, v.theme.accent, v.theme.quiet);
    const at = top.length + room + 1 - card.length; // just above the input box
    card.forEach((l, k) => {
      if (at + k >= top.length) frame[at + k] = `  ${l}${cut(frame[at + k]!, 2 + plainWidth(l), cols)}`;
    });
  }
  if (f.modal) {
    const m = modalBox(f.modal, rows, cols, v.theme.accent, v.theme.quiet);
    m.lines.forEach((l, k) => {
      const row = m.top + k;
      // The room shows on either side of the box, dimmed.
      if (row < rows) frame[row] = `\x1b[2m${fit(frame[row]!, m.left, true)}\x1b[0m${l}\x1b[2m${cut(frame[row]!, m.left + plainWidth(l), cols)}\x1b[0m`;
    });
  }
  return frame;
}

export interface Screen extends ChatIO {
  /** The thinking line (null to clear). */
  status(line: string | null): void;
  /** A box over the room until Esc. */
  modal(title: string, lines: string[]): Promise<void>;
  /** The room's view model changed (who is here, the theme, the topic). */
  setView(v: RoomView): void;
  /** Words for the room's width. */
  width(): number;
  close(): void;
}

export function openScreen(o: { you: { name: string; emoji?: string }; view: RoomView; out?: NodeJS.WriteStream; input?: NodeJS.ReadStream }): Screen {
  const out = o.out ?? process.stdout;
  const input = o.input ?? process.stdin;
  const state = { transcript: [""] as string[], scroll: 0, status: null as string | null, input: "", cursor: 0, trayOpen: false, view: o.view, modal: undefined as (NonNullable<Frame["modal"]> & { done?: () => void }) | undefined, pick: 0, hush: false };
  // What may come next as you type (slash commands, pals), unless Esc put it away until the next keystroke.
  const suggestions = () => (state.hush || state.modal ? null : suggest(state.input, state.cursor, state.view.tray, state.pick));
  const history: string[] = [];
  let recall = -1;
  const queue: string[] = [];
  let waiting: ((r: IteratorResult<string>) => void) | null = null;
  let closed = false;
  let scheduled = false;
  let drawn: string[] = [];
  let drawnCols = 0;

  const render = () => {
    scheduled = false;
    if (closed) return;
    const rows = out.rows || 30;
    const cols = out.columns || 90;
    const frame = draw({ rows, cols, ...state, suggestions: suggestions(), you: `${o.you.emoji ?? "🧑"} ${o.you.name}` });
    // Only the rows that changed, in one synchronized write: no flicker, no half frames, little traffic.
    const same = drawn.length === frame.length && drawnCols === cols;
    const changed = frame.map((l, k) => (same && drawn[k] === l ? "" : `\x1b[${k + 1};1H${l}\x1b[0m\x1b[K`)).join("");
    drawn = frame;
    drawnCols = cols;
    if (changed) out.write(`\x1b[?2026h${changed}\x1b[?2026l`);
  };
  const soon = () => {
    if (!scheduled) (scheduled = true), setTimeout(render, 16);
  };

  const submit = (text: string) => {
    if (waiting) {
      const w = waiting;
      waiting = null;
      w({ value: text, done: false });
    } else queue.push(text);
  };
  const end = () => {
    if (closed) return;
    screen.close();
    if (waiting) waiting({ value: undefined, done: true });
  };

  // A chunk from the terminal may hold several keys (fast typing, a paste): one at a time.
  const onData = (data: Buffer) => {
    for (const key of data.toString("utf8").match(KEYS) ?? []) onKey(key);
  };
  const onKey = (s: string) => {
    if (state.modal) {
      const m = state.modal;
      const total = wrapColumns(m.lines, (out.columns || 90) - 8).length;
      if (s === "\x1b[B" || s === "j") m.offset = Math.min(Math.max(0, total - 3), m.offset + 1);
      else if (s === "\x1b[A" || s === "k") m.offset = Math.max(0, m.offset - 1);
      else if (s === "\x1b[6~" || s === " ") m.offset = Math.min(Math.max(0, total - 3), m.offset + 10);
      else if (s === "\x1b[5~") m.offset = Math.max(0, m.offset - 10);
      else if (s === "\x03") return end();
      else {
        const done = m.done;
        state.modal = undefined;
        done?.();
      }
      return soon();
    }
    const chars = [...state.input];
    const set = (next: string[], cursor: number) => ((state.input = next.join("")), (state.cursor = Math.max(0, Math.min(next.length, cursor))));
    // With suggestions showing, the arrows choose, Tab (or Enter on a partial word) completes, Esc puts them away.
    const sg = suggestions();
    if (sg) {
      const n = sg.items.length;
      const complete = () => {
        const chosen = [...sg.items[sg.selected]!.insert];
        set([...chars.slice(0, sg.from), ...chosen, ...chars.slice(sg.to)], sg.from + chosen.length);
        state.pick = 0;
      };
      const word = chars.slice(sg.from, sg.to).join("");
      if (s === "\x1b[A") return ((state.pick = (sg.selected - 1 + n) % n), soon());
      if (s === "\x1b[B") return ((state.pick = (sg.selected + 1) % n), soon());
      if (s === "\t") return (complete(), soon());
      if (s === "\x1b") return ((state.hush = true), soon());
      if ((s === "\r" || s === "\n") && sg.items[sg.selected]!.insert.trim() !== word) return (complete(), soon());
    }
    const before = state.input;
    try {
      onEdit(s, chars, set);
    } finally {
      // A change to what you typed brings suggestions back, starting from the first.
      if (state.input !== before) ((state.pick = 0), (state.hush = false));
    }
    soon();
  };
  const onEdit = (s: string, chars: string[], set: (next: string[], cursor: number) => void) => {
    switch (s) {
      case "\x03":
        if (state.input) set([], 0);
        else return end();
        break;
      case "\x04":
        if (!state.input) return end();
        break;
      case "\r":
      case "\n": {
        const text = state.input;
        set([], 0);
        state.scroll = 0;
        if (text.trim()) (history.push(text), (recall = -1), submit(text));
        break;
      }
      case "\x7f":
      case "\b":
        if (state.cursor > 0) set([...chars.slice(0, state.cursor - 1), ...chars.slice(state.cursor)], state.cursor - 1);
        break;
      case "\x1b[3~":
        set([...chars.slice(0, state.cursor), ...chars.slice(state.cursor + 1)], state.cursor);
        break;
      case "\x1b[D":
        state.cursor = Math.max(0, state.cursor - 1);
        break;
      case "\x1b[C":
        state.cursor = Math.min(chars.length, state.cursor + 1);
        break;
      case "\x01":
      case "\x1b[H":
        state.cursor = 0;
        break;
      case "\x05":
      case "\x1b[F":
        state.cursor = chars.length;
        break;
      case "\x15":
        set(chars.slice(state.cursor), 0);
        break;
      case "\x17": {
        const before = chars.slice(0, state.cursor).join("").replace(/\S+\s*$/, "");
        set([...before, ...chars.slice(state.cursor)], [...before].length);
        break;
      }
      case "\x1b[A":
        if (history.length) {
          recall = recall < 0 ? history.length - 1 : Math.max(0, recall - 1);
          set([...history[recall]!], [...history[recall]!].length);
        }
        break;
      case "\x1b[B":
        if (recall >= 0) {
          recall = recall + 1 < history.length ? recall + 1 : -1;
          const t = recall < 0 ? "" : history[recall]!;
          set([...t], [...t].length);
        }
        break;
      case "\x1b[5~":
        state.scroll = Math.min(Math.max(0, state.transcript.length - 3), state.scroll + Math.max(3, (out.rows || 30) - 10));
        break;
      case "\x1b[6~":
        state.scroll = Math.max(0, state.scroll - Math.max(3, (out.rows || 30) - 10));
        break;
      case "\t":
        state.trayOpen = !state.trayOpen;
        break;
      case "\x0c":
        break;
      case "\x1b":
        state.scroll = 0;
        break;
      default: {
        if (s.startsWith("\x1b")) break; // a key we do not use
        // Typing or a paste: printable characters, a newline in a paste is a space.
        const add = [...s.replace(/[\r\n]+/g, " ").replace(/[\x00-\x1f\x7f]/g, "")];
        if (add.length) set([...chars.slice(0, state.cursor), ...add, ...chars.slice(state.cursor)], state.cursor + add.length);
      }
    }
    soon();
  };

  // What chat writes: lines for the room, a thinking line (\r\x1b[2K… from breathe), or a clear.
  const write = (t: string) => {
    let text = t.replace(/\x1b\[\?25[lh]/g, "");
    if (text.includes("\x1b[2J")) {
      state.transcript = [""];
      text = text.replace(/\x1b\[2J|\x1b\[H/g, "");
    }
    if (text.startsWith("\r\x1b[2K")) {
      const line = text.slice(5);
      state.status = line || null;
      return soon();
    }
    const parts = text.split("\n");
    state.transcript[state.transcript.length - 1] += parts[0]!;
    for (const p of parts.slice(1)) state.transcript.push(p);
    if (state.transcript.length > 4000) state.transcript.splice(0, state.transcript.length - 4000);
    soon();
  };

  const lines: AsyncIterable<string> = {
    [Symbol.asyncIterator]: () => ({
      next: () =>
        closed ? Promise.resolve({ value: undefined, done: true }) : queue.length ? Promise.resolve({ value: queue.shift()!, done: false }) : new Promise((r) => (waiting = r)),
    }),
  };

  const onResize = () => soon();
  const restore = () => out.write("\x1b[?2026l\x1b[0m\x1b[?25h\x1b[?1049l");
  const screen: Screen = {
    you: { name: o.you.name, emoji: o.you.emoji ?? "🧑" },
    tty: true,
    lines,
    write,
    status: (line) => ((state.status = line), soon()),
    modal: (title, body) =>
      new Promise<void>((done) => {
        state.modal = { title, lines: body, offset: 0, done };
        soon();
      }),
    setView: (v) => ((state.view = v), soon()),
    // With a portrait, the talk has the right two-thirds.
    width: () => (state.view.portrait && (out.columns || 90) >= 72 ? Math.floor(((out.columns || 90) * 2) / 3) - 4 : Math.max(40, Math.min((out.columns || 90) - 2, 100))),
    close() {
      if (closed) return;
      closed = true;
      input.off("data", onData);
      out.off("resize", onResize);
      if (input.isTTY) input.setRawMode(false);
      input.pause();
      restore();
    },
  };

  out.write("\x1b[?1049h\x1b[?25l\x1b[H\x1b[2J");
  if (input.isTTY) input.setRawMode(true);
  input.resume();
  input.on("data", onData);
  out.on("resize", onResize);
  process.once("exit", () => screen.close());
  render();
  return screen;
}

/** One pal, talked to alone: the portrait on the left third, the conversation on the right two, the box beneath it. */
function drawPortrait(f: Frame): string[] {
  const { rows, cols, view: v } = f;
  const left = Math.floor(cols / 3);
  const right = cols - left - 1;
  const panel = portrait(v.portrait!, left, rows, v.theme.ground, f.now?.getTime());
  const box = inputBox({ ...f, cols: right }, right);
  const status = f.status ?? (f.scroll ? fg(v.theme.quiet, `  ↓ ${f.scroll} more below · pgdn`) : "");
  const room = Math.max(1, rows - 1 - box.length);
  const end = Math.max(0, f.transcript.length - f.scroll);
  const shown = f.transcript.slice(Math.max(0, end - room), end);
  // The talk sits at the bottom of a dark box, nearest the input.
  const body = [...Array(room - shown.length).fill(""), ...shown, status, ...box].slice(0, rows);
  if (f.suggestions) {
    const card = suggestBox(f.suggestions, right, v.theme.accent, v.theme.quiet);
    card.forEach((l, k) => {
      const at = room + 1 - card.length + k;
      if (at >= 0) body[at] = ` ${l}`;
    });
  }
  const DARK: RGB = [21, 22, 28];
  return panel.map((l, k) => `${l} ${k < rows - box.length ? bg(DARK, fit(body[k] ?? "", right, true)) : fit(body[k] ?? "", right, true)}`);
}
