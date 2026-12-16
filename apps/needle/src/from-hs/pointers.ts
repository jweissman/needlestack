// Brief enrichment (NS-103): before an agent starts, point it at the files,
// functions and pinned tests an item likely touches. Pure: the item's words,
// its atlas capability and the repository's source text in, pointers out.
// `gatherPointers` is the thin impure edge that reads the repository.

import { allCapabilities, loadAtlas, type Atlas } from "../../../haystack/src/atlas.ts";

export interface SourceFile {
  path: string;
  text: string;
}

export interface Pointers {
  /** Pins under the item's atlas capability: the claims a change must keep holding. */
  pins: { claim: string; file: string; test: string }[];
  /** Files whose path or text mention the item's words, best first. */
  files: { path: string; words: string[] }[];
  /** Functions declared in those files whose names carry the item's words. */
  functions: { path: string; name: string }[];
}

const STOP = new Set(
  "a an and are as at be before by can do does for from has have in into is it its item likely need needs not of on or so that the their them then there these this to touches when where which while with without".split(" "),
);

/** The words worth searching for: lowercased, at least four letters, not stop words. */
export function keywords(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z][a-z0-9]+/g) ?? [];
  return [...new Set(words.filter((w) => w.length >= 4 && !STOP.has(w)))];
}

const DECL = /\b(?:function\s+([A-Za-z_$][\w$]*)|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>)/g;

/** A camelCase or snake_case name as lowercase parts. */
const parts = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[\s_$]+/).filter(Boolean);

/** Words match on a shared stem, so "pinned" finds "pins" and "enrichment" finds "enrich". */
const stem = (w: string) => w.slice(0, Math.max(4, w.length - 3));
const matches = (word: string, part: string) => part.length >= 3 && (part.startsWith(stem(word)) || word.startsWith(stem(part)));

export function pointers(input: { words: string; capability?: string; atlas: Atlas; files: SourceFile[] }, limit = 6): Pointers {
  const cap = input.capability ? allCapabilities(input.atlas).get(input.capability)?.cap : undefined;
  const pins = (cap?.pins ?? []).flatMap((p) => p.proofs.map((proof) => ({ claim: p.claim, file: proof.file, test: proof.test })));
  const pinned = new Set(pins.map((p) => p.file));

  const words = keywords(input.words);
  const scored = input.files
    .map((f) => {
      const tokens = new Set((f.text.match(/[A-Za-z_$][\w$]*/g) ?? []).flatMap(parts));
      const pathParts = parts(f.path.replace(/[^\w]+/g, " "));
      const inText = words.filter((w) => [...tokens].some((t) => matches(w, t)));
      const inPath = words.filter((w) => pathParts.some((t) => matches(w, t)));
      // A word in the path counts double; a file a pin proves from is a strong hint.
      const score = inText.length + 2 * inPath.length + (pinned.has(f.path) ? 3 : 0);
      return { f, score, words: [...new Set([...inPath, ...inText])] };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.f.path.localeCompare(b.f.path))
    .slice(0, limit);

  const functions: Pointers["functions"] = [];
  for (const { f } of scored) {
    const seen = new Set<string>();
    for (const m of f.text.matchAll(DECL)) {
      const name = m[1] ?? m[2]!;
      if (seen.has(name)) continue;
      seen.add(name);
      if (parts(name).some((p) => words.some((w) => matches(w, p)))) functions.push({ path: f.path, name });
    }
  }

  return { pins, files: scored.map((s) => ({ path: s.f.path, words: s.words })), functions: functions.slice(0, limit * 2) };
}

/** Pointers as brief lines; empty when there is nothing to point at. */
export function renderPointers(p: Pointers): string {
  const lines: string[] = [];
  if (p.files.length) lines.push(`Likely files: ${p.files.map((f) => `${f.path} (${f.words.join(", ")})`).join("; ")}.`);
  if (p.functions.length) lines.push(`Likely functions: ${p.functions.map((f) => `${f.name} in ${f.path}`).join("; ")}.`);
  if (p.pins.length) lines.push(`Pinned tests that must keep holding: ${p.pins.map((x) => `${x.file} › ${x.test}`).join("; ")}.`);
  return lines.length ? ["Pointers (a starting guess from item words, atlas pins and grep; check them):", ...lines].join("\n") : "";
}

/** Reads the repository's tracked sources and atlas and returns the pointers for an item. */
export async function gatherPointers(root: string, atlasSource: string | undefined, item: { what: string; capability?: string }): Promise<Pointers> {
  const ls = Bun.spawnSync(["git", "ls-files", "--", "*.ts", "*.tsx"], { cwd: root, stderr: "pipe" });
  const paths = ls.exitCode === 0 ? ls.stdout.toString().split("\n").filter(Boolean) : [];
  const files: SourceFile[] = [];
  for (const path of paths) {
    const file = Bun.file(`${root}/${path}`);
    if (await file.exists()) files.push({ path, text: await file.text() });
  }
  const atlas = await loadAtlas(root, atlasSource, []);
  return pointers({ words: item.what, capability: item.capability, atlas, files });
}
