// NS-520: a read of a provider's last result first checks that the provider's inputs have not changed since (see
// freshenProvided in providers.ts, which calls this once it is registered). Kept apart from facts.ts because it runs a
// provider through execute.ts's shell, and the layers beneath must not import that.

import { existsSync, readFileSync } from "node:fs";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { haystackDir } from "./ledger.ts";
import { headShaFromFiles } from "./gitmemo.ts";
import { loadAtlas } from "./atlas.ts";
import { atlasPins } from "./pins.ts";
import { headOf, revisionNow, shell } from "./execute.ts";
import { inputsKey } from "./measure.ts";
import { capabilitiesOf, itemsOf, judgeProviders, lastProvided, providerCommand, providerSavedPath, providersOf, runProviders, setFreshener, type ProviderResult } from "./providers.ts";
import { readRegister, type Provided } from "./register.ts";

/** What a read said about a provider it could not bring up to date (NS-520), for `--json` to carry. */
export interface StaleNote {
  provider: string;
  snapshot_revision: string;
  reason: string;
}
const staleNotes: StaleNote[] = [];
export const staleNote = (): StaleNote | undefined => staleNotes[0];
const freshened = new Map<string, Promise<void>>();

/**
 * NS-520: a read that uses a provider's last result first compares the digest of the provider's declared inputs (the cache
 * key's, by content) with the one the result was made from. Equal: the snapshot answers and nothing runs. Different: that
 * provider alone is re-run and its result kept, so the next read is quick; if it cannot be re-run the old snapshot answers
 * and stderr says so. Once per process per provider and inputs. A provider with no inputs, or a result kept before this
 * recorded its input, is trusted as it was.
 */
function freshenProviders(root: string, config?: HaystackConfig): Promise<void> {
  const once = async () => {
    if (!root || !haystackDir(root)) return;
    const cfg = config ?? (await readHaystackConfig(root).catch(() => undefined));
    if (!cfg) return;
    let revision: string | undefined;
    for (const [name, p] of providersOf(cfg)) {
      if (!p.inputs?.length) continue;
      const path = providerSavedPath(root, name);
      if (!existsSync(path)) continue;
      let saved: ProviderResult;
      try {
        saved = JSON.parse(readFileSync(path, "utf8")) as ProviderResult;
      } catch {
        continue;
      }
      if (!saved.input) continue;
      // The key needs HEAD only (providerCommand drops "+dirty"): `git status` over a large tree costs more than the
      // whole check (Kyrie: ~170 ms), so the full revision is asked only when a provider must re-run (NS-530).
      // HEAD from git's files when it is the snapshot's own revision (no process, NS-550); git's short form otherwise.
      const savedHead = saved.revision.replace(/\+dirty$/, "");
      const full = headShaFromFiles(root);
      const head = full && savedHead.length >= 7 && full.startsWith(savedHead) ? savedHead : (headOf(root) ?? "worktree");
      const key = `provider:${name}@${await inputsKey(root, providerCommand(p, head), p.inputs)}`;
      if (key === saved.input) continue;
      revision ??= revisionNow(root);
      const memo = `${root}\0${name}\0${key}`;
      let done = freshened.get(memo);
      if (!done) freshened.set(memo, (done = rerun(root, cfg, name, saved, revision)));
      await done;
    }
  };
  return once();
}

async function rerun(root: string, config: HaystackConfig, name: string, saved: ProviderResult, revision: string): Promise<void> {
  const started = performance.now();
  const fail = (why: string) => {
    const reason = `failed to re-run (${why})`;
    staleNotes.push({ provider: name, snapshot_revision: saved.revision, reason });
    console.error(`hs: provider ${name} ${reason}; this answer is from the snapshot at ${saved.revision}: hs verify for details`);
  };
  try {
    const only = { provider: { [name]: config.provider![name]! } };
    const outputs = await runProviders({ root, revision, fresh: true, run: (command, timeout) => shell(command, root, {}, undefined, undefined, timeout) }, only);
    if (outputs[0]!.failed) return fail(outputs[0]!.failed);
    // Judged as a command's snapshot is: against the atlas, with this provider's new items and the others' kept ones.
    const kept = lastProvided(root, config).filter((r) => r.provider !== name);
    const provided: Provided = { ...Object.fromEntries(kept.map((r) => [r.provider, r.items])), ...itemsOf(outputs, revision) };
    const caps = { ...Object.fromEntries(kept.map((r) => [r.provider, r.capabilities])), ...capabilitiesOf(outputs, revision) };
    const register = await readRegister(root, config.register, provided);
    const atlas = await loadAtlas(root, config.atlas, config.atlas?.source ? [] : register.items, caps);
    const [done] = judgeProviders(root, outputs, revision, atlas, new Set(atlasPins(atlas).map(({ pin }) => pin.id)), only, true);
    if (done!.faults.length) return fail(done!.faults[0]!);
    console.error(`hs: provider ${name}: its inputs changed since the last snapshot; re-ran it (${((performance.now() - started) / 1000).toFixed(1)}s)`);
  } catch (e) {
    fail((e as Error).message);
  }
}

setFreshener(freshenProviders);
