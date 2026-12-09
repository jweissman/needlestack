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
repository and walks the adoption.

**A proof language hs can't read.** Some claims are proved in `spec/*.mag`,
magpie's own spec language. `script/spec-pins.ts` runs them and prints a pin
manifest. Once `.haystack` declares it as a provider (`[provider.specs]`), hs
verifies those claims through magpie's own runner, and drops none of them.
Scenarios that name an item (`item: MG-20`) are also register items, kept where
they live. Add `"provider:specs"` to `[register] sources` and hs reads them:
met when the scenario holds, wanted while it only says `wanted:`.

**Numbers it holds.** `spec/limits.mag` keeps magpie's own limits (a ceiling on
the route's lines, a floor on scenarios). The provider lists them as `ratchets`,
so `hs verify` gates them (`specs/route_lines`) and `hs ratchets --update`
tightens them through `script/spec-tighten.ts`. Without a provider, hs reads no
number from that file and nothing gates it.

**Its own filing rules.** `script/register-adapter.ts` is magpie's register
adapter. A new item's ID comes from its area. Wanted behaviour belongs in
`spec/`, not the buglist. Closing an item moves its row to the record. See
[providers](../../docs/haystack/providers.md).
