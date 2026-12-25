// The sprint file as it is read back (docs/sprints/S-4.md): its dates, its streams and their ids, and which sprint is running. Making one is sprint.ts.

import { dayOf } from "./calendar.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";

export interface Sprint {
  id: string;
  path: string;
  start: string;
  end: string;
  /** Cycled: frozen as a record, no longer running. */
  closed?: string;
  streams: { name: string; about?: string; ids: string[] }[];
}

export const sprintDir = (config: HaystackConfig) => (config as { sprint?: { dir?: string } }).sprint?.dir ?? "docs/sprints";

/** A heading of several words is a stream when items are under it, and prose when none are. */
const holds = (s: Sprint["streams"][number]) => s.ids.length > 0 || !/\s/.test(s.name);

export function parseSprint(text: string, path: string): Sprint | null {
  const head = /^# Sprint (S-\d+)\b.*?(\d{4}-\d{2}-\d{2}).*?(\d{4}-\d{2}-\d{2})/m.exec(text);
  if (!head) return null;
  const streams: Sprint["streams"] = [];
  for (const line of text.split("\n")) {
    const h = /^## (\S.*?)(?:\s+[—-]\s+(.*))?\s*$/.exec(line);
    // The retro and the review a sprint gathers are not streams.
    if (h && (h[1] === "Review" || h[1] === "Retro")) break;
    if (h) streams.push({ name: h[1]!, about: h[2], ids: [] });
    const item = /^\s*- \[[ xX]\] \*{0,2}([A-Z][A-Z0-9]*-\d+)/.exec(line);
    if (item && streams.length) streams.at(-1)!.ids.push(item[1]!);
  }
  const closed = /^_Closed on (\d{4}-\d{2}-\d{2})/m.exec(text)?.[1];
  return { id: head[1]!, path, start: head[2]!, end: head[3]!, ...(closed ? { closed } : {}), streams: streams.filter(holds) };
}

/** All sprints, oldest first. */
export function readSprints(root: string, config: HaystackConfig): Sprint[] {
  const dir = join(root, sprintDir(config));
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^S-\d+\.md$/.test(f))
    .map((f) => parseSprint(readFileSync(join(dir, f), "utf8"), join(sprintDir(config), f)))
    .filter((s): s is Sprint => !!s)
    .sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
}

/** The sprint running today, if any. */
export function currentSprint(root: string, config: HaystackConfig, now = new Date()): Sprint | undefined {
  const today = dayOf(now);
  return readSprints(root, config).filter((s) => !s.closed && s.start <= today && today <= s.end).at(-1);
}
