// What a lane is and where the list of them is kept. Apart from lanes.ts, so that the landing queue can read the lanes while
// removing a lane reads the queue.

import { join } from "node:path";
import { commonDirOf } from "./gitmemo.ts";

export type LaneKind = "clone" | "worktree" | "adopted";

export interface Lane {
  id: string;
  kind: LaneKind;
  branch: string;
  path: string;
  base: string;
  /** The commit it was put on, where that is not the trunk's: the tip then of the lane it stands on (NS-988). */
  on?: string;
  item?: string;
  created: string;
  /** NS-563: the paths its working copy was made without. */
  without?: string[];
  /** Set by hs land (NS-258): what the lane's branch held when a landing took it onto trunk. */
  landed?: LandedMark;
}

export interface LandedMark {
  at: string;
  /** The landing receipt id, and the trunk commit the landing produced. */
  landing: string;
  trunk: string;
  sha: string;
  /** The lane branch's tip that landed: commits after it are new work. */
  tip: string;
}

/** The shared .git directory, the same from the main checkout and every worktree. */
export function commonDir(root: string): string {
  const dir = commonDirOf(root);
  if (!dir) throw new Error(`${root} is not in a git repository`);
  return dir;
}

export const stateFile = (root: string) => join(commonDir(root), "haystack", "lanes.json");

export async function readLanes(root: string): Promise<Lane[]> {
  const file = Bun.file(stateFile(root));
  return (await file.exists()) ? ((await file.json()) as { lanes: Lane[] }).lanes : [];
}
