# Rehearsal 1: Kyrie adoption from a release candidate (NS-471)

2026-12-10. A fresh clone of github.com/jweissman/kyrie at e66a01549 (7,493 commits), `bun install` run
(its postinstall bootstraps artifacts). hs is the compiled binary from `scripts/build-hs.ts` at needlestack 397f093
(`hs 0.2.2 (397f093)`), run from inside the clone, the way the integrator would. Nothing was pushed to Kyrie.

## What happened

| Step | Result | Time |
| --- | --- | --- |
| `hs stats` (unconfigured, cold, then warm) | runs; reads no register (hs defers to Kyrie's planning appliance) | 2.5 s, 1.1 s |
| `hs init` | proposes adopting `scripts/feature-map-page.tsx` as a provider: **the wrong file** | 0.75 s |
| `hs adopt provider --command "bun scripts/haystack.ts issues --json" …` | writes the plan; the provider check fails: a bare array is "not a JSON object" | 0.1 s |
| `hs adopt provider` (skeleton) | writes `scripts/haystack-provider.ts`, which **cannot import** `needlestack/packages/provider` in Kyrie | |
| a self-contained provider (24 lines, over Kyrie's `issues --json`) | `hs provider check`: ready (3,369 items, 322 capabilities) | 1.3 s |
| `hs verify` | fails on 36 rows with state "reference"; the message says the one line to add | 1.1 s |
| after `states = { closed = ["reference"] }` | `hs verify` passes; `hs ratchets --update` writes a census of 3,397 IDs; `hs gate verify` passes | 0.6 s each |
| `hs adopt parity` | "no disagreement", but **the unchanged case fails on both sides**: the throwaway worktree has no `node_modules` ("Cannot find package 'deem'") | 21.7 s |
| delete row R9-05 from `doc/architecture/bugs.md` | **hs verify fails and names R9-05; Kyrie's own gate passes** | 0.6 s |

## What it shows

- The gate itself is ready: under a second on Kyrie, and it catches a silently deleted row that Kyrie's own gate
  misses. That is the case for adopting.
- The path to it is not: an integrator following hs's own advice hits three dead ends (the wrong script, a skeleton
  that cannot import, a bare array refused) before reaching `hs verify`.
- Parity, the evidence for promotion, says "no disagreement" over a baseline where everything fails. That is the
  worst kind of finding: a green answer that proves nothing.

## Filed

The findings are register items NS-476 to NS-480. NS-471 stays open until a second rehearsal, on a release
candidate carrying their fixes, goes from `hs init` to a meaningful parity with no hand-written workaround.
