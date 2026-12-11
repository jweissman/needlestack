// hs plan "my work" (NS-336): read-only planning for a described piece of work. It sizes the work, finds and ranks the
// register rows that already cover it, proposes the rows that are missing as a dry-run patch (never applied here),
// summarises recent commits and the proofs of the capabilities it touches, lists the designs and decisions that mention
// it, and ends on one literal next step. The optional advisor is a declared command that reads the gathered context
// on stdin; its answer is shown, never acted on, and hs calls no network or model itself.
// Heuristics are word cues and counts, so the same text and repository always give the same plan.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { allCapabilities, type Atlas } from "./atlas.ts";
import { checkAtlasPins } from "./pins.ts";
import { nextId, planAdd, type Item } from "./register.ts";
import { overlap, words } from "./tidy.ts";

export const PLAN_SCHEMA = 1;
const COVERS = 0.75;
export type Size = "initiative" | "epic" | "story" | "defect";

/** A crude stem, for matching words across forms (landing, lands, landed). */
const stem = (w: string) => (w.length > 5 ? w.replace(/(ing|ed|es|s)$/, "") : w.replace(/s$/, ""));
const stems = (t: string) => new Set([...words(t)].map(stem));

export interface Row {
  id: string;
  what: string;
  state: string;
  pri: string;
  kind: string;
  capability?: string;
  score: number;
}

/** The register rows most like TEXT: shared words (tidy's similarity), capability matches and ids written in the text. */
export function rankRows(text: string, items: Item[], direct: Set<string>, top = 8): Row[] {
  const want = stems(text);
  return items
    .filter((i) => i.kind !== "initiative" && !i.id.startsWith("I-"))
    .map((i) => {
      let s = overlap(text, i.what);
      if (!s && want.size) {
        const have = stems(i.what);
        s = ([...want].filter((w) => have.has(w)).length / want.size) * 0.6;
      }
      if (s && i.capability && direct.has(i.capability)) s += 0.15;
      if (new RegExp(`(^|[^\\w-])${i.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`).test(text)) s = 1;
      if (i.state === "closed") s *= 0.9;
      return { id: i.id, what: i.what, state: i.state, pri: i.pri, kind: i.kind, ...(i.capability ? { capability: i.capability } : {}), score: Math.round(Math.min(1, s) * 100) / 100 };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || Number(a.state === "closed") - Number(b.state === "closed") || a.id.localeCompare(b.id))
    .slice(0, top);
}

export interface Matched {
  id: string;
  title: string;
  /** True when the text names it (a word of its id or title), not only because a ranked row sits in it. */
  direct: boolean;
}

/** The atlas capabilities the text names, then those the ranked rows sit in; at most three. */
export function matchCapabilities(text: string, atlas: Atlas, rows: Row[]): Matched[] {
  const want = stems(text);
  const caps = allCapabilities(atlas);
  const weight = new Map<string, number>();
  const directIds = new Set<string>();
  for (const [id, { cap }] of caps) {
    const named = new Set([...stems(`${id} ${id} ${cap.title}`)]);
    const hit = [...want].filter((w) => named.has(w)).length;
    if (hit) (weight.set(id, hit), directIds.add(id));
  }
  for (const r of rows.slice(0, 5)) if (r.capability && caps.has(r.capability)) weight.set(r.capability, (weight.get(r.capability) ?? 0) + r.score);
  return [...weight]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([id]) => ({ id, title: caps.get(id)!.cap.title, direct: directIds.has(id) }));
}

/** Which capabilities the text names directly, before rows are ranked (they lift their own rows). */
export function directCapabilities(text: string, atlas: Atlas): Set<string> {
  const want = stems(text);
  const out = new Set<string>();
  for (const [id, { cap }] of allCapabilities(atlas)) {
    const named = stems(`${id} ${cap.title}`);
    if ([...want].some((w) => named.has(w))) out.add(id);
  }
  return out;
}

const INITIATIVE = /\b(initiatives?|programme|program|platform|overhaul|roadmap|strategy|rewrite|from scratch|end[- ]to[- ]end|migrate|migration|everything)\b/i;
const EPIC = /\b(epic|redesign|rework|refactor|across|support for|several|multiple|workflow)\b/i;
const DEFECT = /\b(fix|fixes|bug|broken|regression|typo|wrong|fails|failing|crashes|crashing|no longer|doesn't|does not|stops?|incorrect)\b/i;

export interface Sizing {
  kind: Size;
  why: string;
}

/** Initiative, epic, story or defect, by word cues and how many capabilities and open rows the work touches. */
export function sizeWork(text: string, rows: Row[], caps: Matched[]): Sizing {
  const touched = new Set([...caps.map((c) => c.id), ...rows.filter((r) => r.score >= 0.3 && r.capability).map((r) => r.capability!)]);
  const open = rows.filter((r) => r.state !== "closed" && r.score >= 0.3).length;
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  const reach = `${n(touched.size, "capability").replace("capabilitys", "capabilities")} and ${n(open, "open row")}`;
  const cue = (re: RegExp) => re.exec(text)?.[1]?.toLowerCase();
  const init = cue(INITIATIVE);
  if (init) return { kind: "initiative", why: `the word "${init}" names a programme of work (${reach})` };
  if (touched.size >= 5) return { kind: "initiative", why: `it reaches ${touched.size} capabilities` };
  const defect = cue(DEFECT);
  if (defect && touched.size <= 2) return { kind: "defect", why: `"${defect}" says something that exists is wrong (${reach})` };
  const epic = cue(EPIC);
  if (epic) return { kind: "epic", why: `the word "${epic}" says it spans stories (${reach})` };
  if (touched.size >= 3) return { kind: "epic", why: `it touches ${touched.size} capabilities (${[...touched].join(", ")})` };
  if (open >= 6) return { kind: "epic", why: `${open} open rows already circle it` };
  return { kind: "story", why: `${reach}: one capability's worth of change` };
}

export interface Proposal {
  id: string;
  kind: string;
  pri: string;
  what: string;
  capability?: string;
  /** The register line `hs register add` would write. */
  row: string;
  path: string;
  command: string;
}

/** `hs register add …` for the work, as a dry run: the row it would write. Nothing is written. */
export async function propose(root: string, config: HaystackConfig, items: Item[], text: string, size: Sizing, caps: Matched[], rows: Row[]): Promise<Proposal | undefined> {
  // An open row that already reads as this work (three words in four shared) covers it: no proposal.
  if (rows[0] && rows[0].score >= COVERS && rows[0].state !== "closed") return undefined;
  const kind = size.kind === "defect" ? "defect" : size.kind === "initiative" ? "initiative" : "requirement";
  const capability = caps.find((c) => c.direct)?.id ?? rows.find((r) => r.capability)?.capability;
  const what = text.replace(/\s+/g, " ").trim().replace(/^./, (c) => c.toUpperCase());
  // An initiative takes the next number in the prefix the register's initiatives already use (I-3, or OR-11 beside OR-1).
  const initiativePrefix = items.find((i) => i.kind === "initiative")?.id.replace(/-\d+$/, "") ?? "I";
  const used = items.map((i) => (i.id.startsWith(`${initiativePrefix}-`) ? Number(i.id.slice(initiativePrefix.length + 1)) : -1)).filter((n) => Number.isInteger(n));
  const id = kind === "initiative" ? `${initiativePrefix}-${Math.max(-1, ...used) + 1}` : nextId(items);
  const register = config.register ?? {};
  try {
    const patch = await planAdd(root, register, { id, what, kind, pri: "P2", ...(capability && kind !== "initiative" ? { capability } : {}) });
    const old = existsSync(join(root, patch.path)) ? readFileSync(join(root, patch.path), "utf8").split("\n") : [];
    const before = new Set(old);
    const row = patch.next.split("\n").find((l) => !before.has(l) && l.trim()) ?? patch.description;
    const q = JSON.stringify(what);
    const command = `hs register add --what ${q} --kind ${kind} --pri P2${capability && kind !== "initiative" ? ` --capability ${capability}` : ""}${kind === "initiative" ? ` --id ${id}` : ""}`;
    return { id, kind, pri: "P2", what, ...(capability && kind !== "initiative" ? { capability } : {}), row, path: patch.path, command };
  } catch {
    return undefined;
  }
}

export interface Commit {
  sha: string;
  subject: string;
}

const git = (root: string, args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "ignore" });
  return r.exitCode === 0 ? r.stdout.toString() : "";
};

/** The files of a capability: what its pins name as proof, and tracked files named for it. */
export function capabilityFiles(root: string, atlas: Atlas, ids: string[]): string[] {
  const caps = allCapabilities(atlas);
  const tracked = git(root, ["ls-files"]).split("\n").filter(Boolean);
  const out = new Set<string>();
  for (const id of ids) {
    for (const p of [...(caps.get(id)?.cap.pins ?? []), ...(caps.get(id)?.cap.provided ?? [])]) for (const f of p.proofs) out.add(f.file);
    if (id.length >= 4)
      for (const f of tracked) {
        const base = f.split("/").pop()!.replace(/\.[^.]+$/, "").replace(/\.test$/, "");
        if (base === id || base.startsWith(`${id}-`) || base.startsWith(`${id}.`)) out.add(f);
      }
  }
  return [...out].filter((f) => existsSync(join(root, f)) || tracked.includes(f)).slice(0, 300);
}

export function recentCommits(root: string, files: string[], days: number): Commit[] {
  if (!files.length) return [];
  return git(root, ["log", `--since=${days} days ago`, "--no-merges", "--format=%h%x09%s", "-n", "60", "--", ...files])
    .split("\n")
    .filter(Boolean)
    .map((l) => ({ sha: l.slice(0, l.indexOf("\t")), subject: l.slice(l.indexOf("\t") + 1) }));
}

export interface PinLine {
  capability: string;
  claim: string;
  holds: boolean;
  proof: string;
  why?: string;
}

export async function pinVerdicts(root: string, atlas: Atlas, revision: string, ids: string[]): Promise<PinLine[]> {
  const all = await checkAtlasPins(root, atlas, revision).catch(() => []);
  return all
    .filter((p) => ids.includes(p.capability))
    .map((p) => ({ capability: p.capability, claim: p.claim, holds: p.holds, proof: p.proof ?? "reference", ...(p.detail.length ? { why: p.detail[0] } : p.stale ? { why: p.stale } : {}) }));
}

export interface DocHit {
  path: string;
  title: string;
  line: string;
}

/** Designs and decisions that name a ranked row's id, or share at least two key terms with the work. */
export function docsMentioning(root: string, text: string, ids: string[], capIds: string[], top: number): DocHit[] {
  const terms = [...new Set([...[...words(text)].filter((w) => w.length >= 4).map(stem), ...capIds.filter((c) => c.length >= 4).map(stem)])];
  const need = Math.min(2, terms.length);
  const hits: (DocHit & { score: number })[] = [];
  for (const dir of ["docs/design", "docs/decisions"]) {
    if (!existsSync(join(root, dir))) continue;
    for (const f of readdirSync(join(root, dir)).filter((n) => n.endsWith(".md")).sort()) {
      const body = readFileSync(join(root, dir, f), "utf8");
      const lines = body.split("\n");
      const idHits = ids.filter((id) => new RegExp(`(^|[^\\w-])${id}($|[^\\w-])`).test(body));
      const low = body.toLowerCase();
      const termHits = terms.filter((t) => low.includes(t));
      if (!idHits.length && termHits.length < need) continue;
      const count = (l: string) => (idHits.some((id) => l.includes(id)) ? 100 : 0) + termHits.filter((t) => l.toLowerCase().includes(t)).length;
      const best = lines.map((l, k) => ({ l, k, n: count(l) })).filter((x) => x.n && x.l.trim() && !x.l.startsWith("#")).sort((a, b) => b.n - a.n || a.k - b.k)[0];
      const title = lines.find((l) => l.startsWith("# "))?.slice(2).trim() ?? f;
      const line = (best?.l ?? lines.find((l) => l.startsWith("## ")) ?? "").trim();
      hits.push({ path: `${dir}/${f}`, title, line: line.length > 110 ? `${line.slice(0, 109)}…` : line, score: idHits.length * 3 + termHits.length });
    }
  }
  return hits.sort((a, b) => b.score - a.score || b.path.localeCompare(a.path)).slice(0, top).map(({ score: _, ...h }) => h);
}

/** [plan] advisor as argv: a list as written, or one line split on spaces with quotes grouping. Never a shell. */
export function advisorArgv(config: HaystackConfig): string[] | undefined {
  const a = config.plan?.advisor;
  if (!a) return undefined;
  const argv = Array.isArray(a) ? a : [...a.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
  return argv.length ? argv : undefined;
}

export type Advice = { declared: false } | { declared: true; argv: string[]; output?: string; fault?: string };

/** Runs the declared advisor with the gathered context on stdin. Its stdout is advice to read; hs does nothing with it. */
export async function consult(root: string, config: HaystackConfig, context: string): Promise<Advice> {
  const argv = advisorArgv(config);
  if (!argv) return { declared: false };
  try {
    const p = Bun.spawn(argv, { cwd: root, stdin: new Blob([context]), stdout: "pipe", stderr: "pipe", timeout: 60_000 });
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    return code === 0 ? { declared: true, argv, output: out.trim() } : { declared: true, argv, fault: `exited ${code}` };
  } catch (e) {
    return { declared: true, argv, fault: (e as Error).message };
  }
}

export interface PlanReport {
  schema: number;
  text: string;
  size: Sizing;
  rows: Row[];
  capabilities: Matched[];
  proposal: (Proposal & { dryRun: true }) | null;
  recent: { days: number; files: number; commits: Commit[] };
  pins: { holding: number; total: number; claims: PinLine[] };
  docs: DocHit[];
  advisor: Advice;
  next: string[];
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const bar = (done: number, total: number, width = 8) => (total ? "█".repeat(Math.round((done / total) * width)).padEnd(width, "░").replace(/ /g, "░") : "░".repeat(width));

/** The next step: one literal hs command, or a short script of them to read and run. */
export function nextSteps(rows: Row[], proposal: Proposal | undefined): string[] {
  const open = rows.filter((r) => r.state !== "closed" && r.score >= 0.3).slice(0, 3);
  const read = (rs: Row[]) => `hs register show ${rs.map((r) => r.id).join(" ")}`;
  if (proposal) return [...(rows.length ? [read(rows.slice(0, 3))] : []), proposal.command];
  if (open.length) return [read(open)];
  return [read(rows.slice(0, 1))];
}

/** The plan as lines: short by default, more under --verbose. */
export function renderPlan(r: PlanReport, verbose: boolean): string {
  const out: string[] = [`PLAN  ${r.text}`, `  size: ${r.size.kind}: ${r.size.why}`];
  out.push("", "ROWS");
  if (!r.rows.length) out.push("  no register row shares words with this work");
  for (const w of r.rows.slice(0, verbose ? 8 : 5)) out.push(`  ${w.score.toFixed(2)}  ${w.id.padEnd(8)} ${w.state === "closed" ? "closed" : "open  "} ${w.pri.padEnd(2)}  ${cut(w.what, 88)}`);
  if (!r.proposal && r.rows[0] && r.rows[0].score >= COVERS && r.rows[0].state !== "closed") out.push(`# ${r.rows[0].id} already reads as this work: nothing to add`);
  if (r.proposal) {
    out.push("", "MISSING  (dry run: nothing is written)", `  + ${r.proposal.row}`, `    ${r.proposal.path}: ${r.proposal.id} as ${r.proposal.kind}`, `    ${r.proposal.command}`);
  }
  if (r.pins.total) {
    out.push("", `PROOFS  ${r.capabilities.map((c) => c.id).join(", ")}`, `  ${bar(r.pins.holding, r.pins.total)} ${r.pins.holding}/${r.pins.total} pins hold`);
    for (const p of r.pins.claims.filter((c) => !c.holds || verbose)) out.push(`  ${p.holds ? "✓" : "✗"} ${cut(p.claim, 70)}  (${p.capability}${p.why ? `: ${cut(p.why, 60)}` : p.proof === "runner" ? ", ran" : ", reference"})`);
  } else if (r.capabilities.length) out.push("", `PROOFS  ${r.capabilities.map((c) => c.id).join(", ")}: no pins`);
  if (r.recent.commits.length) {
    out.push("", `RECENT  ${r.recent.commits.length} commit${r.recent.commits.length === 1 ? "" : "s"} in ${r.recent.days} days touching ${r.recent.files} files of ${r.capabilities.map((c) => c.id).join(", ")}`);
    for (const c of r.recent.commits.slice(0, verbose ? 15 : 3)) out.push(`  ${c.sha} ${cut(c.subject, 90)}`);
  } else if (r.capabilities.length) out.push("", `RECENT  no commits in ${r.recent.days} days touching ${r.recent.files} files of ${r.capabilities.map((c) => c.id).join(", ")}`);
  if (r.docs.length) {
    out.push("", "DESIGNS AND DECISIONS");
    for (const d of r.docs.slice(0, verbose ? 12 : 4)) out.push(`  ${d.path}  ${cut(d.title, 60)}`, ...(d.line ? [`    ${d.line}`] : []));
  }
  if (!r.advisor.declared) out.push("", "# no advisor declared ([plan] advisor)");
  else {
    out.push("", "advisor (advisory)");
    if (r.advisor.fault) out.push(`  advisor ${r.advisor.argv[0]} did not answer: ${r.advisor.fault}`);
    else {
      const ls = (r.advisor.output ?? "").split("\n");
      out.push(...(r.advisor.output ? ls.slice(0, verbose ? 80 : 12).map((l) => `  ${l}`) : ["  (no output)"]), ...(!verbose && ls.length > 12 ? [`  … ${ls.length - 12} more lines (--verbose)`] : []));
    }
  }
  out.push("", `  next: ${r.next[0]}`, ...r.next.slice(1).map((n) => `        ${n}`));
  return out.join("\n");
}

/** Gathers the plan. Reads only: the register, the atlas, git history and docs; the advisor is the only thing it starts. */
export async function planWork(
  root: string,
  config: HaystackConfig,
  items: Item[],
  atlas: Atlas,
  text: string,
  o: { days?: number; revision: string; consult?: boolean },
): Promise<PlanReport> {
  const days = o.days ?? 14;
  const direct = directCapabilities(text, atlas);
  const rows = rankRows(text, items, direct);
  const capabilities = matchCapabilities(text, atlas, rows);
  const size = sizeWork(text, rows, capabilities);
  const proposal = await propose(root, config, items, text, size, capabilities, rows);
  const ids = capabilities.map((c) => c.id);
  const files = capabilityFiles(root, atlas, ids);
  const claims = await pinVerdicts(root, atlas, o.revision, ids);
  const docs = docsMentioning(root, text, rows.slice(0, 5).map((r) => r.id), ids, 12);
  const report: PlanReport = {
    schema: PLAN_SCHEMA,
    text,
    size,
    rows,
    capabilities,
    proposal: proposal ? { ...proposal, dryRun: true } : null,
    recent: { days, files: files.length, commits: recentCommits(root, files, days) },
    pins: { holding: claims.filter((c) => c.holds).length, total: claims.length, claims },
    docs,
    advisor: { declared: false },
    next: nextSteps(rows, proposal),
  };
  if (o.consult !== false) {
    // The advisor reads the report as plain text, without itself.
    report.advisor = await consult(root, config, renderPlan({ ...report, advisor: { declared: false } }, true));
  }
  return report;
}
