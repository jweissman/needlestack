# Rust answers the reads; Bun starts only for work that runs or writes

**Date:** 2026-12-16. **Status:** decided (owner asked for it; measurements below). Supersedes the "do not grow"
part of [where Rust saves time](../design/2026-12-09-where-rust-saves-time.md) for read commands. That note's
conclusion still holds for anything that runs declared commands (verify's checks, landing, support tasks): those
spend their time in the repository's own tests, and no language change helps them.

## What we measured

These were measured on this Mac on 16 December, at hs 0.3.3 plus S-11, as the median of 9 runs, with other lanes
running. Treat each figure as ±20%. "Compiled" is `bun run build:hs` (what releases ship as `hs-ts`). "Front door" is
`hsr` installed as `hs`.

| | needlestack | examples/orchard |
| --- | ---: | ---: |
| `bun -e 0` (the runtime alone) | 12 ms | 13 ms |
| `hs --version`, compiled | 35 ms | 37 ms |
| `hs register --json`, compiled / front door / hsr | 42 / **46** / 5 ms | 40 / **4** / 4 ms |
| `hs atlas --json`, compiled / front door / hsr | 50 / **54** / 8 ms | 60 / **6** / 6 ms |
| `hs lint --json`, compiled / front door / hsr | 105 / **91** / 9 ms | 78 / **6** / 5 ms |
| `hs stats`, `hs next`, compiled (not native) | 42, 78 ms | 56, 80 ms |
| `hs lane list` | 180 ms | |
| first `hs stats` after one new commit | **1.15 s** | |
| first `hs stats` after an uncommitted register edit | **0.99 s** | |
| `hs stats`, cold at an older revision | 2.4 s, 355 MB resident | |

Four findings:

1. **The Rust path reaches no real adopter.** The front door hands every command over when the repository has a
   provider (Kyrie, and anyone who connects an existing planning system) or an identity census (this repository).
   It answers natively only on example repositories, where it is 10 times faster.
2. **Every TypeScript command pays about 35 ms before any work starts:** 12 ms for Bun, and about 23 ms to load hs.
   A typical read then does 5 to 45 ms of work. The same read in hsr takes 4 to 9 ms in total.
3. **The largest everyday cost is not the language.** The first read after a commit, or after an edit to the
   register, rebuilds the register's history: 1 to 2.4 s here, 2 to 3 s on Kyrie, and up to 355 MB. Agents commit and
   edit the register all day, so they pay this constantly. The history cache has a chain, but it does not extend
   incrementally across one new commit or a working-tree edit.
4. **Smaller leaks.** `lane list` takes 180 ms (cause not yet profiled). `--version` from a source install spawns git twice.

## Decision

- **Plumbing reads are native.** hsr answers the read commands people and agents run in a loop, with no Bun process:
  register (filters, show, `--json`), atlas, lint, stats, next, sprint, the landing and lane views. Each one joins
  the front door only with a parity case (scripts/parity.ts), as now.
- **Bun starts only for work that runs or writes:** init, adopt, verify's declared checks, land, landing run,
  support tasks, register writes, sprint ceremonies. Their 35 ms is noise against seconds of work. TypeScript stays
  the reference and the fallback.
- **No interpreter.** Porcelain that hsr answers renders in Rust from the same facts. If extension scripts are wanted
  later, they run under Bun and read hsr's JSON.
- **Order: algorithm first, then reach, then breadth.**
  1. The history index extends by the new commits only, and a working-tree edit is diffed against HEAD's version
     rather than rebuilding (target: under 100 ms after a commit on Kyrie's register). Doing this in TypeScript
     first fixes it for every install today.
  2. hsr reads the accepted provider snapshot and computes the census, so the front door stops handing over real
     repositories. Without this step, nothing after it reaches an adopter.
  3. stats, next and the register's filters join the native list, then sprint, landing and lanes, in the order
     invocation counts show (NS-401).
- **Measure each step on Kyrie's shape**, using the provider fixture from NS-580 and the scale script, with a
  per-command time ratchet so speed cannot quietly regress.

## Cost

Every native command adds parity cases and duplicate logic in two languages. The parity gate already runs in every
landing and in CI. If the native list stops growing for a release, or a parity break reaches a user, revisit this
decision.
