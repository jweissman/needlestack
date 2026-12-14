// NS-416: what landed, read from the landing receipts (<git common dir>/haystack/landings/*.json).

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { closedOf, leftOut, proposedOf, type Landing } from "./land.ts";
import { commonDir } from "./lanes.ts";

/** The receipts newer than `since` (a Date), newest first. A receipt that cannot be read is skipped. */
export async function landingHistory(root: string, since: Date): Promise<Landing[]> {
  const dir = join(commonDir(root), "haystack", "landings");
  if (!existsSync(dir)) return [];
  const out: Landing[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    try {
      const l = (await Bun.file(join(dir, f)).json()) as Landing;
      if (l.at && new Date(l.at) >= since) out.push(l);
    } catch {}
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** A closure read back from git (NS-429): the "Land ID…: close its register item" commit a landing makes on trunk. */
export interface Recovered {
  at: string;
  sha: string;
  closed: string[];
}

/**
 * Closures recovered from git history, newer than `since`, that no local receipt accounts for (`local`: every receipt,
 * not only the window's, or a landing just outside the window reappears as recovered). Receipts live under the
 * git directory and do not travel with a clone; the closure commits do. Newest first.
 */
export function recoveredClosures(root: string, since: Date, local: Landing[]): Recovered[] {
  const r = Bun.spawnSync(["git", "log", "--first-parent", `--since=${since.toISOString()}`, "--extended-regexp", "--grep=^Land .*: close (its|their) register item", "--format=%H%x09%cI%x09%s"], { cwd: root, stderr: "ignore" });
  if (r.exitCode !== 0) return [];
  const known = new Set(local.filter((l) => l.status === "landed").flatMap((l) => [...closedOf(l), ...l.changes.map((c) => c.tip ?? "")]));
  const heads = new Set(local.map((l) => l.head));
  const out: Recovered[] = [];
  for (const line of r.stdout.toString().split("\n").filter(Boolean)) {
    const [sha, at, subject] = line.split("\t") as [string, string, string];
    const m = /^Land (.+?): close (?:its|their) register items?$/.exec(subject);
    // git's --since is whole seconds: a closure in the same second as `since` passes it, so the window is applied here.
    if (!m || heads.has(sha) || new Date(at) < since) continue;
    const closed = m[1]!.split(/\s+/).filter((id) => !known.has(id));
    if (closed.length) out.push({ at, sha, closed });
  }
  return out;
}

/** The committer time of a ref, for `--since REF`. */
export function refTime(root: string, ref: string): Date {
  const r = Bun.spawnSync(["git", "log", "-1", "--format=%cI", ref], { cwd: root, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`--since ${ref}: not a ref in this repository`);
  return new Date(r.stdout.toString().trim());
}

const two = (n: number) => String(n).padStart(2, "0");

/** NS-568: a time as the person reading sees it, in this machine's zone (as the run's progress lines are), to the minute. */
export function localStamp(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 16).replace("T", " ") : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Which zone the times are in, said once: "UTC" or "local, UTC+05:30". */
export function zoneWords(now = new Date()): string {
  const off = -now.getTimezoneOffset();
  if (off === 0) return "UTC";
  return `local, UTC${off < 0 ? "-" : "+"}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}`;
}

export function renderHistory(ls: Landing[], recovered: Recovered[] = []): string {
  const note = `landing history is local to this checkout: receipts live under .git and do not travel with a clone; ${zoneWords() === "UTC" ? "times are UTC" : `times are ${zoneWords()}`}`;
  const rec = recovered.length ? [`recovered from git (closure commits, no receipt here):`, ...recovered.map((r) => `${localStamp(r.at)}  closed: ${r.closed.join(", ")}  ${r.sha.slice(0, 8)}  (from git)`)] : [];
  if (!ls.length && !recovered.length) return `no landings in that time\n${note}`;
  return [note, ...(ls.length ? [renderLocal(ls)] : []), ...rec].join("\n");
}

function renderLocal(ls: Landing[]): string {
  return ls
    .map((l) => {
      const by = l.changes.filter((c) => c.status === "stacked").map((c) => c.lane ?? c.name);
      const gate = l.gate ? `${l.gate.name} ${l.gate.passed ? "passed" : "failed"}` : "no gate";
      const out = leftOut(l);
      return `${localStamp(l.at)}  ${l.status.padEnd(15)} ${l.id}  ${l.head.slice(0, 8)}\n    stacked: ${by.join(", ") || "-"}  ${l.status === "landed" ? `closed: ${closedOf(l).join(", ") || "-"}` : `proposed: ${proposedOf(l).join(", ") || "-"}`}  gate: ${gate}${out.length ? `\n    left out: ${out.map((o) => `${o.name} (${o.status}: ${o.why})`).join(", ")}` : ""}`;
    })
    .join("\n");
}
