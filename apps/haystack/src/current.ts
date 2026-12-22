// What is so now, as tables beside what happened (NS-669, docs/decisions/2026-12-21-a-warehouse-of-facts.md, reopened).
//
// The register, the atlas, the ratchets and the records of hs proofs stay the authority. A question that names one of
// these tables gets it filled from them, in memory, for that question only: another lane has other files, so nothing here
// is kept in facts.db, which lanes share, and nothing can be out of date.

import type { Database } from "bun:sqlite";
import { allCapabilities, placer } from "./atlas.ts";
import { factsOf, measureRatchets, providedRatchets, type RunContext } from "./execute.ts";
import { readAtlas } from "./facts.ts";
import { gitRaw } from "./git.ts";
import { statusZ } from "./gitmemo.ts";
import { trunkOf } from "./lanes.ts";
import { collecting, observed, observing } from "./observation.ts";
import { known, recordedReads } from "./proofs.ts";
import { readRegister } from "./register.ts";

export const CURRENT = {
  item: "id, what, kind, state, pri, capability, initiative, owner, needs, section, source, line",
  capability: "id, title, section, status",
  pin: "id, capability, claim, spec, test, provider",
  /** Which specs prove an item. how: id (the pin is the item's own) or named (the pin's claim, spec or test names it). */
  proves: "item, pin, spec, test, how",
  ratchet: "name, status, value, held, compare, detail",
  /** record: whole, partial (hs cannot see all it reads) or none. */
  spec: "file, state, why, record, ended, ms, at",
  /** how: file, or list, when path is a GLOB pattern of names the spec looked through. */
  reads: "spec, how, path",
  /** Since the trunk, committed or not. how: git's letter (A added, M modified, D deleted). */
  changed: "path, how",
};
type Name = keyof typeof CURRENT;
export const namesIn = (sql: string): Name[] => (Object.keys(CURRENT) as Name[]).filter((t) => new RegExp(`(?<![.\\w])${t}\\b`, "i").test(sql));

/** What a read that may not start a provider sees: each one's last accepted result, and at which revision. */
async function accepted(root: string, config: RunContext["config"]) {
  const register = await readRegister(root, config.register);
  const { atlas, providers, stale } = await readAtlas(root, config, register.items);
  return { register, atlas, says: providers.length ? providers.map((p) => `provider ${p.provider}: as accepted at ${p.revision}`) : stale ? [stale] : [] };
}

/** The current tables a question names: `fill` makes them on its connection, `notes` say what they cannot show. */
export async function current(context: RunContext, sql: string): Promise<{ fill(db: Database): void; notes: string[] }> {
  const wanted = new Set(namesIn(sql));
  if (!wanted.size) return { fill() {}, notes: [] };
  const rows = Object.fromEntries([...wanted].map((t) => [t, [] as unknown[][]])) as Record<Name, unknown[][]>;
  const { root, config, revision } = context;
  const notes = [`current state: this checkout at ${revision.replace(/^(\w{9})\w+/, "$1")}`];
  const ctx = collecting(context);
  if (["item", "capability", "pin", "spec", "proves"].some((t) => wanted.has(t as Name))) {
    const { register, atlas, says } = observing(ctx) ? await accepted(root, config) : await factsOf(ctx).then((f) => ({ ...f, says: f.providers.flatMap((p) => p.faults.slice(0, 1)) }));
    notes.push(...says);
    const place = placer(atlas, config.atlas?.aliases);
    rows.item?.push(...register.items.map((i) => [i.id, i.what, i.kind, i.state, i.pri, place(i.capability)?.cap ?? i.capability, i.initiative, i.owner, i.needs.join(" "), i.section, i.source, i.line]));
    const pins: unknown[][] = [];
    for (const { cap, trail } of allCapabilities(atlas).values()) {
      rows.capability?.push([cap.id, cap.title, trail.map((n) => n.title).join(" / "), cap.status]);
      for (const [given, list] of [[0, cap.pins], [1, cap.provided]] as const) for (const p of list ?? []) for (const f of p.proofs) pins.push([p.id, cap.id, p.claim, f.file, f.test, given]);
    }
    rows.pin?.push(...pins);
    if (wanted.has("proves")) {
      const ids = new Set(register.items.map((i) => i.id));
      for (const [id, , claim, spec, test] of pins as string[][]) {
        const named = new Set(`${claim} ${spec} ${test}`.split(/[^\w-]+/).filter((w) => w !== id && ids.has(w)));
        if (ids.has(id!)) rows.proves.push([id, id, spec, test, "id"]);
        for (const n of named) rows.proves.push([n, id, spec, test, "named"]);
      }
    }
    if (wanted.has("spec")) {
      const pinned = new Set(pins.map((p) => p[3] as string));
      const record = recordedReads(root);
      const specs = known(root, undefined, [...pinned]).specs;
      rows.spec.push(...specs.map((s) => [s.spec, s.state, s.why, record.of(s.spec), s.last?.ended, s.last?.ms, s.last?.at]));
      const blind = [...pinned].filter((s) => record.of(s) !== "whole").length;
      if (blind) notes.push(`${blind} of ${pinned.size} pinned specs have no whole record of what they read, so a change can reach one unseen: hs proofs run SPEC`);
    }
  }
  if (wanted.has("ratchet")) {
    if (observing(ctx) && config.provider) notes.push("a provider's ratchets are not here: hs facts, asked by a person, reads them");
    // Read as last recorded: a question runs no measure. A provider's come with its facts.
    const all = [...(await measureRatchets(observed({ ...context, revision, config: { ...config, provider: undefined } }))), ...(await providedRatchets(ctx))];
    rows.ratchet.push(...all.map((r) => [r.name, r.status, r.reading, r.baseline, r.compare, r.detail]));
  }
  rows.reads?.push(...recordedReads(root).rows());
  if (wanted.has("changed")) {
    // Two trees compared, then the one status this command has asked for: git walks the files once.
    const how = new Map<string, string>();
    const base = gitRaw(root, "merge-base", trunkOf(root), "HEAD")?.trim();
    const words = base ? (gitRaw(root, "diff", "--name-status", "--no-renames", "-z", base, "HEAD") ?? "").split("\0") : [];
    for (let i = 0; i + 1 < words.length; i += 2) how.set(words[i + 1]!, words[i]!);
    const fields = (statusZ(root) ?? "").split("\0").filter(Boolean);
    for (let i = 0; i < fields.length; i++) {
      const [code, path] = [fields[i]!.slice(0, 2), fields[i]!.slice(3)];
      if (/[RC]/.test(code) && fields[++i] && code.includes("R")) how.set(fields[i]!, "D");
      if (!how.has(path) || code.includes("D")) how.set(path, code.includes("D") ? "D" : /[?ARC]/.test(code) ? "A" : "M");
    }
    rows.changed.push(...how);
  }
  return {
    notes,
    fill: (db) => db.transaction(() => {
      for (const t of wanted) {
        db.run(`create temp table ${t} (${CURRENT[t]})`);
        const put = db.prepare(`insert into temp.${t} values (${CURRENT[t].replace(/\w+/g, "?")})`);
        for (const r of rows[t]) put.run(...(r.map((v) => v ?? null) as string[]));
      }
      if (wanted.has("reads")) db.run("create index temp.reads_path on reads (path)");
    })(),
  };
}
