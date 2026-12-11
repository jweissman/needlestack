# Rehearsal 2: Kyrie adoption from a release candidate (NS-471)

2026-12-11. A fresh shallow clone of github.com/jweissman/kyrie at f5cf73ad, with `bun install` run (its postinstall
bootstraps artifacts). hs is the compiled binary from `scripts/build-hs.ts` at needlestack b7f9f61
(`hs 0.3.0 (b7f9f61)`), run from inside the clone. The integrator was an agent with only hs's output and the docs
(docs/haystack/, docs/adopt.md). It did not read needlestack's source, register or tests. Nothing was pushed to Kyrie.

## What happened

| Step | Result | Time |
| --- | --- | --- |
| `hs` (unconfigured) | runs; points at `hs init` | 1.9 s first, 0.5 s after |
| `hs init` | proposes Kyrie's own `bun scripts/haystack.ts verify --json` as the oracle, and names `issues --json` as the source a provider can map: **right** (rehearsal 1 picked the wrong file) | 0.34 s |
| `hs adopt provider --apply` | a self-contained skeleton that runs (rehearsal 1's could not import); the integrator writes the mapping over `issues --json` | 0.06 s |
| `hs provider check` | fails twice, with a **wrong hint** both times: an uncommitted file, then git-ignored generated files, are each blamed on node_modules; `[adopt] setup` fixes the second | 10–14 s |
| `hs verify` | fails on 36 rows with state "reference", one line each, located by manifest index; the fix line is right | 0.6 s |
| after `states = { closed = ["reference"] }`, `hs ratchets --update` | passes; census of 3,471 IDs | 0.7 s |
| `hs verify`, warm | passes | 0.8–1.1 s (budget 2 s) |
| delete row OR-162 | **hs verify fails and names OR-162, with the next step; Kyrie's own gate passes** | 1.2 s |
| `hs adopt parity` | honest now: "?" for the cases it cannot run (rehearsal 1 said "no disagreement" over a broken baseline); with a declared mutation, it shows the deleted row caught by hs and missed by Kyrie | 23–26 s |
| `hs`, `stats`, `next`, `decide`, `release` | each under 1 s; `hs release` listed all 1,828 closed items on a repo with no tag | 0.06–1.0 s |

## What it shows

- All the rehearsal 1 dead ends it re-tested stay fixed (wrong script, a skeleton that cannot import, parity green over a broken baseline).
  It did not re-test the bare-array refusal.
- The integrator reached a gate with no outside help in about 30 minutes, but not without hand-written work: the
  provider mapping (expected), a `states` line and a `setup` line found only from error text, and a mutation command.
- The gate is items-only on Kyrie: the skeleton does not show how to pass priority, kind or pins, so 1,527 lint
  warnings say "missing priority" and Kyrie's 1,358 met feature pins are not mapped.

## Fixed before 0.3.1

- The provider skeleton lists every manifest field (priority, kind, owner, section, pins), with a pin example.
- `provider check` judges state vocabulary as verify does; unknown states are grouped by state with a count.
- `provider check` names an uncommitted file as uncommitted, and a git-ignored generated file as needing `[adopt] setup`.
- `hs init` does not propose a package.json script name that already exists.
- `hs adopt parity` leads with the cases it did not run, and says "hs catches what native misses" apart from real disagreements.
- `hs release` caps its lists, reads cleanly when not ready, and says when there is no release workflow.

NS-471 closes when a release carrying these is pinned by Kyrie's integrator, whose own run replaces this rehearsal.
