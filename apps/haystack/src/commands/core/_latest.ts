// Which item was made last (hs show with no ID). The register has no date column, so it is read from what is recorded: rows not yet
// committed, else the newest commit that added a row, else the highest number. The rule that picked it is said with it.

import { gitHere } from "../../git.ts";
import { mainPrefix } from "../../register-plan.ts";
import type { Item } from "../../register.ts";

const ROW = /^([+-])\s*\|\s*([^|]+?)\s*\|/;

/** The ids a diff adds and does not also remove: an edited or moved row is not a new one. */
function added(diff: string, known: Set<string>): string[] {
  const now = new Set<string>();
  const before = new Set<string>();
  for (const line of diff.split("\n")) {
    const m = ROW.exec(line);
    if (m && known.has(m[2]!)) (m[1] === "+" ? now : before).add(m[2]!);
  }
  return [...now].filter((id) => !before.has(id));
}

/** The highest number among `ids`, those of the register's usual prefix first: ids are given out in order. */
function highest(ids: string[], items: Item[]): Item {
  const main = `${mainPrefix(items)}-`;
  const rank = (id: string) => [id.startsWith(main) ? 1 : 0, Number(/(\d+)$/.exec(id)?.[1] ?? 0)] as const;
  const best = [...ids].sort((a, b) => rank(b)[0] - rank(a)[0] || rank(b)[1] - rank(a)[1])[0]!;
  return items.find((i) => i.id === best)!;
}

export function latest(root: string, items: Item[]): { item: Item; rule: string } {
  const known = new Set(items.map((i) => i.id));
  const files = [...new Set(items.map((i) => i.source))].filter((f) => !f.startsWith("provider:"));
  const fresh = added(gitHere(root, "diff", "-U0", "--no-color", "--no-ext-diff", "HEAD", "--", ...files), known);
  if (fresh.length) return { item: highest(fresh, items), rule: "the newest row not yet committed" };
  const log = gitHere(root, "log", "-n", "50", "--no-color", "--no-ext-diff", "-U0", "-p", "--format=%x00%h %cs", "--", ...files);
  for (const commit of log.split("\0").slice(1)) {
    const ids = added(commit, known);
    if (ids.length) return { item: highest(ids, items), rule: `added by the newest commit that added a row (${commit.split("\n")[0]})` };
  }
  return { item: highest([...known], items), rule: "the highest number: no commit here shows a row being added" };
}
