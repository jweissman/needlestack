// Something to talk about when nothing is new: today's headlines from
// text.npr.org (plain text by design), fetched at most once a day and cached
// in the postbox. They are conversation, not project news: they never go on
// the shelf, and nobody is notified about them. Text from outside is data.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Postbox } from "../../../packages/postbox/src/postbox.ts";

export const NPR = "https://text.npr.org/";
const DAY_MS = 24 * 3_600_000;

export interface Headline {
  title: string;
  url: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
const unescape = (s: string) => s.replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e] ?? (e.startsWith("#") ? String.fromCodePoint(Number(e.slice(1))) : m));

/** The headlines on text.npr.org's front page, in order. */
export function parseNpr(html: string): Headline[] {
  return [...html.matchAll(/<a class="topic-title" href="([^"]+)">([^<]+)<\/a>/g)]
    .map((m) => ({ title: unescape(m[2]!.trim()), url: new URL(m[1]!, NPR).toString() }))
    .filter((h) => !/\bNPR\b/.test(h.title)); // NPR's stories about NPR itself make dull talk
}

/** Today's headlines: the cached ones if fetched in the last day, else fetched now (and cached). Null if offline. */
export async function headlines(box: Postbox, opts: { fetcher?: (url: string) => Promise<string>; now?: Date } = {}): Promise<Headline[] | null> {
  const now = opts.now ?? new Date();
  const dir = join(box.home, "idle");
  const cache = join(dir, "npr.json");
  if (existsSync(cache)) {
    try {
      const c = JSON.parse(readFileSync(cache, "utf8")) as { at: string; headlines: Headline[] };
      if (now.getTime() - Date.parse(c.at) < DAY_MS && c.headlines.length) return c.headlines.filter((h) => !/\bNPR\b/.test(h.title));
    } catch {}
  }
  const fetcher =
    opts.fetcher ??
    (async (url: string) => {
      const res = await fetch(url, { headers: { "user-agent": "pals/0.1 (once a day)" }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`${url} ${res.status}`);
      return res.text();
    });
  try {
    const list = parseNpr(await fetcher(NPR)).slice(0, 12);
    if (!list.length) return null;
    mkdirSync(dir, { recursive: true });
    writeFileSync(cache, JSON.stringify({ at: now.toISOString(), source: NPR, headlines: list }, null, 2));
    return list;
  } catch {
    return null;
  }
}

/** The opening of a story's text (text.npr.org/ID): its first paragraphs, without byline or dateline. */
export function parseStory(html: string, max = 1200): string {
  const body = html.slice(Math.max(0, html.indexOf("<article")));
  const paras = [...body.matchAll(/<p>([\s\S]*?)<\/p>/g)]
    .map((m) => unescape(m[1]!.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()))
    .filter((t) => t.length > 60 && !/^(By |Updated |Heard on)/.test(t));
  let out = "";
  for (const t of paras) {
    if (out.length + t.length > max) break;
    out += (out ? "\n\n" : "") + t;
  }
  return out || (paras[0]?.slice(0, max) ?? "");
}

/** A story's opening, for pals talking one headline over: cached beside the headlines. Null if offline. */
export async function story(box: Postbox, h: Headline, opts: { fetcher?: (url: string) => Promise<string> } = {}): Promise<string | null> {
  const dir = join(box.home, "idle", "stories");
  const file = join(dir, `${h.url.replace(/[^a-z0-9]+/gi, "-").slice(-60)}.txt`);
  if (existsSync(file)) return readFileSync(file, "utf8");
  try {
    const html = await (opts.fetcher ?? (async (url: string) => {
      const res = await fetch(url, { headers: { "user-agent": "pals/0.1 (a story a person picked)" }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`${url} ${res.status}`);
      return res.text();
    }))(h.url);
    const text = parseStory(html);
    if (!text) return null;
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text);
    return text;
  } catch {
    return null;
  }
}
