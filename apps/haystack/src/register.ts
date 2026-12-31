// The register: Markdown tables are the database, git is its history. Haystack
// parses them (bronze), normalizes them (silver) and judges them (gold) without
// ever writing a derived value back as a second source of truth.
//
// Generalized from the Kyrie haystack: any Markdown table whose header has an
// `id` column is part of the register. Column names are matched loosely so a
// repository can keep its own words (status/state, title/what, priority/pri).
//
// This file reads it, and says what it could not read. Its words are in register-words.ts, an item in register-item.ts, the text's shapes in
// register-parse.ts, and changes in register-plan.ts.

import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import { counted, idOf, snap } from "./gitmemo.ts";
import type { Item, RegisterRow } from "./register-item.ts";
import { cutOff, normalize, parseRegister, tables } from "./register-parse.ts";
import { providerRead, sourceLost } from "./register-unread.ts";
import { Glob } from "bun";
import { whileSame } from "./stays.ts";
export type { Item, RegisterRow } from "./register-item.ts";

/** A configured source that held items once and cannot be read now (NS-421): what is missing, and how to restore it. */
export interface PartialSource {
  source: string;
  why: "missing" | "unreadable";
  restore: string;
}

export interface RegisterFacts {
  items: Item[];
  faults: string[];
  /** Sources that were committed and cannot be read: the items are partial, so an absence is not known. A never-created source is not here. */
  partial: PartialSource[];
  /** Everything that was not read, a provider that gave nothing among it, each with what brings it. While there is any, an id not found here may be taken there. */
  unread: { source: string; why: string; restore: string }[];
}

/** The item with this id, or undefined where the whole register was read and has none. Throws where some of it was not read and none is here. */
export function lookFor(facts: RegisterFacts, id: string): Item | undefined {
  const item = facts.items.find((i) => i.id === id);
  if (!item && facts.unread.length) throw new Error(`whether there is an item ${id} is not known: ${unreadWords(facts)}`);
  return item;
}

export const unreadWords = (facts: RegisterFacts): string => facts.unread.map((u) => `${u.source} ${u.why} (${u.restore})`).join("; ");

/** Items providers gave in this command, by provider name (facts.ts); undefined for one that gave none. */
export type Provided = Record<
  string,
  { id: string; what: string; state: string; kind?: string; pri?: string; capability?: string; file?: string; line?: number; date?: string; section?: string; owner?: string; needs?: string[] }[] | undefined
>;

/**
 * The register's facts. With `provided` (the command's snapshot, facts.ts) a provider: source reads those items;
 * without it, the provider's last saved result.
 */
export async function readRegister(root: string, config: RegisterConfig = {}, provided?: Provided): Promise<RegisterFacts> {
  // One read per request (NS-609): the rows are read and parsed once, and each asker gets its own lists over the same items.
  if (provided) return readRegisterNow(root, config, provided);
  const f = await snap(root, `register\0${JSON.stringify(config)}`, () => readRegisterNow(root, config));
  return { ...f, items: [...f.items], faults: [...f.faults], partial: [...f.partial], unread: [...f.unread] };
}

async function readRegisterNow(root: string, config: RegisterConfig = {}, provided?: Provided): Promise<RegisterFacts> {
  counted("register");
  const rows: RegisterRow[] = [];
  const from: number[] = []; // which lists the rows came from: a list that is kept keeps its number
  const unread: string[] = [];
  const cut: string[] = [];
  const partial: PartialSource[] = [];
  const silent: RegisterFacts["unread"] = [];
  for (const source of expandSources(root, config.sources)) {
    if (source.startsWith("provider:")) {
      const got = await providerRows(root, source, provided);
      if (!got) {
        const why = provided ? "" : await unavailable(root, source);
        if (!provided) providerRead(source.slice("provider:".length), why);
        silent.push({ source, why: `gave no items${why ? `: ${why}` : ""}`, restore: "hs verify runs the provider" });
        unread.push(provided ? `${source}: the provider gave no items` : `${source}: ${why}; hs verify runs the provider`);
      } else providerRead(source.slice("provider:".length));
      rows.push(...(got ?? []));
      from.push(idOf(got ?? []));
      continue;
    }
    const file = Bun.file(`${root}/${source}`);
    if (!(await file.exists())) {
      // Never committed: a new register, holding nothing (lint says so); the first `hs register add` writes it.
      // Committed once and gone: partial data, so no absence over it is known (NS-390 lostAt, NS-421).
      const { lostAt } = await import("./lost.ts");
      const lost = lostAt(root, source);
      if (lost) partial.push({ source, why: "missing", restore: `git checkout ${lost} -- ${source}` });
      continue;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      partial.push({ source, why: "unreadable", restore: `make ${source} readable again` });
      continue;
    }
    const found = whileSame(`rows\0${root}\0${source}`, [`${root}/${source}`], () => parseRegister(text, source));
    // A file that holds no register at all is said, not read as an empty one (NS-760); a table with no rows is empty.
    if (!found.length && !tables(text).length) unread.push(noRegister(source));
    cut.push(...whileSame(`cut\0${root}\0${source}`, [`${root}/${source}`], () => cutOff(text, source)));
    rows.push(...found);
    from.push(idOf(found));
  }
  const { items, faults } = whileSame(`items\0${root}\0${JSON.stringify(config)}\0${from}`, [], () => normalize(rows, config));
  const all = [...partial.map((p) => ({ ...p, why: `is ${p.why}` })), ...silent];
  for (const p of partial) sourceLost(p.source, `is ${p.why}: ${p.restore}`);
  return { items, faults: [...faults, ...cut, ...unread], partial, unread: all };
}

/** The fault for a register file with nothing a register is read from; hsr says the same words (crates/hsr/src/register.rs). */
const noRegister = (source: string) => `${source}: no table with an id column, and no checklist, heading or front matter item`;

/** Why a read has no items from a provider (NS-698): it never ran, its last run was at fault, or what was accepted cannot be read. */
async function unavailable(root: string, source: string): Promise<string> {
  const { selectProviders } = await import("./providers.ts");
  const s = selectProviders(root, [source.slice("provider:".length)])[0]!;
  return s.fault ?? "it gave no items list";
}

/** A source may be a glob (`issues/*.md`, one item per file): the files it names today, sorted (NS-218). */
export function expandSources(root: string, sources: string[] = []): string[] {
  return sources.flatMap((s) => (/[*?[{]/.test(s) ? [...new Glob(s).scanSync({ cwd: root, dot: false })].sort() : [s]));
}

/**
 * A provider's items, kept where they live (NS-215): rows from its last saved result, or undefined before it has run.
 * Reading runs nothing; they are written only through an adapter.
 */
export async function providerRows(root: string, source: string, provided?: Provided): Promise<RegisterRow[] | undefined> {
  const name = source.slice("provider:".length);
  if (!provided && root) await (await import("./providers.ts")).freshenProvided(root);
  const items = provided ? provided[name] : (await import("./providers.ts")).providedItems(root, name);
  // A date rides in the state cell as a Markdown register writes it ("open (2026-11-20)"), so age reads one way.
  return items && whileSame(`rows\0${root}\0${source}\0${idOf(items)}`, [], () => items.map((i, k) => ({
    source,
    line: k + 1,
    ...(i.file ? { at: i.line ? `${i.file}:${i.line}` : i.file } : {}),
    section: i.section ?? i.file ?? "",
    cells: {
      id: i.id,
      what: i.what,
      state: i.date ? `${i.state} (${i.date})` : i.state,
      kind: i.kind ?? "requirement",
      pri: i.pri ?? "",
      capability: i.capability ?? "",
      ...(i.owner ? { owner: i.owner } : {}),
      ...(i.needs?.length ? { needs: i.needs.join(" ") } : {}),
    },
  })));
}
