// hs ci: what a change touches, as a pull request comment. The pins whose
// proving tests changed, each ratchet's reading against its baseline, and the
// register items the change adds, moves or names. Git is the only input.

import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import type { RatchetResult } from "./execute.ts";
import { atlasPins, type AtlasPinResult } from "./pins.ts";
import { allCapabilities, type Atlas } from "./atlas.ts";
import { envelope, judge, nextSteps, outcomeOf, pinObservation, ratchetObservation, tally, verdictWords, type Envelope } from "./evidence.ts";
import { pinNext } from "./execute.ts";
import { expandSources, normalize, parseRegister, type Item } from "./register.ts";

/** Marks the comment so the workflow edits its last one instead of piling up new ones. */
export const MARKER = "<!-- haystack:ci -->";

export interface RegisterChange {
  id: string;
  what: string;
  from: string | null;
  to: string;
  /** Named in a commit message without its row changing. */
  mentioned?: boolean;
}

export interface CiReport {
  base: string;
  changed: string[];
  pins: AtlasPinResult[];
  ratchets: RatchetResult[];
  items: RegisterChange[];
  /** Changed code no promise's proof reaches (NS-321, hs assess). */
  unclaimed?: string[];
}

function git(root: string, ...args: string[]): string | undefined {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "ignore" });
  return r.exitCode === 0 ? r.stdout.toString() : undefined;
}

/** The merge base of REF and HEAD, so the report covers only this branch's work. */
export function mergeBase(root: string, ref: string): string {
  const sha = git(root, "merge-base", ref, "HEAD")?.trim();
  if (!sha) throw new Error(`cannot find a merge base with ${ref}; fetch it first (actions/checkout fetch-depth: 0)`);
  return sha;
}

/** Files changed since BASE, committed or not. */
export function changedFiles(root: string, base: string): string[] {
  const tracked = git(root, "diff", "--name-only", base) ?? "";
  const untracked = git(root, "ls-files", "--others", "--exclude-standard") ?? "";
  return [...new Set(`${tracked}\n${untracked}`.split("\n").filter(Boolean))].sort();
}

/** Commit subjects and bodies on this branch since BASE. */
export function commitMessages(root: string, base: string): string {
  return git(root, "log", "--format=%B", `${base}..HEAD`) ?? "";
}

export function registerAt(root: string, config: RegisterConfig, rev: string): Item[] {
  const rows = expandSources(root, config.sources).flatMap((s) => parseRegister(git(root, "show", `${rev}:${s}`) ?? "", s));
  return normalize(rows, config).items;
}

/** Pins with a proof in a changed file, or written on a changed atlas line. */
export function touchedPins(atlas: Atlas, results: AtlasPinResult[], changed: string[], atlasChanged = false): AtlasPinResult[] {
  const files = new Set(changed);
  // Intrinsic pins and provided ones (withProvided puts them on their capabilities): one relation, one rule.
  const provided = [...allCapabilities(atlas).values()].flatMap(({ cap }) => (cap.provided ?? []).map((pin) => ({ pin })));
  const touched = new Set([...atlasPins(atlas), ...provided].filter(({ pin }) => atlasChanged || pin.proofs.some((p) => files.has(p.file))).map(({ pin }) => pin.id));
  return results.filter((r) => touched.has(r.name));
}

/** Items added or moved between two registers, then items named in MESSAGES. */
export function registerChanges(before: Item[], after: Item[], messages = ""): RegisterChange[] {
  const was = new Map(before.map((i) => [i.id, i]));
  const out: RegisterChange[] = [];
  for (const i of after) {
    const prior = was.get(i.id);
    if (prior?.state === i.state && prior.what === i.what) continue;
    out.push({ id: i.id, what: i.what, from: prior?.state ?? null, to: i.state });
  }
  const seen = new Set(out.map((c) => c.id));
  const ids = new Set(messages.match(/\b[A-Z][A-Z0-9]*-\d+\b/g) ?? []);
  for (const i of after) if (ids.has(i.id) && !seen.has(i.id)) out.push({ id: i.id, what: i.what, from: i.state, to: i.state, mentioned: true });
  return out;
}

/** The report as evidence (NS-296): the touched pins and the ratchets, observed and judged, unknown kept apart. */
export function evidenceOf(r: CiReport, revision = "HEAD", at = new Date().toISOString()): Envelope {
  const pins = r.pins.map((p) => pinObservation(p, revision, at));
  const ratchets = r.ratchets.map((x) => ratchetObservation(x, revision, at));
  const bad = r.ratchets.filter((x) => x.status === "regressed" || x.status === "error");
  return envelope(
    revision,
    [...pins, ...ratchets],
    [
      judge("touched pins", pins, r.pins.filter((p) => !p.holds).map((p) => `${p.name} does not hold`), [], r.pins.filter((p) => !p.holds).map(pinNext)),
      judge("ratchets", ratchets, bad.filter((x) => x.status === "regressed").map((x) => `${x.name} regressed`), bad.filter((x) => x.status === "error").map((x) => `${x.name} could not be measured`), bad.map((x) => `hs ratchet ${x.name} --run${x.status === "error" ? " --fresh" : ""}`)),
    ],
    at,
  );
}

/** Fails closed: a ratchet that could not be measured stops the check as a regression does, and says which it was. */
export const failed = (r: CiReport) => outcomeOf(evidenceOf(r).verdicts) !== "holds";

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

function delta(r: RatchetResult): string {
  if (r.reading === undefined || r.baseline === undefined || r.reading === r.baseline) return "";
  const d = +(r.reading - r.baseline).toFixed(3);
  return d > 0 ? `+${d}` : String(d);
}

export function renderComment(r: CiReport): string {
  const e = evidenceOf(r);
  const outcome = outcomeOf(e.verdicts);
  const out = [MARKER, `### ${outcome === "holds" ? "✓" : outcome === "unknown" ? "?" : "✗"} Haystack`, "", `${r.changed.length} files changed since \`${r.base.slice(0, 7)}\`.`, ""];
  out.push("**Touched pins**", "");
  if (!r.pins.length) out.push("No pin's proving test changed.", "");
  else {
    out.push("| | pin | claim |", "| --- | --- | --- |");
    for (const p of r.pins) out.push(`| ${p.holds ? "✓" : "✗"} | \`${p.name}\` | ${cell(p.claim)}${p.detail.length ? ` — ${cell(p.detail.join("; "))}` : ""} |`);
    out.push("");
  }
  out.push("**Ratchets**", "");
  if (!r.ratchets.length) out.push("No ratchets defined.", "");
  else {
    out.push("| | ratchet | reading | baseline | Δ | status |", "| --- | --- | ---: | ---: | ---: | --- |");
    for (const x of r.ratchets) {
      const mark = x.status === "regressed" ? "✗" : x.status === "error" ? "?" : "✓";
      out.push(`| ${mark} | \`${x.name}\` | ${x.reading ?? "?"} | ${x.baseline ?? "—"} | ${delta(x)} | ${x.status}${x.detail ? ` — ${cell(x.detail)}` : ""} |`);
    }
    out.push("");
  }
  out.push("**Register items**", "");
  if (!r.items.length) out.push("No register item added, moved or named.");
  else
    for (const i of r.items)
      out.push(`- **${i.id}** ${i.mentioned ? `(${i.to}, named in a commit)` : i.from === null ? `added as ${i.to}` : i.from === i.to ? `reworded (${i.to})` : `${i.from} → ${i.to}`}: ${i.what}`);
  if (r.unclaimed?.length) {
    out.push("", `**Changed, and no promise's proof reaches it** (${r.unclaimed.length})`, "");
    for (const f of r.unclaimed.slice(0, 15)) out.push(`- \`${f}\``);
    out.push("", "Write a promise for it in the atlas, or say in review why it needs none. `hs assess` shows the whole picture.");
  }
  // The envelope in one line: what was judged, and how much of it was run rather than reused.
  const next = nextSteps(e);
  if (next.length) out.push("", `**Next:** ${next.map((n) => `\`${n}\``).join(" · ")}`);
  out.push("", renderTally(e));
  return out.join("\n") + "\n";
}

/** The comment's last line: holds, fails, unknown and not run (a fail-fast gate's blocked requirements), then what was read. */
export function renderTally(e: Envelope): string {
  const t = tally(e);
  return `<sub>${verdictWords(t, " verdicts")} — over ${t.observations} observations, ${t.reused} reused, ${t.errors} not run</sub>`;
}

// The workflow template is written by hs init as well, so it lives with init in core (NS-308: core never imports up).
export { workflow } from "./init.ts";
