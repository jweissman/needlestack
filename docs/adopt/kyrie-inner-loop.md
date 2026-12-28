# Kyrie's inner loop, with hs in it: a draft for its owner

[The patch](kyrie-inner-loop/kyrie-inner-loop.patch) is against Kyrie's `main` at `f3d23fe03` (28 December 2026). It is a draft: nothing of it was sent or merged. It needs the release that carries NS-962, NS-963 and NS-965; Kyrie's shadow workflow pins hs 0.3.20.

## What it changes

- **Before a push:** `hs facts refresh github ci.yml`, then `bun run test:for --lately=60`. The new flag adds, after the nearest specs, those hs would run first in that many seconds, with what CI found red lately on any branch. Kyrie's list of specs still decides what may run here. Without hs, or where hs cannot say, a line says so and nothing is added.
- **After dispatching CI:** `git fetch`, then `hs ci watch ci.yml` in place of `gh run watch`. It ends at the first failed job, with its tests, and says where another branch is red for the same commits and which run passes with them.

## What was measured

On Kyrie's CI runs of 26 to 28 December:

- **Lately red:** a pick of 60 seconds held a spec that failed in 57% of 91 red runs, against 31% by nearness alone. This is unfair to `test:for`: what it caught never reached CI.
- **The first failure:** in 40 red runs the first job had failed at a median 4 minutes, and the run ended at 22.
- **Shared failures:** of 1,036 failed tests in 130 red runs, 321 were red on another branch that held some of the same unlanded commits. An earlier run contradicted that for 4, and 97 passed elsewhere already.

## What was tried

The patch was applied in a clone. `test/small/test-for.test.ts` passed (4 tests), and for a one-file edit `--lately=60 --list` added 33 specs. The specs themselves were not run, and Kyrie's lint and types were not checked: that clone had no packages installed.
