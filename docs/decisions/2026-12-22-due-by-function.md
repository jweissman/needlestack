# A spec is due when a function it ran changed

2026-12-22. Extends point 6 of [a warehouse of facts](2026-12-21-a-warehouse-of-facts.md). The owner's goal: Kyrie's inner loop at least 2 to 3
times faster. Its builders' loop is `check:fast`, `test:small` and the specs being fixed (Kyrie's AGENTS.md).

## What we measured

On this Mac (8 cores), Kyrie at `c26c81475`, 2026-12-22.

| | |
| --- | ---: |
| `check:fast`, caches warm | 3.2 to 3.6 s |
| `test:small`: 3,543 tests in 1,124 files, three shared processes | 54 s |
| a ninth of those files, isolated, four processes | 14 s |
| the same, recording every function each spec ran | 16 s |

So the loop is `test:small`. Every spec boots 1,053 engine modules or more before its first test, so a record of files makes every
spec due after any engine edit. 125 specs, every ninth, were recorded, and Kyrie's last 100 commits replayed against the record. The share
of the suite's kept time that each commit made due:

| A spec is due when | mean | median | mean, the 37 engine commits |
| --- | ---: | ---: | ---: |
| any file it loaded or read changed (hs before this) | 42% | 3% | 97% |
| a function it ran changed, or anything outside a function | 32% | 1% | 78% |
| the same, but a method or an import merely added is not a change | 25% | 1% | 60% |

An edit between two runs is smaller than a commit, so a builder should see less than these. That is not measured.

## Decision

1. **The recorder keeps the functions each spec executed**, from bun's own precise coverage. A module is compared as bun transpiles it, so
   types and comments do not count.
2. **A changed module is compared function by function.** A spec that ran none of the changed ones does not need to run. Anything outside a
   function (a static field, a constant, a class's parent) concerns every spec that loaded the module. An object's own fields belong to the
   constructor, where the class writes one.
3. **An added or removed method or import is not by itself a change**, unless code that did not change already names it. It can then
   only be reached by a function that did change.
4. **What cannot be lined up is due.** bun reports positions, and a module whose functions do not all match its text is treated as
   changed (0.9% of the module records on Kyrie).
5. **Due specs may run in shared workers.** Isolated, a spec costs about three times the CPU, which would spend the saving. A shared run can hide
   work behind another spec's cache, so it never makes a record: it adds what it saw to the isolated one.
6. **CI still runs everything**, and `hs proofs due` is still a person's inner loop only. It is checked by breaking functions one at
   a time and looking for a failing spec that was called proved.

7. **Contents decide, not times.** Two things had made nearly every Kyrie record useless: one spec writes the page's bundle again on each run, as it
   was, and the parse cache in `node_modules/.cache` grows as specs run. A file that holds what it held before the run has not changed, and
   that cache is no input.

## What it came to on Kyrie

All 1,124 small specs were recorded once, in about 100 s. A lookup then takes 0.6 s; 1,101 are proved and 23 always run (19 start another process).

**What commits make due.** 33 of Kyrie's last 60 engine commits still reverse cleanly at `c26c81475`. Each was taken back and looked up: the
median makes 109 specs due, 21 of them fewer than half, and 9 all 1,124.

**Time, against 54 s for all of `test:small`**, three shared processes in both:

| Commit taken back | Specs due | `hs proofs due --shared` |
| --- | ---: | ---: |
| `d098c7d77` | 48 | 14 s |
| `7a8b7e109` | 72 | 14 s |
| `862e20732` | 94 | 19 s |
| `55599c8fd` | 132 | 19 s |
| `17d7035f9` | 256 | 30 s |
| `078e978a0` | 460 | 41 s |
| `1aa3f1f87` | 1,124 | 91 s |

So the target of 2 to 3 times is met for the median commit and missed for the largest: a change to what every spec runs costs more once, for the
recording (coverage mode adds about 12%, and reading it out 40 ms a spec). Half of the smallest runs is the 23 that always run and starting the engine.

**Whether it is right.** Functions chosen at random in Kyrie's `src` were made to throw, and every spec still called proved was run. Three rounds, 19
functions, and one commit taken back: 8,730 tests passed and none failed. In two rounds the specs called due for a named
function were run as well: 208 of 274 tests failed, and 195 of 309.

## What it does not promise

An added import can change the order modules start in. A shared run can miss a function another spec's cache answered for. Both are for CI
to find, and each wrong answer stops skipping for 30 days, as before.
