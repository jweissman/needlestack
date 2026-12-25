// hs decide "…" (docs/design/2026-12-24-five-verbs.md): a decision nobody had asked about is a record of its own, in the log hs decisions reads.

import { existsSync } from "node:fs";
import type { Report } from "../../report.ts";
import { one } from "../kit.ts";
import type { Call } from "../registry.ts";

/** The words a file is named by: the first eight that carry anything. */
const SMALL = new Set("a an the and or but so of to in on at for with by from as is are be it its this that we our will shall".split(" "));
export const nameOf = (text: string): string =>
  (text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").match(/[a-z0-9]+/g) ?? []).filter((w) => !SMALL.has(w)).slice(0, 8).join("-");

export interface Decided { path: string; text: string }

/** The record as it would be written: the sentence as its title and first section, and only the sections there is something to say in. */
export function record(root: string, said: string, more: { why?: string; settles?: string }, day: string): Decided {
  const title = said.replace(/\s*[.]$/, "");
  const base = `docs/decisions/${day}-${nameOf(said) || "decision"}`;
  let path = `${base}.md`;
  for (let n = 2; existsSync(`${root}/${path}`); n++) path = `${base}-${n}.md`;
  const sections: [string, string][] = [["Decision", /[.!?]$/.test(said) ? said : `${said}.`], ...(more.why ? [["Why", more.why] as [string, string]] : [])];
  return { path, text: `# ${title}\n\n${day}.${more.settles ? ` Settles ${more.settles}.` : ""}\n${sections.map(([h, t]) => `\n## ${h}\n\n${t}\n`).join("")}` };
}

export async function decided(call: Call, settles: string | undefined): Promise<Report> {
  const { o, root } = call;
  const said = o.words.slice(1).join(" ").replace(/\s+/g, " ").trim();
  const why = one(o, "because");
  const { path, text } = record(root, said, { why, settles }, new Date().toISOString().slice(0, 10));
  const apply = o.flags.has("apply");
  if (apply) await Bun.write(`${root}/${path}`, text);
  const page = [
    apply ? `✓ decided, and written down in ${path}` : `dry run: a new record, ${path}`,
    "",
    ...text.trimEnd().split("\n").map((l) => (l ? `  ${l}` : "")),
    "",
    ...(why ? [] : ["  it does not say why, which is what is asked of it later: --because \"…\""]),
    apply ? "  hs decisions lists it" : "re-run with --apply",
  ].join("\n");
  return { data: { schema: 1, written: apply, path, title: text.split("\n")[0]!.slice(2), why: why ?? null, settles: settles ?? null }, page };
}
