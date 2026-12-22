// Compare provider inputs with the last accepted result without executing the provider.

import { existsSync, readFileSync } from "node:fs";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { haystackDir } from "./ledger.ts";
import { headShaFromFiles } from "./gitmemo.ts";
import { headOf } from "./execute.ts";
import { youngEnough } from "./measure.ts";
import { acceptedResults, readableResults, providerKey, providersOf, setFreshener } from "./providers.ts";

/** What a read said about a provider it could not bring up to date (NS-520), for `--json` to carry. */
export interface StaleNote {
  provider: string;
  snapshot_revision: string;
  reason: string;
}
const staleNotes: StaleNote[] = [];
export const staleNote = (): StaleNote | undefined => staleNotes[0];
function freshenProviders(root: string, config?: HaystackConfig): Promise<void> {
  const once = async () => {
    if (!root || !haystackDir(root)) return;
    const cfg = config ?? (await readHaystackConfig(root).catch(() => undefined));
    if (!cfg) return;
    const accepted = readableResults(root, providersOf(cfg).map(([name]) => name));
    const passed = acceptedResults(root);
    for (const [name, p] of providersOf(cfg)) {
      const unjudged = accepted.get(name);
      // NS-692: which of the two a read shows is always said.
      if (unjudged && !passed.has(name)) {
        if (staleNotes.some((note) => note.provider === name)) continue;
        const reason = "verify has not passed here yet, so nothing is accepted";
        staleNotes.push({ provider: name, snapshot_revision: unjudged.revision, reason });
        console.error(`hs: provider ${name}: ${reason}; showing its last run, at ${unjudged.revision}. hs verify runs it again.`);
        continue;
      }
      if (!p.inputs?.length && !p.cache_ttl) continue;
      const saved = accepted.get(name);
      if (!saved?.input) continue;
      // The key needs HEAD only (providerCommand drops "+dirty"): `git status` over a large tree costs more than the
      // whole check (Kyrie: ~170 ms), so the full revision is asked only when a provider must re-run (NS-530).
      // HEAD from git's files when it is the snapshot's own revision (no process, NS-550); git's short form otherwise.
      const savedHead = saved.revision.replace(/\+dirty$/, "");
      const full = headShaFromFiles(root);
      const head = full && savedHead.length >= 7 && full.startsWith(savedHead) ? savedHead : (headOf(root) ?? "worktree");
      const same = (await providerKey(root, name, p, head)) === saved.input;
      if (same && youngEnough(saved.at, p)) continue;
      if (staleNotes.some((note) => note.provider === name && note.snapshot_revision === saved.revision)) continue;
      const reason = same ? `it is older than its cache_ttl, ${p.cache_ttl}` : "inputs changed since verify accepted this snapshot";
      staleNotes.push({ provider: name, snapshot_revision: saved.revision, reason });
      console.error(`hs: provider ${name} is stale (${reason}); showing the accepted result at ${saved.revision}. Run hs verify to judge current inputs.`);
    }
  };
  return once();
}

setFreshener(freshenProviders);
