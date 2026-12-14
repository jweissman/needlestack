// hs adopt ids (NS-539, Kyrie's requirement 6): the identity census. A provider may list the claims its repository
// makes that carry no authored id (`unidentified` in the manifest). This counts them next to the claims that do have
// one, and SUGGESTS an id for each gap in the repository's own pattern, for a person to review. A suggestion is not an
// identity until a person writes it into the source. hs never derives identity from prose, test names, paths or line
// numbers, never edits a source, and never writes the census.

import { existsSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import type { Unidentified } from "../../../packages/provider/src/index.ts";
import { unidentifiedFault } from "../../../packages/provider/src/index.ts";
import { readCensus, type ProviderConfig } from "./providers.ts";

export type Kind = "pin" | "item" | "capability";
const KINDS: Kind[] = ["pin", "item", "capability"];

export const IDS_NOTICE = "These are suggestions for review. A suggestion is not an identity until a person writes it into the source; hs does not derive identity from prose, test names, paths or line numbers.";

export interface Suggestion {
  kind: Kind;
  file: string;
  line: number;
  text: string;
  under?: string;
  /** The id to consider, or null when the repository shows no numbered pattern to follow (then a person chooses). */
  suggested: string | null;
  /** Which existing ids the pattern was learned from, in words. */
  pattern: string;
}

export interface IdsPlan {
  provider: string;
  revision: string;
  notice: string;
  counts: Record<Kind, { authored: number; unidentified: number }>;
  byFile: { file: string; authored: number; unidentified: number }[];
  byCapability: { capability: string; authored: number; unidentified: number }[];
  retired: number;
  suggestions: Suggestion[];
}

interface Claim { kind: Kind; id: string; file?: string; capability?: string }
type Raw = { revision?: string; items?: any[]; pins?: any[]; capabilities?: any[]; unidentified?: unknown };

/** Runs the provider (its own command, in the repository) and reads the manifest; throws with a plain reason. */
export function readProvider(root: string, name: string | undefined, config: { provider?: Record<string, ProviderConfig> }): { name: string; census?: string; m: Raw } {
  const all = Object.entries(config.provider ?? {}).filter(([, p]) => p.command);
  if (!all.length) throw new Error("no provider is declared in .haystack ([provider.NAME] command = ...); hs adopt provider plans one");
  const pick = name ? all.find(([n]) => n === name) : all.length === 1 ? all[0] : undefined;
  if (!pick) throw new Error(name ? `no provider named ${name} (declared: ${all.map(([n]) => n).join(", ")})` : `several providers are declared (${all.map(([n]) => n).join(", ")}); say which with --name`);
  const r = Bun.spawnSync(["sh", "-c", pick[1].command!], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`provider ${pick[0]} exited ${r.exitCode}: ${r.stderr.toString().trim().split("\n").slice(-2).join(" ")}`);
  let m: Raw;
  try {
    const text = r.stdout.toString();
    m = JSON.parse(text.slice(text.indexOf("{")));
  } catch {
    throw new Error(`provider ${pick[0]} printed no JSON manifest`);
  }
  return { name: pick[0], census: pick[1].census, m };
}

const fileOf = (x: any): string | undefined => x?.declared?.file ?? x?.file ?? x?.proofs?.[0]?.file;

/** The identity census and its suggestions, from a manifest. Reads only. */
export function planIds(name: string, m: Raw, retiredIds: string[] = []): IdsPlan {
  const claims: Claim[] = [
    ...(m.pins ?? []).map((p) => ({ kind: "pin" as const, id: String(p.id), file: fileOf(p), capability: p.capability })),
    ...(m.items ?? []).map((i) => ({ kind: "item" as const, id: String(i.id), file: fileOf(i), capability: i.capability })),
    ...(m.capabilities ?? []).map((c) => ({ kind: "capability" as const, id: String(c.id), file: fileOf(c) })),
  ];
  const gaps: Unidentified[] = [];
  if (m.unidentified !== undefined) {
    const bad = unidentifiedFault(m.unidentified);
    if (bad) throw new Error(`provider ${name}: ${bad}`);
    gaps.push(...(m.unidentified as Unidentified[]));
  }
  const counts = Object.fromEntries(KINDS.map((k) => [k, { authored: claims.filter((c) => c.kind === k).length, unidentified: gaps.filter((g) => g.kind === k).length }])) as IdsPlan["counts"];
  const tally = (key: (c: { file?: string; capability?: string; under?: string }) => string | undefined) => {
    const t = new Map<string, { authored: number; unidentified: number }>();
    const row = (k: string) => t.get(k) ?? t.set(k, { authored: 0, unidentified: 0 }).get(k)!;
    for (const c of claims) { const k = key(c); if (k) row(k).authored++; }
    for (const g of gaps) { const k = key({ file: g.file, capability: g.under, under: g.under }); if (k) row(k).unidentified++; }
    return [...t].sort((a, b) => b[1].unidentified - a[1].unidentified || (a[0] < b[0] ? -1 : 1));
  };
  const byFile = tally((c) => c.file).map(([file, v]) => ({ file, ...v }));
  const byCapability = tally((c) => c.capability).map(([capability, v]) => ({ capability, ...v }));

  // The pattern the repository already uses: prefix and number width, learned from ids it authored, never from words.
  const used = new Set([...claims.map((c) => c.id), ...retiredIds]);
  const split = (id: string) => /^(.*?)(\d+)$/.exec(id);
  const max = new Map<string, number>();
  for (const id of used) { const s = split(id); if (s) max.set(s[1]!, Math.max(max.get(s[1]!) ?? 0, Number(s[2]))); }
  const learn = (pool: Claim[]) => {
    const votes = new Map<string, { n: number; width: number }>();
    for (const c of pool) { const s = split(c.id); if (s) { const v = votes.get(s[1]!) ?? { n: 0, width: 0 }; v.n++; v.width = Math.max(v.width, s[2]!.length); votes.set(s[1]!, v); } }
    const top = [...votes].sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1))[0];
    return top ? { prefix: top[0], width: top[1].width, n: top[1].n } : undefined;
  };
  const suggestions: Suggestion[] = [];
  const ordered = [...gaps].sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line);
  for (const g of ordered) {
    const ofKind = claims.filter((c) => c.kind === g.kind);
    const inFile = ofKind.filter((c) => c.file === g.file);
    const inCap = g.under ? ofKind.filter((c) => c.capability === g.under || c.id === g.under) : [];
    const found = (inFile.length && learn(inFile) && { p: learn(inFile)!, from: `${g.file}` }) || (inCap.length && learn(inCap) && { p: learn(inCap)!, from: `under ${g.under}` }) || (learn(ofKind) && { p: learn(ofKind)!, from: `all ${g.kind}s` }) || undefined;
    if (!found) {
      suggestions.push({ kind: g.kind, file: g.file, line: g.line, text: g.text, ...(g.under ? { under: g.under } : {}), suggested: null, pattern: `no numbered ${g.kind} ids to learn a pattern from; a person chooses` });
      continue;
    }
    let n = (max.get(found.p.prefix) ?? 0) + 1;
    let id = `${found.p.prefix}${String(n).padStart(found.p.width, "0")}`;
    while (used.has(id)) id = `${found.p.prefix}${String(++n).padStart(found.p.width, "0")}`;
    used.add(id);
    max.set(found.p.prefix, n);
    suggestions.push({ kind: g.kind, file: g.file, line: g.line, text: g.text, ...(g.under ? { under: g.under } : {}), suggested: id, pattern: `${found.p.prefix}${"#".repeat(found.p.width)} as in ${found.p.n} of ${found.from}; next free, retired ids skipped` });
  }
  return { provider: name, revision: String(m.revision ?? ""), notice: IDS_NOTICE, counts, byFile, byCapability, retired: retiredIds.length, suggestions };
}

/** The census file's IDs that the manifest no longer gives: retired, never to be reused. */
export function retiredOf(root: string, censusPath: string | undefined, m: Raw): string[] {
  if (!censusPath) return [];
  const c = readCensus(root, censusPath);
  if (!c) return [];
  const now = new Set([...(m.pins ?? []), ...(m.items ?? []), ...(m.capabilities ?? [])].map((x) => String(x.id)));
  return [...(c.pins ?? []), ...(c.items ?? []), ...(c.capabilities ?? [])].filter((id) => !now.has(id));
}

export function renderIds(p: IdsPlan, patch?: string): string {
  const L: string[] = [`Identity census (provider ${p.provider})`, ""];
  for (const k of KINDS) {
    const c = p.counts[k];
    if (c.authored || c.unidentified) L.push(`  ${k.padEnd(11)} ${String(c.authored).padStart(6)} with authored ids   ${String(c.unidentified).padStart(6)} without`);
  }
  const gaps = p.suggestions.length;
  L.push("", gaps ? `${gaps} claim${gaps === 1 ? "" : "s"} carry no authored id.` : "Every claim the provider lists carries an authored id (it lists no unidentified claims).");
  if (p.retired) L.push(`  ${p.retired} retired id${p.retired === 1 ? "" : "s"} (in the census, no longer given) will not be suggested again.`);
  const cap = p.byCapability.filter((c) => c.unidentified);
  if (cap.length) L.push("", "Gaps by capability", ...cap.slice(0, 15).map((c) => `  ${String(c.unidentified).padStart(6)} of ${String(c.authored + c.unidentified).padStart(6)}  ${c.capability}`), ...(cap.length > 15 ? [`  … and ${cap.length - 15} more`] : []));
  const files = p.byFile.filter((f) => f.unidentified);
  if (files.length) L.push("", "Gaps by file", ...files.slice(0, 25).map((f) => `  ${String(f.unidentified).padStart(6)} of ${String(f.authored + f.unidentified).padStart(6)}  ${f.file}`), ...(files.length > 25 ? [`  … and ${files.length - 25} more files`] : []));
  if (gaps) {
    L.push("", "Suggested ids (for review; not identities until you write them into the source)");
    let file = "";
    for (const s of p.suggestions.slice(0, 200)) {
      if (s.file !== file) L.push(`  ${(file = s.file)}`);
      L.push(`    :${s.line}  ${s.suggested ?? "(you choose)"}   ${s.kind}: ${s.text.length > 70 ? `${s.text.slice(0, 67)}...` : s.text}`);
    }
    if (gaps > 200) L.push(`  … and ${gaps - 200} more (--patch FILE writes them all, --json prints them all)`);
  }
  L.push("", p.notice, patch ? `Wrote ${patch}: edit it, then apply it with your own tools. hs wrote nothing else.` : "--patch FILE writes this as a reviewable list. hs edits no source and writes no census.");
  return L.join("\n");
}

/** The reviewable list: JSON when FILE ends in .json, Markdown otherwise. */
export function patchText(p: IdsPlan, file: string): string {
  if (file.endsWith(".json")) return `${JSON.stringify({ notice: p.notice, provider: p.provider, revision: p.revision, suggestions: p.suggestions }, null, 2)}\n`;
  const L = [`# Suggested ids (provider ${p.provider})`, "", p.notice, "", "Edit the ids you accept or change, write them into the source at the file and line, then run hs verify and hs ratchets --update.", ""];
  let f = "";
  for (const s of p.suggestions) {
    if (s.file !== f) L.push("", `## ${(f = s.file)}`, "");
    L.push(`- [ ] line ${s.line}: ${s.suggested ? `\`${s.suggested}\`` : "(you choose)"}${s.under ? ` under ${s.under}` : ""} (${s.kind}) ${JSON.stringify(s.text)}`);
  }
  return `${L.join("\n")}\n`;
}

/** Writes the reviewable list; refuses a file the plan itself points at (a source) and one outside the repository. */
export function writePatch(root: string, p: IdsPlan, path: string): string {
  const abs = resolve(root, path);
  const rel = relative(root, abs);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`--patch ${path} is outside the repository`);
  if (p.suggestions.some((s) => resolve(root, s.file) === abs)) throw new Error(`--patch ${path} is one of the sources the suggestions point at; hs does not edit sources`);
  if (existsSync(abs) && !path.endsWith(".json") && !path.endsWith(".md")) throw new Error(`--patch ${path} exists and is not a .md or .json list; hs will not overwrite it`);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, patchText(p, path));
  return rel;
}
