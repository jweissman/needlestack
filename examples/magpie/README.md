# magpie

A repository with years of history, shaped like the first outside adoption of
hs (see [What Kyrie taught us](../../docs/design/2026-12-04-kyrie-adoption.md)).
It has never heard of needlestack, and `hs` must read it as it is, without
rewriting it:

- **`doc/buglist.md`, the live register.** Each status cell carries its evidence:
  `open (2026-11-20): acceptance: …`, `**fixed**: proved by …`. Old rows keep the
  priorities of their day (`high`). The table also holds `PG-` and `SS-` rows,
  kept there since an old merge.
- **Broad families.** Rows are filed under `travel` and `page-ui`, while the
  feature map's leaves are narrower (`travel.road`).
- **`doc/features.md`, the feature map.** Two census shards share one claim.
- **`doc/record/2024.md`, history.** Closed and migrated rows, not a live
  register.
- **`doc/generated/projection.md`.** Generated, and marked "do not edit".

The end-to-end test `e2e/magpie.e2e.test.ts` copies it into a fresh git
repository and walks the adoption. Owed: a proof grammar hs can't read, behind
a provider (NS-270).
