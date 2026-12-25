// hs decide "…" (docs/design/2026-12-24-five-verbs.md): a decision nobody had asked about is a record of its own, in the log hs decisions reads.

import { dayOf } from "../../calendar.ts";
import { existsSync } from "node:fs";
import type { Report } from "../../report.ts";
import { one } from "../kit.ts";
import type { Call } from "../registry.ts";

/** The words a file is named by: the first eight that carry anything, while there is room for them. */
const SMALL = new Set("a an the and or but so of to in on at for with by from as is are be it its this that we our will shall".split(" "));
const ROOM = 80;
export const nameOf = (text: string): string => {
  const words = (text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").match(/[a-z0-9]+/g) ?? []).filter((w) => !SMALL.has(w)).slice(0, 8);
  while (words.length > 1 && words.join("-").length > ROOM) words.pop();
  return words.join("-").slice(0, ROOM);
};
/** One line: a heading or a table in what was typed is words, and not a part of the record. */
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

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

/** Plans the change that closes the item a decision settles, with the record as its reason, and gives what makes it. */
async function closing(call: Call, id: string, path: string): Promise<() => Promise<unknown>> {
  const { root, config } = await call.context();
  const { seeRegister, commitChange } = await import("../../register-write.ts");
  const { planChange } = await import("../../adapters.ts");
  const change = { op: "set" as const, id, fields: { state: "closed", reason: `settled by ${path}` } };
  const seen = await seeRegister(root, config);
  const plan = await planChange(root, config, change);
  return () => commitChange(root, config, change, plan, seen);
}

export async function decided(call: Call, settles: string | undefined): Promise<Report> {
  const { o, root } = call;
  const said = flat(o.words.slice(1).join(" "));
  const why = flat(one(o, "because") ?? "") || undefined;
  const { readDecisions } = await import("../../decisions.ts");
  const { saysThis } = await import("./_said.ts");
  const before = (await readDecisions(root)).find((d) => saysThis(said, [{ what: d.title } as never]));
  if (before) return { exit: 1, data: { schema: 1, written: false, path: before.path, title: before.title }, page: `· not written: decided on ${before.date} already, in ${before.path}` };
  const { path, text } = record(root, said, { why, settles }, dayOf());
  const apply = o.flags.has("apply");
  // The item's change is planned before anything is written, so that one the register refuses leaves no record behind.
  const close = settles ? await closing(call, settles, path) : undefined;
  if (apply) await Bun.write(`${root}/${path}`, text);
  if (apply) await close?.();
  const page = [
    apply ? `✓ decided, and written down in ${path}` : `dry run: a new record, ${path}`,
    "",
    ...text.trimEnd().split("\n").map((l) => (l ? `  ${l}` : "")),
    "",
    ...(why ? [] : ["  it does not say why, which is what is asked of it later: --because \"…\""]),
    ...(settles ? [`  ${apply ? "closed" : "closes"} ${settles}, with this record as its reason`] : []),
    apply ? "  hs decisions lists it" : "re-run with --apply",
  ].join("\n");
  return { data: { schema: 1, written: apply, path, title: text.split("\n")[0]!.slice(2), why: why ?? null, settles: settles ?? null }, page };
}
