// NS-416: what landed, read from the landing receipts (<git common dir>/haystack/landings/*.json).

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { closedOf, proposedOf, type Landing } from "./land.ts";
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

/** The committer time of a ref, for `--since REF`. */
export function refTime(root: string, ref: string): Date {
  const r = Bun.spawnSync(["git", "log", "-1", "--format=%cI", ref], { cwd: root, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`--since ${ref}: not a ref in this repository`);
  return new Date(r.stdout.toString().trim());
}

export function renderHistory(ls: Landing[]): string {
  if (!ls.length) return "no landings in that time";
  return ls
    .map((l) => {
      const by = l.changes.filter((c) => c.status === "stacked").map((c) => c.lane ?? c.name);
      const gate = l.gate ? `${l.gate.name} ${l.gate.passed ? "passed" : "failed"}` : "no gate";
      return `${l.at.slice(0, 16).replace("T", " ")}  ${l.status.padEnd(15)} ${l.id}  ${l.head.slice(0, 8)}\n    stacked: ${by.join(", ") || "-"}  ${l.status === "landed" ? `closed: ${closedOf(l).join(", ") || "-"}` : `proposed: ${proposedOf(l).join(", ") || "-"}`}  gate: ${gate}`;
    })
    .join("\n");
}
