// How the pals look in a terminal. Pure functions from pals and words to lines, so the look can be tested
// without a terminal and kept in one place. The aim is a quiet, well-set room: a title card ruled in the
// household's colours, each pal's name in its colour over words set like a book, a thinking line that breathes,
// and nothing that pretends a pal can do anything but talk.

import { displayWidth, padTo } from "../../../packages/postbox/src/names.ts";
import { displayName, palColor, type Ink, type RGB } from "./tui.ts";
import { newsTrouble } from "./idle.ts";

type Who = { name: string; emoji?: string; display?: string; color?: string };

/**
 * A face a terminal can draw. Emoji joined from two (🐦‍⬛ the raven: a bird and a black square) render as two
 * pictures in many terminals, so outside a page the face is its first picture. PALS_ZWJ=1 keeps the joined one.
 */
export function face(p: { emoji?: string }, env = process.env): string {
  const e = p.emoji ?? "🙂";
  return env.PALS_ZWJ === "1" ? e : e.split("‍")[0]!.replace(/️$/, "") || e;
}

/** Colour between stops, at t in [0, 1]. */
export function blend(stops: RGB[], t: number): RGB {
  if (stops.length === 1) return stops[0]!;
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const k = Math.min(stops.length - 2, Math.floor(x));
  const f = x - k;
  return stops[k]!.map((v, n) => Math.round(v + (stops[k + 1]![n]! - v) * f)) as RGB;
}

/** A hairline the width of the room, shaded through the household's colours. */
export function rule(colors: RGB[], width: number, i: Ink, ch = "─"): string {
  if (!i.on) return ch.repeat(width);
  // Softened toward the background, so the line is a tint and not a stripe.
  const soft = colors.map((c) => c.map((v) => Math.round(v * 0.75 + 30)) as RGB);
  return [...Array(width)].map((_, k) => i.fg(blend(soft, k / Math.max(1, width - 1)), ch)).join("");
}

const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");

/** Faces and names in even columns, as many to a row as fit. */
export function roster(members: Who[], width: number, i: Ink): string[] {
  const cells = members.map((m) => ({ plain: `${face(m)} ${displayName(m)}`, lit: `${face(m)} ${i.fg(palColor(m), displayName(m))}` }));
  const cell = Math.max(...cells.map((c) => displayWidth(c.plain))) + 3;
  const per = Math.max(1, Math.floor(width / cell));
  const rows: string[] = [];
  for (let k = 0; k < cells.length; k += per)
    rows.push(cells.slice(k, k + per).map((c, n, row) => (n === row.length - 1 ? c.lit : c.lit + " ".repeat(cell - displayWidth(c.plain)))).join(""));
  return rows;
}

/** The title card a room opens with. */
export function titleCard(o: { title: string; members: Who[]; mind: string; width: number; when?: Date; i: Ink; note?: string }): string[] {
  const { i, width } = o;
  const inner = width - 4;
  const when = (o.when ?? new Date()).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }).toLowerCase();
  const head = `${i.bold(o.title)}${" ".repeat(Math.max(2, inner - displayWidth(o.title) - displayWidth(when)))}${i.dim(when)}`;
  const colors = o.members.map((m) => palColor(m));
  const n = o.members.length;
  const foot = o.note ?? `${n} pal${n === 1 ? "" : "s"} · ${o.mind} · they can only talk`;
  return ["", `  ${rule(colors, inner, i)}`, `  ${head}`, "", ...roster(o.members, inner, i).map((r) => `  ${r}`), "", `  ${i.dim(foot)}`, `  ${rule(colors, inner, i)}`, ""];
}

/** Words set under a name: wrapped, indented to sit under the name, never under the face. */
export function setWords(text: string, width: number, indent = 5): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const w of para.split(/\s+/).filter(Boolean)) {
      if (line && displayWidth(line) + 1 + displayWidth(w) > width - indent) (out.push(line), (line = w));
      else line = line ? `${line} ${w}` : w;
    }
    out.push(line);
  }
  return out.map((l) => (l ? " ".repeat(indent) + l : ""));
}

/** A pal's name line: its face, its name in its colour, and a quiet aside (to whom, or when). */
export function nameLine(p: Who, i: Ink, aside = ""): string {
  return `  ${face(p)} ${i.bold(i.fg(palColor(p), displayName(p)))}${aside ? `  ${i.dim(aside)}` : ""}`;
}

/** A message: the name line (unless the same pal goes on), then the words. */
export function message(p: Who, body: string, o: { width: number; i: Ink; continues?: boolean; aside?: string }): string[] {
  return [...(o.continues ? [] : [nameLine(p, o.i, o.aside)]), ...setWords(body, o.width)];
}

/** What a person said, set apart: a chevron in their colour, their words a shade quieter. */
export function yourWords(text: string, width: number, i: Ink): string[] {
  const lines = setWords(text, width, 4);
  return lines.map((l, k) => (k === 0 ? `  ${i.fg([120, 150, 255], "❯")} ${l.trimStart()}` : l)).map((l) => (i.on ? `\x1b[38;2;170;175;190m${l}\x1b[39m` : l));
}

// What each animal is doing while it thinks: its character, not a pun.
const VERBS: Record<string, string[]> = {
  frog: ["considering", "weighing it up", "doing the maths", "squinting at it"],
  otter: ["sorting that out", "putting it somewhere sensible", "tidying a thought"],
  turtle: ["taking its time", "thinking it over", "letting it settle"],
  mouse: ["making a list", "getting on with it", "counting things"],
  dragon: ["planning something", "thinking bigger", "considering the long game"],
  donkey: ["mulling it over", "sighing, fondly", "unconvinced so far"],
  fox: ["connecting dots", "following a hunch", "noticing things"],
  raven: ["brooding", "watching from the rafters", "turning it over"],
  owl: ["looking it up", "getting it exactly right"],
  beaver: ["building an answer", "measuring twice"],
  dolphin: ["having an idea", "circling back"],
};
const DEFAULT_VERBS = ["thinking", "mulling", "considering"];

export function verb(p: Who, seed = Date.now()): string {
  const list = VERBS[p.name.split("-").at(-1) ?? ""] ?? DEFAULT_VERBS;
  return list[Math.abs(Math.floor(seed / 997)) % list.length]!;
}

const BREATH = ["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"];

/** One frame of the thinking line: a breathing star in the thinker's colour, who, what they're doing, how long. */
export function thinkingFrame(thinkers: Who[], frame: number, seconds: number, i: Ink, doing?: string): string {
  const lead = thinkers[0];
  const c: RGB = thinkers.length === 1 && lead ? palColor(lead) : [150, 160, 230];
  const who =
    thinkers.length === 1 && lead
      ? `${face(lead)} ${displayName(lead)} is ${doing ?? verb(lead)}…`
      : `${thinkers.map((t) => face(t)).join(" ")}  ${doing ?? "thinking it over"}…`;
  // A band of light crosses the words.
  const chars = [...who];
  const at = (frame % (chars.length + 10)) - 5;
  const lit = i.on
    ? chars.map((ch, k) => i.fg(blend([[130, 130, 140], c.map((v) => Math.min(255, v + 70)) as RGB], Math.max(0, 1 - Math.abs(k - at) / 5)), ch)).join("")
    : who;
  return `  ${i.fg(c, BREATH[frame % BREATH.length]!)} ${lit}${seconds >= 1 ? i.dim(`  ${seconds}s`) : ""}`;
}

/** Shows the thinking line until the returned function is called. Silent when not a terminal. */
export function breathe(thinkers: Who[], i: Ink, out: { write(s: string): void } = process.stdout, doing?: string): () => void {
  if (!i.on) return () => {};
  const start = Date.now();
  const seed = start;
  let frame = 0;
  out.write("\x1b[?25l");
  const draw = () => out.write(`\r\x1b[2K${thinkingFrame(thinkers, frame++, Math.floor((Date.now() - start) / 1000), i, doing ?? (thinkers.length === 1 ? verb(thinkers[0]!, seed) : undefined))}`);
  draw();
  const timer = setInterval(draw, 90);
  return () => {
    clearInterval(timer);
    out.write("\r\x1b[2K\x1b[?25h");
  };
}

/** Today's headlines as a card, numbered so one can be picked: /news 3. */
export function newsCard(list: { title: string }[], width: number, i: Ink, when = new Date()): string[] {
  if (!list.length) return ["", `  ${i.dim(`📰 no headlines today${newsTrouble ? `: ${newsTrouble}` : " (offline?)"}`)}`, ""];
  const stamp = when.toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" }).toLowerCase();
  const out = ["", `  📰 ${i.bold("the news")}  ${i.dim(`text.npr.org · ${stamp}`)}`, ""];
  list.forEach((h, k) => {
    const lines = setWords(h.title, width, 7);
    out.push(`   ${i.dim(String(k + 1).padStart(2))}  ${lines[0]!.trimStart()}`, ...lines.slice(1));
  });
  out.push("", `  ${i.dim("/news N  and they'll talk it over · /play  and they each pick one")}`, "");
  return out;
}

/** A quiet marker between moments: a headline being discussed, a pal waking. */
export function marker(text: string, i: Ink): string {
  return `  ${i.dim(`· ${text} ·`)}`;
}

export { padTo, strip };

/**
 * Where things stand, by part (/report): each pal that looks after a part, how many open items it holds, how many
 * are P0/P1, and the first of them. Computed from the published items, so it says nothing a pal made up.
 */
export function reportCard(parts: { pal: Who & { name: string }; area: { name: string }; items: { id: string; pri: string; what: string }[] }[], i: Ink): string[] {
  const out = ["", `  ${i.bold("where things stand, by part")}`];
  for (const { pal, area, items } of parts) {
    const urgent = items.filter((x) => /^P[01]$/.test(x.pri)).length;
    const first = items[0];
    const head = i.fg(palColor(pal), `${face(pal)} ${displayName(pal)}`);
    const counts = items.length ? `${items.length} open${urgent ? `, ${urgent} P0/P1` : ""}` : "quiet";
    out.push(`  ${head} ${i.dim("·")} ${area.name} ${i.dim("·")} ${counts}${first ? i.dim(` · first ${first.id} ${first.what.length > 60 ? `${first.what.slice(0, 59)}…` : first.what}`) : ""}`);
  }
  out.push("");
  return out;
}
