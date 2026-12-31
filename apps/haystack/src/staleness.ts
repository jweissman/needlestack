// Compare provider inputs with the last accepted result without executing the provider.

import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { haystackDir } from "./ledger.ts";
import { headShaFromFiles } from "./gitmemo.ts";
import { headOf } from "./head.ts";
import { youngEnough } from "./measure.ts";
import { providerKey, providersOf, selectProviders, setFreshener, type ProviderConfig, type ProviderResult } from "./providers.ts";
import { forgetBetween } from "./stays.ts";

/** What a read says of a provider whose result is not an accepted one of the current inputs (NS-520, NS-697), for `--json` to carry. */
export interface StaleNote {
  provider: string;
  snapshot_revision: string;
  reason: string;
  /** Whether verify accepted what is shown, or it is only the last run's. */
  basis: "accepted" | "provisional";
  /** Its declared inputs against the ones it was made from; unknown when it declares none to compare. */
  inputs: "match" | "changed" | "unknown";
  /** The working tree that read it, when this one has read nothing itself (NS-1082). */
  from?: string;
}
/** By provider, as the last read found each: a later read in the same process replaces it, so a server never repeats an old one. */
const notes = new Map<string, StaleNote>();
forgetBetween(() => notes.clear());
export const staleNotes = (): StaleNote[] => [...notes.values()];
/** What was said of the providers when a page was made is said again where the page is shown as it was kept: reading it back reads no provider (NS-1093). */
export const sayAgain = (kept: StaleNote[]): void => kept.forEach((n) => void notes.set(n.provider, n));
/** One line for each, to stand under an answer and not above it (NS-997): what the answer is as of, and what to run. */
export const staleLines = (): string[] =>
  staleNotes().map(({ provider, snapshot_revision: at, basis, inputs, from }) =>
    from
      ? `  (${provider}: as ${from} read it, at ${at}${inputs === "changed" ? "; its files are not the same here" : ""}; hs verify reads it here)`
      : basis === "accepted"
      ? `  (${provider}: as of ${at}, when hs verify last passed; ${inputs === "changed" ? "its files have changed since" : "that is older than it may be"})`
      : `  (${provider}: as of its last run, at ${at}; hs verify has not passed on it${inputs === "changed" ? ", and its files have changed since" : ""})`);

const NOT_PASSED = "verify has not passed here yet, so nothing is accepted";

async function freshenProviders(root: string, config?: HaystackConfig): Promise<void> {
  if (!root || !haystackDir(root)) return;
  const cfg = config ?? (await readHaystackConfig(root).catch(() => undefined));
  if (!cfg) return;
  const declared = new Map(providersOf(cfg));
  for (const { provider: name, basis, result, accepted, from } of selectProviders(root, [...declared.keys()])) {
    notes.delete(name);
    if (!result || basis === "unavailable") continue;
    const p = declared.get(name)!;
    const same = await sameInputs(root, name, p, result);
    const old = same === true && !youngEnough(result.at, p);
    // Another working tree's, made from the very files that are here: there is nothing to say (NS-1082).
    if ((basis === "accepted" || from) && !old && same !== false) continue;
    const why = old ? `it is older than its cache_ttl, ${p.cache_ttl}` : same === false ? "inputs changed since " : "";
    const reason = from ? `read by another working tree of this clone, ${from}` : basis === "accepted" ? (old ? why : `${why}verify accepted this snapshot`) : `${accepted ? `verify last passed at ${accepted.revision}, and has not on this run` : NOT_PASSED}${why ? `; ${old ? why : `${why}that run`}` : ""}`;
    notes.set(name, { provider: name, snapshot_revision: result.revision, reason, basis, inputs: same === undefined ? "unknown" : same ? "match" : "changed", ...(from ? { from } : {}) });
  }
}

/** Whether a result was made from the inputs as they are now; undefined when there is nothing to compare. */
export async function sameInputs(root: string, name: string, p: ProviderConfig, saved: ProviderResult): Promise<boolean | undefined> {
  if ((!p.inputs?.length && !p.cache_ttl) || !saved.input) return undefined;
  // The key needs HEAD only (providerCommand drops "+dirty"): `git status` over a large tree costs more than the
  // whole check (Kyrie: ~170 ms), so the full revision is asked only when a provider must re-run (NS-530).
  // HEAD from git's files when it is the snapshot's own revision (no process, NS-550); git's short form otherwise.
  const savedHead = saved.revision.replace(/\+dirty$/, "");
  const full = headShaFromFiles(root);
  const head = full && savedHead.length >= 7 && full.startsWith(savedHead) ? savedHead : (headOf(root) ?? "worktree");
  return (await providerKey(root, name, p, head)) === saved.input;
}

setFreshener(freshenProviders);
