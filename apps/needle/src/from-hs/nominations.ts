// The pals' nominations, as the plan reads them: what `hs intake` (apps/needle/src/from-hs/intake.ts) recorded per
// clone, in .git/haystack, where each fades after a week. Nominations lift an item among its peers; they never change state.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { haystackDir } from "../../../haystack/src/ledger.ts";

export interface Nomination {
  id: string;
  by: string;
  face?: string;
  why: string;
  at: string;
  post: string;
}

export const stateDir = (root: string) => haystackDir(root) ?? join(root, ".haystack-state");

/** Open nominations: from the last `days` days, newest first, one per pal and item. */
export function readNominations(root: string, now = new Date(), days = 7): Map<string, Nomination[]> {
  const file = join(stateDir(root), "nominations.ndjson");
  const out = new Map<string, Nomination[]>();
  if (!existsSync(file)) return out;
  const since = now.getTime() - days * 86_400_000;
  const all = readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Nomination).filter((n) => Date.parse(n.at) >= since).reverse();
  for (const n of all) {
    const list = out.get(n.id) ?? [];
    if (!list.some((x) => x.by === n.by)) list.push(n);
    out.set(n.id, list);
  }
  return out;
}
