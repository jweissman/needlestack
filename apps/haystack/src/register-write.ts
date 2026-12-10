// Writing a register change under the checkout's lock (NS-423). The plan is made from a read taken before the lock;
// under the lock the sources are read again. Unchanged: write the plan. Changed: an add is planned again (its id
// comes from the fresh read, so two adds get two ids); a set is planned again only if its own row is as it was,
// else it is refused. Files are written atomically. Nothing slow (similarity, embeddings) runs inside the lock.

import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { planChange, type Change, type ChangePlan, type Runner } from "./adapters.ts";
import { withLock, writeAtomic } from "./lock.ts";
import { expandSources, readRegister, type Item } from "./register.ts";

export interface Seen {
  paths: string[];
  text: string;
  items: Item[];
}

async function fingerprint(root: string, paths: string[]): Promise<string> {
  return (await Promise.all(paths.map(async (p) => `${p}\n${await Bun.file(join(root, p)).text().catch(() => "")}`))).join("\u0000");
}

/** What the register looks like now: take it before planning, hand it to `commitChange`. */
export async function seeRegister(root: string, config: HaystackConfig): Promise<Seen> {
  const paths = expandSources(root, config.register?.sources).filter((s) => !s.startsWith("provider:"));
  return { paths, text: await fingerprint(root, paths), items: (await readRegister(root, config.register)).items };
}

/** An item as its row says it, wherever the row sits: a row added above moves its line, which is no change to it. */
const rowOf = (items: Item[], id: string) => {
  const it = items.find((i) => i.id === id);
  if (!it) return "null";
  const { line: _line, ...rest } = it;
  return JSON.stringify(rest);
};

/**
 * Writes the change under the lock, planning again if the register moved, and returns the plan actually written.
 * With no plan, it plans only under the lock (an --apply): planning reads the register more than once, and a writer
 * that commits between those reads would leave them disagreeing (the id from one read, the row inserted into another).
 */
export async function commitChange(root: string, config: HaystackConfig, change: Change, plan: ChangePlan | undefined, seen: Seen, run?: Runner): Promise<ChangePlan> {
  return withLock(root, "register", async () => {
    let use = plan;
    const moved = (await fingerprint(root, seen.paths)) !== seen.text;
    if (moved && change.op === "set") {
      const now = (await readRegister(root, config.register)).items;
      if (rowOf(now, change.id) !== rowOf(seen.items, change.id)) throw new Error(`${change.id} changed since it was read; nothing written. Look at it (hs register show ${change.id}) and run the set again`);
    }
    if (!use || moved) use = await planChange(root, config, change, run);
    for (const f of use!.files) await writeAtomic(join(root, f.path), f.next);
    return use!;
  });
}
