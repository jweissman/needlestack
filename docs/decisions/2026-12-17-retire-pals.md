# Retire pals from this repository

2026-12-17. Settles the open question in [haystack alone](2026-12-09-haystack-alone.md): "whether needle or pals
move to their own repositories, or are retired". Proposed by the owner on 2026-12-17, after hs's v0.3.8 had gone to an
outside repository (Kyrie, issue #11).

## Decision

1. **pals is retired.** The last commit that holds it is tagged `pals-final`. Its code, tests, experiments, atlas
   section and boundary module are then removed. Its open register items are closed with the reason "retired with
   pals (2026-12-17-retire-pals)". Items are never deleted, so the history stays readable.
2. **needle stays frozen, not retired.** It keeps what it imports from pals: `postbox.ts` and `cron.ts` move into
   `apps/needle`, and the wake-up's pals huddle is dropped. We decide needle's future separately, once its
   capabilities have been mapped against hs (NS-637).
3. **hs drops what served only pals.** Code in hs that only pals reached leaves with it, and the release gate's
   `source_lines` bound comes down to what the cut reaches (NS-635).

## Why

- pals has had no work since the freeze. Yet 35 open items, an atlas section of 72 items and a frozen test suite
  still sit in every view of the register and every `bun check`.
- hs now stands alone at an outside repository, which is the condition the freeze waited for.
- The headroom is real only where the line count measures it. pals itself was never counted. What hs carried for pals
  is counted, and that is where the room comes from.

## What it costs

Anyone who wants pals back checks out `pals-final`. The live and voice experiments under `experiments/local-model`
that drive pals go with it.
