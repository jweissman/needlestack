# Kyrie adoption: make the next attempt a gate

_Status: implementation handoff after the second outside trial, 4 December 2026. Read with
[What Kyrie taught us](2026-12-04-kyrie-adoption.md) and
[providers](../haystack/providers.md). The first report chose the architecture; this page says what must be true for
the next Kyrie change to be adopted, rather than merely observed._

## BLUF

Needlestack's provider architecture now fits Kyrie. The second trial supplied 2,856 items and 1,078 executable claims
from Kyrie's own readers, represented 322 capabilities, agreed with Kyrie's native verifier, and made configured
`hs stats` take 0.289 seconds.

It was still not a safe gate. In a linked worktree, provider persistence failed; `hs verify` passed while the next
`hs stats` saw zero items. The fix is [PR #2](https://github.com/jweissman/needlestack/pull/2), but the episode exposes
the remaining rule:

> A gate is ready only when every consumer reads the same complete snapshot, and any missing part fails closed.

There are two evolutionary pathways, and they should share one facts model rather than compete:

1. **Adoption spine:** the shortest route to a trustworthy, read-only first CI gate. Hydrate one provider snapshot,
   fail closed on missing data, hold stable identity sets, compare with Kyrie's native oracle, and pin the reviewed
   Needlestack revision. This is prerequisite work.
2. **Kyrie value:** use that same snapshot to replace ceremony with executable documentation, targeted validation,
   ratchet and trend reports, cached MCP/server reads, and eventually repository-routed issue mutation. None of these
   should invent another parser or source of truth.

For the next attempt, implement the adoption spine first. Do not begin with automatic discovery, mutation, composite
health scoring or a generated register. Once the spine is required and boring, each value increment can land on the
same normalized facts without weakening the gate.

### Suggested evolutionary sequence

| Order | Path | Increment | Why it matters to Kyrie |
| --- | --- | --- | --- |
| A0 | adoption | merge linked-worktree persistence (PR #2) | Kyrie requires worktrees; a passing provider result must still exist for the next report |
| A1 | adoption | hydrate providers once; missing configured data is an error | prevents a green gate over an empty register or partial proof universe |
| A2 | adoption | stable item/capability/pin IDs plus set digests and count parity | makes silent disappearance impossible and gives cache/history durable identity |
| A3 | adoption | provider-supplied capability tree and one combined pin relation | removes the last generated atlas and makes atlas, verify, CI and MCP agree |
| A4 | adoption | native-oracle overlap, pinned release/revision, required first CI job | proves the generic gate is equivalent before retiring duplicate ceremony |
| B1 | value | targeted `validate <issue|capability|aspect>` and touched-pin CI | pays only for the semantics changed and turns the feature map into executable docs |
| B2 | value | one registry for numeric and set-valued ratchets | unifies feature census, layer crossings, quality, quantity and other held baselines without flattening them |
| B3 | value | medallion reports, trends and independent health dimensions | replaces hand-kept planning instruments while keeping planning, proofs, census and ratchets separately legible |
| B4 | value | warm local server and MCP over the accepted snapshot | makes agent and human questions instant without rerunning providers or tests |
| B5 | value | dry-run, read-back mutation adapter using Kyrie's routers | gives one issue-management door while preserving buglist, wanted-scenario and record rules |
| B6 | value | blocker/stream planning and highest-retirement recommendations | turns Kyrie's blocked-by graph and active queue into useful execution choices rather than another score |

The product opportunity is larger than “run Kyrie's existing gate through another CLI.” Needlestack can become the
query and execution plane over Kyrie's planning model: one accepted snapshot answers what is open, what is proved,
what regressed, what a change touches, which blocker retires the most work, and which exact checks should run. The
adoption spine makes those answers trustworthy; the value path makes them worth adopting.

## Needlestack-side close-loop plan

This is the upstream work required before asking Kyrie to try implementation again. It is deliberately smaller than
the full value path. Items N0–N4 are the adoption release; N5 is its packaging and handoff. Each item should land as a
small independently tested change, but the outside retrial happens only after all six.

### N0. Land and generalize worktree persistence

**Change.** Merge this PR's provider-store fix. Audit every local Haystack path which still joins `root/.git`
directly (`evolve`, `warden`, `work`, `steward` and any new store), and route per-clone state through one `git rev-parse
--git-dir` helper. Provider state, receipts, measurements and future snapshots must agree about the store.

**Code seams.** `ledger.ts` should own the resolved Haystack data directory, not merely the receipt filename.
`providers.ts` and other local stores consume that function.

**Proof.** A tier-0 test creates a real linked worktree, writes each relevant kind of local state, reads it back from
that worktree, and proves nothing tried to create a directory beneath the `.git` pointer file.

### N1. Hydrate one facts snapshot before evaluating a command

**Change.** Introduce one internal `Facts`/snapshot boundary. For a configured command it:

1. resolves revision and configuration;
2. loads the authored register and atlas inputs;
3. runs each required provider at most once (or accepts a valid cache hit);
4. validates provider revision and manifest;
5. merges provider items, intrinsic pins, provided pins, atlas nodes and ratchets;
6. returns an immutable snapshot plus faults and provenance.

`verify`, gates, lint, atlas, pins, health, publish, MCP and pointers receive or load this same normalized snapshot.
They do not independently call `readRegister`, `loadAtlas`, `checkPins` or `lastProvided` in different orders.

**Code seams.** Add a small `facts.ts` (or make the existing register facts type the waist). Refactor `execute.ts`,
`gate.ts`, `lint.ts`, `health.ts`, `publish.ts`, `mcp.ts` and the atlas CLI to consume it. Keep provider execution in
`providers.ts`; the waist coordinates it but does not learn repository-specific grammar.

**Proofs.** Tier-0 integration tests establish:

- a cold `verify` with `sources = ["provider:specs"]` succeeds without a magic `pins`-before-`lint` requirement;
- the provider command runs once although the gate asks for lint, pins and atlas facts;
- running the requirements in another order gives the same verdict and counts;
- every receipt records the same snapshot revision and provider input digest.

### N2. Make configured provider data fail closed

**Change.** A provider named by `[register]`, `[atlas]` or a gate is required. Failure to execute, validate, persist or
read its current snapshot is an error. A previously accepted snapshot may be displayed explicitly as stale, but it
must never satisfy the current gate.

Replace the current `provider:NAME` missing-source warning with an error when that source is configured as authority.
Do not rely on successful provider execution alone: an empty or truncated but syntactically valid manifest needs a
completeness contract.

Add an optional provider census baseline containing sorted item, capability and pin IDs (or their deterministic
digests). Its semantics match Kyrie's feature census:

- new IDs are allowed and reported as baseline drift until adopted deliberately;
- a missing prior ID fails and names it;
- updating adds discovered IDs but refuses to erase a missing prior ID without an explicit retirement/tombstone;
- counts are reported for orientation, but identity sets decide parity.

**Code seams.** `providers.ts` validates schema and summary; `lint.ts` treats missing authoritative sources as errors;
the set-ratchet machinery can share the existing boundary-ratchet model rather than invent a provider-only compare.

**Proofs.** Mutation tests remove one item, one capability and one pin from a valid manifest. Each makes `verify` fail
with the missing stable ID. Further cases cover nonzero exit, timeout, malformed JSON, stale revision, corrupt cache
and a provider result which verifies but cannot be persisted.

### N3. Put provider capabilities and pins in the common atlas

**Change.** Extend the provider manifest with an optional ordered capability tree (or an atlas verb). Normalize it to
the same `Atlas` type as Markdown. Merge provided and intrinsic pins exactly once, rejecting duplicate ownership.

The common atlas/pin relation must drive:

- `hs atlas` counts and capability detail;
- `hs pins` and `hs verify`;
- targeted validation;
- health and publish;
- touched-pin CI;
- MCP/pointers and receipts.

This closes two concrete gaps from the retrial: Kyrie no longer needs a generated atlas cache, and an atlas can no
longer say zero pins while verification has just accepted 1,078.

**Code seams.** Provider schema/types live in `providers.ts` and protocol types; `atlas.ts` accepts the normalized
provider tree; the snapshot from N1 owns the merged pin relation. Avoid adding provider lookups independently to each
consumer.

**Proof.** Extend Magpie so its provider owns part or all of the capability tree. One journey asserts that verify,
atlas, health, publish and MCP name the same capability/pin sets and revision without rerunning the provider for each
read.

### N4. Publish the stable identity and compatibility contract

**Change.** Document provider identity as authored semantic identity:

- IDs do not derive from line numbers, claim prose, file paths or test names;
- item, capability and pin IDs remain stable while their descriptions/proofs move;
- duplicate ownership fails;
- schema additions are optional and backwards compatible within a major version;
- an unsupported schema fails clearly.

Add optional historical item fields (`said`, `date`, `section`, `owner`, `needs`, `source`) now if cheap, or reserve
them in the next schema. Missing history must render as unknown, never `0d` or zero flow.

**Proof.** A provider fixture moves and rewrites a proof without changing its ID; cached history follows the ID. A
fixture without dates produces “age unknown,” not a fabricated age.

### N5. Cut an adoption candidate and hand Kyrie one contract

**Change.** Tag a reviewed Needlestack revision, or publish an immutable source SHA with documented installation and
upgrade instructions. `hs --version`, receipts and CI output name it. Provide one minimal example configuration for
an authoritative provider-backed register/atlas and one command for the gate.

The handoff to Kyrie should contain only:

- provider schema/version and example manifest;
- census-baseline format and adopt/update command;
- `.haystack` example without requirement-order workarounds;
- supported installation pin;
- the cold/warm/worktree acceptance command;
- the expected way to report an upstream fault.

**Proof.** In a fresh clone of Magpie, install the candidate exactly as Kyrie would, remove all local Haystack state,
run the one documented command, then run all read-only views. No step refers to a Needlestack source checkout.

### Upstream definition of done: Kyrie may start adoption

_Met on 2026-12-07 (NS-315 to NS-319) at revision `cad522e`, tagged `v0.1.0` by the owner the same day (NS-276). The contract to hand Kyrie is [provider-gate.md](../haystack/provider-gate.md)._

Needlestack should invite a third Kyrie attempt when all of these are true on the candidate revision:

- [x] linked-worktree provider and cache persistence is green;
- [x] a cold configured `hs verify` hydrates providers before every requirement;
- [x] missing, stale, truncated, unpersisted or corrupt authoritative provider data fails the gate;
- [x] item, capability and pin set disappearance is ratcheted by stable ID;
- [x] atlas, pins, health, publish and MCP consume the same accepted snapshot;
- [x] provider capabilities eliminate Kyrie's generated atlas cache;
- [x] provider identity and optional-history semantics are documented;
- [x] Magpie proves cold, warm, invalidated, corrupt and worktree cases;
- [x] an immutable install target and one-command example exist.

At that point Kyrie can implement its provider, stable scenario IDs, family conformance map, parity spec and
informational CI job. Kyrie does **not** need to wait for automatic discovery, mutation, perfect flow history, the
long-running server or richer planning reports before beginning adoption.

### What is explicitly not on Needlestack's adoption critical path

- making unconfigured `hs init` understand Kyrie's entire historical corpus;
- implementing Kyrie's bug/wanted/record mutation adapter;
- tuning the composite health score;
- importing every quality and quantity ratchet natively;
- the resident server, MCP latency work or agent orchestration;
- reproducing every existing Kyrie planning instrument.

Those belong to the Kyrie-value path after the common snapshot is trustworthy. Keeping them out of N0–N5 makes the
upstream closure plan finite and gives Kyrie an unambiguous signal to start.

## The retrial's points, answered (2026-12-07)

The retrial comment on PR #2 named eight gaps and a primetime bar. Each one, where it stands:

| # | Gap | Answer |
| --- | --- | --- |
| 1 | Linked worktrees lost provider items; a missing provider source was only a warning | Fixed (N0). The source is an error inside any command, and in a read-only lint once an accepted snapshot held items from it (`facts.test.ts`) |
| 2 | Automatic adoption read the wrong files on Kyrie | Narrowed: a file that says it no longer holds live rows is history; a file named like a register with no stated rows never fills a place; a design document is not an atlas without pins (`init.test.ts`). Kyrie should still configure explicitly. The 41.5 s unconfigured `hs stats` is not reproduced at Kyrie's scale without Kyrie (1.6 s on 2,700 items over 200 commits); it is filed to measure on Kyrie |
| 3 | Provider pins missing from `hs atlas` | Fixed (N3): one pin relation in the atlas, MCP, health and the CI comment |
| 4 | Provider items too lossy for flow | Fixed (N4): optional `said`, `date`, `section`, `owner`, `needs`, `source`; unknown age is said, never zero |
| 5 | Stable identity policy | Written (N4): IDs from an authored scenario ID or semantic key, never a line ([providers.md](../haystack/providers.md)) |
| 6 | Taxonomy parity | Kyrie's: one reviewed broad-family mapping, using `[atlas] aliases` |
| 7 | No tag or release | Tagged `v0.1.0` on `cad522e` by the owner. A GitHub release page is the owner's to publish |
| 8 | Mutation unproven on Kyrie | Kyrie's, last, behind round-trip specs; the pilot stays read, report and verify |

Primetime bar: install a pinned release (yes); one command (yes); fail when items or pins disappear (the census);
show every provided pin in the atlas (yes); ages and provenance (yes, when the provider gives dates); match Kyrie's
native counts and verdict (Kyrie's shadow job); the configured gate in seconds (0.289 s for stats in the retrial);
authored planning forms untouched (hs reads only). Every verdict now also says holds, fails or unknown, and what it
read (NS-296).

## Progress, and what an outside review sharpened (2026-12-07)

- **N0 is done** with PR #2: `ledger.ts` owns `haystackDir`, and every per-clone store goes through it.
- **N1 is done** (NS-315): `facts.ts` hydrates once per command. verify, lint, pins and every gate requirement read
  that one snapshot, in any order.
- **N2 is done** (NS-316): the pieces are
  - required provider sources;
  - a manifest `summary` with counts and set digests;
  - a census of IDs that only an explicit edit may shrink;
  - provider faults named in verify's failures;
  - **attempted and accepted results kept apart**: a failed attempt never replaces the accepted one.

An outside review (2026-12-07) agreed with the snapshot and sharpened its lifecycle, which the rest of the plan
follows:

- **Three snapshots, never conflated.**
  - *Attempted:* what providers returned in this command.
  - *Validated:* it passed schema, identity, census, revision and completeness.
  - *Accepted:* the last validated snapshot whose governing gate passed.

  N2 now separates attempted from accepted per provider (no fault). **Acceptance by the gate, and accepting the
  whole snapshot atomically rather than per provider, is N5's bar** (NS-319).
- **Snapshot identity is content, not process.** The in-process memo in `facts.ts` only shares one command's
  snapshot. The accepted snapshot needs its own identity, persisted with it:
  - the repository revision, hs's version and the configuration digest;
  - provider schema versions, input digests and identity-set digests;
  - creation and acceptance times, and faults.

  That record is NS-296's envelope; it belongs in NS-319's acceptance, not a new item.
- **A long-running server binds its tool revision, configuration and accepted snapshot,** and restarts or refuses
  when they disagree, never assembling a hybrid runtime (the stale `needle serve` of 2026-12-04; NS-312).
- **Read-only views say "stale" plainly**: they show the accepted snapshot's revision beside HEAD, and the last
  attempt's faults when it failed. This is part of N3, where the atlas starts reading provided pins.

## What Kyrie's own Haystack gets right

Kyrie's `scripts/haystack.ts` is smaller and less generic, but several of its choices are useful design constraints
for Needlestack.

### One snapshot moves from bronze to silver to gold

Kyrie names the layers explicitly:

- **bronze:** authored rows, feature files, capability tree and ratchet baselines;
- **silver:** normalized rows, coverage, duplicate IDs and planning faults;
- **gold:** a consumer verdict and statistics.

`gold(silver(bronze()))` means the verdict and its counts are made from one snapshot. A report cannot see zero rows
while the verifier has just seen 2,856. Needlestack should give a command one hydrated `Facts` snapshot—register,
atlas, intrinsic pins, provided pins and ratchets—and pass it to every gate requirement and report in that command.
Providers should be refreshed before evaluation, not as a side effect of whichever requirement happens to run first.

### The gate reports independent failure dimensions

Kyrie's verdict names four dimensions: planning, proofs, representative census and ratchet validity. A composite
health score is useful after this, but cannot substitute for it. Missing planning data must not be offset by good
proof coverage; a pin provider cannot compensate for an empty register.

Needlestack gates should therefore retain explicit completeness requirements alongside policy requirements. “Provider
ran” is not enough; “provider supplied the declared universe, with no fault” is.

### The census is a ratchet over membership, not merely a count

Kyrie's representative census stores which capabilities currently lack a representative. Verification fails both
when a new capability loses representation and when a stale census entry remains after it is repaired. This catches
identity changes that a total count can hide.

Needlestack already has set-valued architectural boundaries. The same pattern should be available to providers:
expected item IDs, capability IDs and pin IDs can be compared as sets, with additions governed separately from
disappearances. A total such as “1,078 pins” is a useful alarm but not sufficient identity evidence.

### Targeted validation uses the same authored proof relation

Kyrie's `validate <issue|capability|aspect|all>` selects proofs through the same feature files used by the full gate.
It does not maintain another list for local execution. Needlestack's provider proofs should likewise feed `pins`,
`validate`, touched-pin CI, MCP pointers and atlas reporting from one normalized relation.

### Issue routing belongs to the repository

Kyrie routes a defect to the buglist and a requirement or direction to a wanted scenario in the owning feature file.
Closure and record migration are separate rules. Needlestack's adapter protocol is the right abstraction, but the
Kyrie adapter should wrap these existing functions rather than reimplement their Markdown grammar.

### Dry run and read-back are non-negotiable

Kyrie's native mutations default to a dry run. Needlestack improves on this by reading adapter output back before it
writes. Keep both. A Kyrie adapter is ready only when round-trip tests cover defect creation, wanted-scenario
creation, closure/migration and refusal of ambiguous removal.

### Cheap quasi-static truth comes first

Kyrie's gate deliberately checks planning structure, proof declarations, census membership and baseline validity
before expensive suites. This is the proper place for Needlestack in CI. It should orchestrate or consume those
readings, not replace them with a broad test run.

## Concerns to settle before the next Kyrie implementation

### 1. Hydrate providers once, before the gate

The second prototype used `requires = ["pins", "lint", "repo:kyrie"]` because `pins` had to run the provider before
`lint` could read `provider:kyrie`. That is an ordering workaround, not a safe contract. `lint` run alone still sees
no items on a cold clone, and a failed provider store can leave verification green.

Suggested design:

1. resolve configuration and revision;
2. run each declared provider once, using its cache where valid;
3. validate the complete manifests;
4. build one immutable facts snapshot;
5. evaluate gate requirements against that snapshot;
6. persist the accepted snapshot for read-only commands.

If a configured provider source is absent, unreadable, stale or fails to persist, verification must fail. A warning is
appropriate only for an optional provider which is not named by the register, atlas or gate.

### 2. A manifest needs a completeness contract

Failing on malformed rows does not catch a provider which accidentally returns 2,855 of 2,856 valid items. Add an
optional summary whose claims are checked against the arrays:

```json
{
  "schema": 2,
  "revision": "<sha>",
  "summary": {
    "items": 2856,
    "capabilities": 322,
    "pins": 1078,
    "item_set": "sha256:…",
    "capability_set": "sha256:…",
    "pin_set": "sha256:…"
  },
  "items": [],
  "pins": []
}
```

Counts catch truncation; sorted-ID digests catch compensating disappearance/addition. The repository may keep an
explicit membership baseline where disappearance must be reviewed. A manifest summary mismatch is a provider fault,
never a warning.

### 3. Provided pins must appear everywhere pins appear

The second trial verified 1,078 provider pins, while `hs atlas` reported `0/322 pinned (0 pins)` and “no pins” for
every capability. Health used the saved provider result; atlas did not. This is two gold views over different silver.

Merge intrinsic and provided pins once. The combined relation must drive:

- `hs pins` and `hs verify`;
- atlas coverage and capability detail;
- `validate` and targeted runs;
- CI touched-pin reports;
- health and published reports;
- MCP pointers and receipts.

Read-only views consume the last accepted provider snapshot and state its revision. They must not execute a provider.

### 4. Provider items need enough history to answer flow questions

Schema 1 omits dates, sections, owners, dependencies, sources and the original status words. Kyrie's second report
therefore said every oldest item was `0d` old and no work opened or closed in seven days.

Add optional fields rather than forcing every repository into one table:

```json
{
  "id": "OR-162",
  "what": "…",
  "state": "open",
  "said": "open (20 Nov): the cause found …",
  "date": "2026-11-20",
  "kind": "defect",
  "priority": "P1",
  "capability": "wayfinding",
  "section": "I. Play",
  "owner": null,
  "needs": [],
  "source": "doc/architecture/bugs.md",
  "line": 17
}
```

`state` is normalized silver; `said` preserves the bronze words. Unknown optional fields do not invalidate older
providers. Reports state when a dimension is unavailable instead of inventing zero-day history.

### 5. Let a provider supply the atlas, not only its leaves

The provider removed the projected register, but Kyrie still needed a generated atlas cache because manifests can
supply pins and items, not the capability tree. A durable integration should have no second planning document on
disk.

Add an optional `atlas` verb or `capabilities` section containing stable capability IDs and ordered node paths. It
should normalize into the same `Atlas` type as Markdown. Markdown remains the simple default; providers are for
repositories whose executable map already has another authority.

This also gives completeness checks one place to compare the provider's 322 capabilities against the 1,078 pins and
2,856 items.

### 6. Stable IDs must precede caching and history

Kyrie repeats thirteen proof contracts within the same capability. Hashing capability plus proof collided; adding a
source line made the trial unique but unstable. A line number must never be a production identity.

For Kyrie, add stable IDs to met scenarios, using the same tag/ID convention wanted scenarios already use, or add a
dedicated `Pin:` field. The provider emits `capability/id`. Needlestack should document that provider IDs are authored
semantic identity: claim words, file paths, test names and line numbers may change without changing the ID.

Before adoption, generate a proposed ID patch and review collisions once. Do not synthesize a different ID on every
provider run.

### 7. Broad families need one explicit conformance map

Kyrie's historical rows often name families such as `travel`, `page-ui` or `architecture`; the feature map names leaf
capabilities. Needlestack now supports keyed nodes and aliases. Use them deliberately:

- attach a family to a keyed section where the row truly concerns the family;
- alias an old name to one node only where the meanings are equivalent;
- leave genuinely unplaced history visible as unmapped;
- never duplicate one item across guessed leaves.

Keep this mapping in one reviewed Kyrie file or provider response, with a spec that every mapping target exists.

### 8. Cache is an acceleration, never authority

The next acceptance must exercise both states:

- cold: no `.git/haystack`, provider must run and the gate must build a complete snapshot;
- warm: unchanged inputs reuse the same result and every report agrees;
- invalidated: changing any declared input reruns the provider;
- corrupt: malformed cache is ignored or fails explicitly, never interpreted as an empty source;
- worktree: storage resolves through the real Git dir, not `root/.git`.

Receipts should record provider name, command/version, input digest, revision, cache status and summary counts.

### 9. Automatic discovery is not on the critical path

On the second trial, unconfigured `hs stats` still took 41.5 seconds and selected the wrong sources and atlas. `hs
init` improved from about 109 KB to 14 KB, but remained unsafe to apply. This matters to Needlestack's general pull
factor, not to a deliberately configured Kyrie gate.

Do not block the next configured implementation on perfect inference. Do not run `hs init --apply` in Kyrie. Later,
teach discovery that declarations such as “this file no longer holds live rows” outweigh filename similarity, and
that a generated feature map may point to a native authority/provider.

### 10. Release and installation must be explicit

Needlestack now has a license, version-bearing receipts and CI, but the second trial found no tag or GitHub release.
For a shadow job, pin the exact Git revision. Before making the gate required, publish a reviewed tag or document the
source-revision installation and upgrade policy. `hs --version` and every receipt must make the running revision
obvious.

## The smallest useful Kyrie integration

Keep the repository change to a few files and reuse Kyrie's existing readers:

1. Extend `scripts/haystack.ts` with a machine-readable provider command. Do not introduce a parallel parser.
2. Add stable IDs to met scenarios, or one reviewed identity manifest.
3. Add one explicit family-to-node conformance map.
4. Add `.haystack` with one provider, Kyrie's existing native verifier as the transitional parity oracle, and no
   mutation adapter.
5. Add one small parity spec and one CI job pinned to a reviewed Needlestack revision.

The provider should call the same functions as native Haystack:

- `RegisterTickets.every()` for items;
- `FeatureCoverage.map()` for capabilities;
- `FeatureFiles.all()` and `FeatureCoverage.broken()` for pins;
- `Haystack.gold()` for the transitional oracle and summary.

Do not generate a register. If atlas providers are not available yet, a generated ignored atlas is an acceptable
temporary cache, clearly marked as non-authoritative and rebuilt before every `hs` command.

## Acceptance matrix for the next attempt

Run these in a fresh Kyrie worktree. A failure in the first seven is a stop, not a warning.

| Case | Operation | Required result |
| --- | --- | --- |
| Cold gate | remove local Haystack state; run `hs verify` | provider runs; gate passes; 2,856 items, 322 capabilities and 1,078 pins (or reviewed new counts) |
| Warm gate | run `hs verify` again | cache hit; identical ID sets and verdict |
| Reports | run stats, atlas, pins and MCP reads | all name the same revision and counts; atlas shows provided pins |
| Missing items | make provider omit one known item | gate fails and names the missing ID/set change |
| Missing pins | omit one known pin | gate fails and names the missing ID/set change |
| Provider failure | exit nonzero, timeout, print malformed JSON | gate fails closed; prior snapshot is not presented as current |
| Worktree | repeat through `scripts/machine/worktree.sh` | provider state persists in the worktree's Git dir; stats still sees every item |
| Invalidation | change a feature file | provider reruns; receipt records a new input digest |
| Native parity | compare `hs verify` with `bun scripts/haystack.ts verify` | both verdicts agree; summary counts agree |
| Performance | measure configured cold and warm gate | seconds, not tens of seconds; no history scan needed for the verdict |

After several main revisions hold this matrix, put the Needlestack job first and make it required. Keep the native
oracle for a short overlap, then remove it only after it has become redundant rather than merely inconvenient.

## What can wait

These are valuable but should not obscure the gating bar:

- perfect automatic discovery of Kyrie's historical corpus;
- complete flow history before the provider item schema grows;
- health-score tuning;
- MCP server or long-running daemon performance;
- issue mutation and record migration;
- automatic ratchet import beyond the native verifier;
- replacing every existing planning report.

The first adopted increment is a trustworthy gate over existing truth. Reports and mutation grow from that same
snapshot afterward.

## Decision for the next builder

The next builder should not ask “can Needlestack read a lot of Kyrie?” It already can. Ask:

> Can one cold, configured command prove that none of Kyrie's planning items, capabilities or executable claims
> disappeared, and can every subsequent view show that exact proof snapshot?

When the answer is yes, Needlestack is ready for Kyrie's CI. Until then, it is an effective integration prototype,
not a gate.
