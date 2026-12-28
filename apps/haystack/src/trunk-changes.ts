// The commits on the trunk and the files each changed, from the warehouse, which holds them already (NS-726): git is walked only where hs keeps nothing.

import { asked } from "./asking.ts";
import type { RunContext } from "./run-context.ts";
import { gitLater } from "./git.ts";
import { trunkTip } from "./lanes.ts";

export interface TrunkChange { sha: string; subject: string; files: string[] }

/** Newest first; a commit that changed no file by itself (a merge) is not one. */
export async function trunkChanges(ctx: RunContext, days: number, now = new Date()): Promise<TrunkChange[]> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const kept = await asked(ctx, "select c.sha, c.subject, json_group_array(f.path) files from file_change f join trunk_commit c on c.sha = f.sha where julianday(f.at) >= julianday($since) group by f.sha order by julianday(c.at) desc, min(c.rowid)", { since });
  if (kept) return kept.rows.map((r) => ({ sha: r.sha as string, subject: r.subject as string, files: JSON.parse(r.files as string) as string[] }));
  const out: TrunkChange[] = [];
  const log = (await gitLater(ctx.root, "log", `--since=${since}`, "--no-merges", "--no-renames", "--format=\u0001%H %s", "--name-only", trunkTip(ctx.root, ctx.config.land?.trunk))) ?? "";
  for (const block of log.split("\u0001").filter(Boolean)) {
    const [head = "", ...files] = block.split("\n").filter(Boolean);
    if (files.length) out.push({ sha: head.slice(0, head.indexOf(" ")), subject: head.slice(head.indexOf(" ") + 1), files });
  }
  return out;
}
