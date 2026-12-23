// The commits on the trunk and the files each changed, from the warehouse, which holds them already (NS-726): git is walked only where hs keeps nothing.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { gitLater } from "./git.ts";
import { trunkTip } from "./lanes.ts";
import { warehouse } from "./warehouse.ts";

export interface TrunkChange { sha: string; subject: string; files: string[] }

/** Newest first; a commit that changed no file by itself (a merge) is not one. */
export async function trunkChanges(root: string, config: HaystackConfig, days: number, now = new Date()): Promise<TrunkChange[]> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const db = await warehouse(root, config);
  const out = new Map<string, TrunkChange>();
  if (!db) {
    const log = (await gitLater(root, "log", `--since=${since}`, "--no-merges", "--no-renames", "--format=\u0001%H %s", "--name-only", trunkTip(root, config.land?.trunk))) ?? "";
    for (const block of log.split("\u0001").filter(Boolean)) {
      const [head = "", ...files] = block.split("\n").filter(Boolean);
      if (files.length) out.set(head, { sha: head.slice(0, head.indexOf(" ")), subject: head.slice(head.indexOf(" ") + 1), files });
    }
    return [...out.values()];
  }
  try {
    const named = new Map(db.query("select sha, subject from trunk_commit where julianday(at) >= julianday(?)").values(since) as [string, string][]);
    for (const [sha, path] of db.query("select sha, path from file_change where julianday(at) >= julianday(?) order by julianday(at) desc, rowid").values(since) as [string, string][]) {
      const c = out.get(sha);
      if (c) c.files.push(path);
      else out.set(sha, { sha, subject: named.get(sha) ?? "", files: [path] });
    }
    return [...out.values()];
  } finally {
    db.close();
  }
}
