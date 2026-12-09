# Architecture review, 2026-12-07

> Historical snapshot of 2026-12-07. Its needle and local-model findings are frozen (docs/decisions/2026-12-09-haystack-alone.md); the debt table has moved on with the register.

After N0–N5 (the Kyrie adoption spine), NS-307, NS-308 and NS-296. This review covers what is now sound, what
the work broke or hid, the debt that remains in priority order, and what the owner has to decide.

## What is sound

- **One snapshot per command** (`facts.ts`). Providers run once; lint, pins, the atlas and every gate read the same
  facts. Accepted snapshots are atomic, keep a content identity, and fail closed.
- **One evidence envelope** (`evidence.ts`). Every verdict is holds, fails or unknown, and every observation says
  whether it ran, was reused (and why), or could not run. Receipts, stats, the CI comment, health and the published
  verify report read it.
- **Layers.** Core, workflow and experience have zero crossings, and handlers register upward (NS-308).
- **Kyrie.** Each point in the retrial is answered or belongs to Kyrie
  ([kyrie-next-attempt.md](2026-12-04-kyrie-next-attempt.md#the-retrials-points-answered-2026-12-07)), and `v0.1.0`
  is tagged.

## What this review found and fixed

1. **"verify" meant two things.** `verify()` checked lint, pins, ratchets and boundaries. A `[gate.verify]`
   replaced it with a gate that had no `boundaries` requirement, and its receipt dropped the `attention` list that
   needle's orient reads. Gates now understand `boundaries` and `boundary:NAME`. The default verify gate lists them,
   and lint warns when a configured verify drops declared boundaries.
2. **Landing never checked boundaries.** The landing gate is built from `DEFAULT_VERIFY`, so an agent's lane could
   land an import that crossed a layer, and only the next verify would catch it. Fixed by (1).
3. **atlas.ts and pins.ts imported each other.** Pin syntax now lives in `pin-syntax.ts`.
4. **Patch 321 (NS-253) would have broken the local agent.** Its new model name, `gpt-oss:20b`, makes codex try to
   download a model, and it fails in one second. Rejected with the evidence (see "The local model" below).
5. **Duplication introduced by NS-296.** The lint observation and the boundaries verdict were each built twice.
   Each is built once now.

## Debt, in the order it should be paid

| # | Debt | Why it matters | Where |
| --- | --- | --- | --- |
| 1 | **The backlog grows twice as fast as it closes.** 235 filed against 115 closed in 7 days; 163 open against a budget of 120; 23 lanes waiting more than 2 days | The largest debt is not in the code. Every agent and every plan reads this register, and it grows faster than it is groomed | The owner's: a retirement pass with `hs tidy`, and a decision on the 23 lanes (NS-307's doctor names them) |
| 2 | **execute ↔ gate is the last knot in core.** Execute sends `verify` to the gate, and the gate calls execute's checks | Until one place decides who answers a name, the CLI, MCP and workers can disagree | NS-295: the registry decides who answers "verify", and checks (pins, ratchets, measures, boundaries) move out of `execute.ts` |
| 3 | **`cli.ts` is 1,277 lines with 87 lazy imports.** It routes, parses, renders and holds per-command help | Every new command adds to one file; help drifts (NS-216) | NS-295 |
| 4 | **About ten local stores, each with its own schema**: cache, checks, readings, receipts, providers, snapshot, evidence, trials, steward, evolution, judges | No one module owned versions, migration or `--pure` | Done by NS-297: `state.ts` declares every store's class and schema, `hs state` lists them, `hs verify --pure` reads and writes none, and CI runs it. Migration code waits for the first schema 2 |
| 5 | **needle reaches into haystack (15 imports) and pals (8)**; four pals files form a knot | Haystack cannot become a package that needle imports; pals cannot stand alone | NS-235, NS-236, NS-234 |
| 6 | **Receipts are larger.** A verify receipt is about 73 KB (it was about 28 KB), mostly one observation per pin | The spool and needle's store grow faster | Watch it; if needed, keep observations only in `evidence/verify.json` and put the tally in the receipt |
| 7 | **Health has two paths.** It uses verify's evidence at a clean HEAD and reads the sources otherwise | During development the worktree is usually dirty, so the source path is the common one; the two must agree | Keep both covered (`evidence.test.ts`); retire the source path when verify runs on every commit |

## The local model

The question was whether the local model (gpt-oss-20b through LM Studio, driven by codex) can now create on its own.

- **The edit path works again.** codex 0.164 with LM Studio's own id edited a 305-line file correctly in 40 seconds.
  NS-253's "edits fail on real files" may be stale; the item should be re-tested on a real lane, not patched.
- **The ladder's record before today.** On NS-253 and NS-199, local said "NO CHANGE NEEDED" twice each, and Claude
  did the work. That is NS-105: an agent that ends with no changes is giving up, not done.
- **Today's trial** (NS-259, a one-function defect in `lanes.ts`, local only) **failed, and the gates caught it.**
  The first attempt fixed `listLanes` sensibly but claimed a test it had not written; the harness sent it back twice.
  The second attempt wrote one by rewriting `lanes.test.ts`, deleting 127 of its 150 lines, with six type errors.
  `repo:check` stopped it, nothing landed, and the ladder escalated with the right words. In one run its
  `apply_patch` came as a bare shell command, which is NS-253's failure. So NS-253 still holds for new code.
- **Where that leaves it:** the local rung can make a small edit to an existing file, but it cannot yet add a test
  without damaging what is around it. Until a trial lands, the ladder's first rung costs time, not money; NS-105
  (claiming work it did not do) is the defect to fix first.

## Decisions for the owner

- **Grooming.** Run a retirement pass toward the intake budget, and decide what happens to the 23 waiting lanes:
  land, review or remove them.
- **A GitHub release for `v0.1.0`.** Kyrie's retrial asked for a reviewed release artifact; the tag exists.
- **The local rung.** Decide whether it stays first on the ladder; its trials so far have all escalated.
