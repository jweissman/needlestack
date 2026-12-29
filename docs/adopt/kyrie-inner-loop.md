# Kyrie's inner loop, faster: a draft for its owner

Three patches against Kyrie's `main` at `f3d23fe03` (28 December 2026). Each applies alone. They are a draft: nothing of them was sent or merged. Times are from a Mac; an audit of 21 December found the builder's machine about five times slower.

## Where the time goes

| What is run | Time | |
| --- | ---: | --- |
| `test:small` | 15 s, 52 s of CPU | 854 specs, before every push |
| `ratchets.ts update` | 8.7 s | on every rebase |
| `check:fast` | 5.4 s | the types and the ultrafast specs are most of it |
| a rebase of 53 commits, with the merge drivers | 7.4 s | the drivers 1.4 s |
| the register's and the gadgets' readers, theirs and hs's | mostly 0.1 to 0.5 s | |

46% of the 3,449 commits since 14 December touch a register, and 16% touch documents alone.

## The patches

1. **[The everyday loop](kyrie-inner-loop/1-everyday-loop.patch).** It needs the release that carries NS-962, 963, 965 and 966; Kyrie's shadow workflow pins hs 0.3.20.
   - `bun run test:small --due` runs first the specs the change can reach, by what each read when it last ran (`hs proofs due`). Without the flag nothing changes. Of 39 real commits taken back one at a time the median made 41 of the 854 specs due, 3.5 s of 70 s by their kept times; a quarter made 368 or more due. The others run after them until hs has been right ten times in that clone, and are then left out. Every spec is recorded once first: 70 s here.
   - Where several helpers work at once, `[machine] slots = 3` in `.haystack` lets as many of hs's heavy runs go side by side; the default is one.
   - `bun run test:for --lately=60` adds what CI found red lately, and `hs ci watch` ends at the first failed job.
   - `check:fast` starts the register's check without the engine's preload: 0.44 s to 0.24 s.
2. **[The ratchets' reads](kyrie-inner-loop/2-ratchet-reads.patch).** It needs no hs. `ratchets.ts update` read files 42,922 times, 33,199 of them again, since each census reads the tree for itself. Kept once for that run: 8.7 s to 6.3 s. From a ledger loosened on purpose, both wrote the same file, byte for byte.
3. **[A scenario's second proof](kyrie-inner-loop/3-second-proof.patch).** It needs no hs. A scenario with two `Spec:` blocks joined both `In:` chains, so OR-12951 and OR-12963 named tests that are not there. `hs check` found them.

## What was tried

In a clone with all three applied: eslint over the changed scripts and `tsgo` over the repository pass, and so do the 118 tests of the 30 small specs that import a changed script. `test:small --due` was run whole once, with all 854 specs passing. Not run: Kyrie's full suite, its landing scripts, and anything on the builder's machine.

## Why `test:small` takes 15 seconds, and what does not help

Measured on 29 December at `2ee4139b3`, 874 specs: 14.4 to 16.3 s. It takes that because it is given it: the lane spends a budget of 50 s of the ledger's time, the cheapest
specs first, over three processes. Specs made faster let more of them in. So only the choice of specs shortens it, which is what `--due` does.

Tried on their machine-independent parts, and of no use:
- More processes: 14.6 s with three, 14.7 with four, 14.8 with six. Side by side they slow each other: the same 72 specs take 2.7 s alone, 3.4 s each by three, 5.0 s each by six. The cause was not found. A plain loop does not slow so, and the parse store takes no lock.
- `smol` off, the player's caches, engine hosts kept: within 3% of 10.8 s for one process.
- One or two garbage-collection threads, or no concurrent collection: 14.8 to 14.9 s, against 14.4 and 14.6 s without.

## What CI's red runs say

On the runs of 26 to 28 December:

- **Lately red:** a pick of 60 seconds held a spec that failed in 57% of 91 red runs, against 31% by nearness alone. This is unfair to `test:for`: what it caught never reached CI.
- **The first failure:** in 40 red runs the first job had failed at a median 4 minutes, and the run ended at 22.
- **Shared failures:** of 1,036 failed tests in 130 red runs, 321 were red on another branch that held some of the same unlanded commits. An earlier run contradicted that for 4, and 97 passed elsewhere already.
