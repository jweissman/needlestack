// hs ci: what a change touches, as a pull request comment. The pins whose
// proving tests changed, each ratchet's reading against its baseline, and the
// register items the change adds, moves or names. Git is the only input.

import type { RegisterConfig } from "../../../packages/protocol/src/index.ts";
import type { RatchetResult } from "./ratchet-verdict.ts";
import { allPins, type AtlasPinResult } from "./pins.ts";
import type { Atlas } from "./atlas.ts";
import { envelope, judge, nextSteps, outcomeOf, pinObservation, ratchetObservation, tally, verdictWords, type Envelope } from "./evidence.ts";
import { pinNext } from "./pin-verdict.ts";
import { expandSources, type Item } from "./register.ts";
import { normalize, parseRegister } from "./register-parse.ts";
import { gitRaw } from "./git.ts";
import { headShaFromFiles, indexJob, memoized, prefetch, statusJob, statusLines, statusZ } from "./gitmemo.ts";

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
  /** Why the register was not compared with the base (NS-802): then `items` holds only those a commit names. */
  uncompared?: string;
  /** The provider that gives nothing to read here, and why: its pins and items are not in the report, so it cannot say that all holds (NS-827). */
  unread?: string;
  /** Changed code no promise's proof reaches (NS-321, hs assess). */
  unclaimed?: string[];
  /** The promises to prove again and by how many specs, and what that rests on: hs assess's own answer (NS-834). */
  reached?: { promises: number; specs: number; says: string };
  /** Providers of the feature map with nothing to read here: what the change reaches of their promises is not known. */
  mapUnread?: string[];
}

const git = gitRaw;

/** The merge base of REF and HEAD, so the report covers only this branch's work. */
export function mergeBase(root: string, ref: string): string {
  const sha = memoized(root, `mergeBase\0${ref}`, () => git(root, "merge-base", ref, "HEAD") ?? null)?.trim();
  if (!sha) throw new Error(`cannot find a merge base with ${ref}; fetch it first (actions/checkout fetch-depth: 0)`);
  return sha;
}

/** Files changed since BASE, committed or not, each with how: A new, D gone, M changed, R the name it had before. Since HEAD, the status says it all; since another, it says which files are new. */
export function changesSince(root: string, base: string): Map<string, string> {
  const status = statusLines(statusZ(root) ?? "");
  const how = new Map<string, string>();
  const here = base === "HEAD" || base === headShaFromFiles(root);
  if (!here) {
    const said = (memoized(root, `changed\0${base}`, () => git(root, ...CHANGED(base)) ?? null) ?? "").split("\0").filter(Boolean);
    for (let i = 0; i + 1 < said.length; i += 2) {
      const moved = /^[RC]/.test(said[i]!);
      if (said[i]!.startsWith("R")) how.set(said[i + 1]!, "R");
      if (moved) i++;
      how.set(said[i + 1]!, moved ? "A" : said[i]![0]!);
    }
  }
  for (const l of status) {
    const code = l.slice(0, 2);
    if (here || code === "??") how.set(l.slice(3), code.includes("D") ? "D" : /[?ARC]/.test(code) ? "A" : "M");
  }
  return how;
}

/** Those files, by name; one that was moved by its new name alone. */
export const changedFiles = (root: string, base: string): string[] => [...changesSince(root, base)].flatMap(([path, how]) => (how === "R" ? [] : [path])).sort();
const CHANGED = (base: string) => ["diff", "--name-status", "-z", base];

/** What a report on a change asks git, asked at once (NS-814): how things stand, where the branch left REF, and what changed since. */
export async function askOfChange(root: string, ref: string): Promise<void> {
  const text = (o: string) => o;
  await prefetch(root, { ...statusJob, ...indexJob, [`mergeBase\0${ref}`]: { args: ["merge-base", ref, "HEAD"], parse: text } });
  let base: string;
  try {
    base = mergeBase(root, ref);
  } catch {
    return; // whoever asks for it says so
  }
  if (base !== headShaFromFiles(root)) await prefetch(root, { [`changed\0${base}`]: { args: CHANGED(base), parse: text } });
}
/** What REF is where none is given. */
export const baseRef = (given?: string): string => given ?? process.env.HAYSTACK_CI_BASE ?? "origin/main";

/** Commit subjects and bodies on this branch since BASE. */
export function commitMessages(root: string, base: string): string {
  return git(root, "log", "--format=%B", `${base}..HEAD`) ?? "";
}

/** The register's files at REV; what a provider gave there is providedAt's to say. */
export function registerAt(root: string, config: RegisterConfig, rev: string): Item[] {
  const rows = expandSources(root, config.sources).filter((s) => !s.startsWith("provider:")).flatMap((s) => parseRegister(git(root, "show", `${rev}:${s}`) ?? "", s));
  return normalize(rows, config).items;
}

/** Pins with a proof in a changed file, or written on a changed atlas line. */
export function touchedPins(atlas: Atlas, results: AtlasPinResult[], changed: string[], atlasChanged = false): AtlasPinResult[] {
  const files = new Set(changed);
  const touched = new Set(allPins(atlas).filter(({ pin }) => atlasChanged || pin.proofs.some((p) => files.has(p.file))).map(({ pin }) => pin.id));
  return results.filter((r) => touched.has(r.name));
}

/** Items added or moved between two registers, then items named in MESSAGES. */
export function registerChanges(before: Pick<Item, "id" | "state" | "what">[], after: Item[], messages = ""): RegisterChange[] {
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
      judge("ratchets", ratchets, bad.filter((x) => x.status === "regressed").map((x) => `${x.name} regressed`), bad.filter((x) => x.status === "error").map((x) => `${x.name} ${x.stale ? "was not" : "could not be"} measured`), bad.map((x) => (x.stale ? "hs ci --run" : `hs ratchets ${x.name} --run${x.status === "error" ? " --fresh" : ""}`))),
    ],
    at,
  );
}

/** Fails closed: a ratchet that could not be measured stops the check as a regression does, and says which it was. */
export const failed = (r: CiReport) => outcomeOf(evidenceOf(r).verdicts) !== "holds";

/** A comment has 65,536 characters at GitHub: each list says its first rows, and how many more there are; --json has them all. */
const ROWS = 50;
const cut = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const cell = (s: string) => cut(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
const first = <T>(rows: T[], line: (r: T) => string, urgent: (r: T) => boolean = () => false): string[] => [
  ...[...rows.filter(urgent), ...rows.filter((r) => !urgent(r))].slice(0, ROWS).map(line),
  ...(rows.length > ROWS ? ["", `… and ${rows.length - ROWS} more: \`hs ci --json\` has them all`] : []),
];

function delta(r: RatchetResult): string {
  if (r.reading === undefined || r.baseline === undefined || r.reading === r.baseline) return "";
  const d = +(r.reading - r.baseline).toFixed(3);
  return d > 0 ? `+${d}` : String(d);
}

export function renderComment(r: CiReport): string {
  const e = evidenceOf(r);
  const outcome = outcomeOf(e.verdicts);
  // Nothing judged is not something that held (NS-818).
  const mark = outcome === "fails" ? "✗" : outcome === "holds" && !r.unread ? "✓" : "?";
  const out = [MARKER, r.unread ? `### ${mark} Haystack: the register was not read` : e.observations.length ? `### ${mark} Haystack` : r.reached?.promises ? `### Haystack: nothing judged here, ${r.reached.promises} promise${r.reached.promises === 1 ? "" : "s"} to prove again` : r.mapUnread ? "### ? Haystack: the feature map was not read" : "### Haystack: nothing to judge", "", `${r.changed.length} files changed since \`${r.base.slice(0, 7)}\`.`, ""];
  out.push("**Touched pins**", "");
  if (r.unread) out.push(`Not known: ${r.unread}`, "");
  else if (r.mapUnread) out.push(`Not known, since the feature map was not read: ${r.mapUnread.join("; ")}`, "");
  if (!r.pins.length) out.push(...(r.unread || r.mapUnread ? [] : ["No pin's proving test changed.", ""]));
  else {
    out.push("| | pin | claim |", "| --- | --- | --- |");
    out.push(...first(r.pins, (p) => `| ${p.holds ? "✓" : "✗"} | \`${p.name}\` | ${cell(p.claim)}${p.detail.length ? ` — ${cell(p.detail.join("; "))}` : ""} |`, (p) => !p.holds), "");
  }
  if (r.reached?.promises) out.push(`**Reached:** ${r.reached.promises} promise${r.reached.promises === 1 ? "" : "s"} to prove again, by ${r.reached.specs} spec${r.reached.specs === 1 ? "" : "s"}: \`hs assess --base ${r.base.slice(0, 9)}\` names them. ${r.reached.says}`, "");
  out.push("**Ratchets**", "");
  if (!r.ratchets.length) out.push("No ratchets defined.", "");
  else {
    out.push("| | ratchet | reading | baseline | Δ | status |", "| --- | --- | ---: | ---: | ---: | --- |");
    const mark = (x: RatchetResult) => (x.status === "regressed" ? "✗" : x.status === "error" ? "?" : "✓");
    out.push(...first(r.ratchets, (x) => `| ${mark(x)} | \`${x.name}\` | ${x.reading ?? "?"} | ${x.baseline ?? "—"} | ${delta(x)} | ${x.stale ? "not run" : x.status}${x.detail ? ` — ${cell(x.detail)}` : ""} |`, (x) => mark(x) !== "✓"), "");
  }
  out.push("**Register items**", "");
  if (r.uncompared) out.push(`Not compared with \`${r.base.slice(0, 7)}\`: ${r.uncompared}`, "");
  if (!r.items.length) out.push(r.uncompared ? "No commit here names an item." : "No register item added, moved or named.");
  else out.push(...first(r.items, (i) => `- **${i.id}** ${i.mentioned ? `(${i.to}, named in a commit)` : i.from === null ? `added as ${i.to}` : i.from === i.to ? `reworded (${i.to})` : `${i.from} → ${i.to}`}: ${cut(i.what)}`));
  if (r.unclaimed?.length) {
    out.push("", `**Changed, and no promise's proof imports or reads it** (${r.unclaimed.length})`, "");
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
  if (!t.observations) return "<sub>no verdict: no pin's proving test changed, and no ratchet is defined</sub>";
  return `<sub>${verdictWords(t, " verdicts")} — over ${t.observations} observations, ${t.reused} reused, ${t.errors} not run</sub>`;
}

// The workflow template is written by hs init as well, so it lives with init in core (NS-308: core never imports up).
export { workflow } from "./init.ts";
