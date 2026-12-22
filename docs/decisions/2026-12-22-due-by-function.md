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
   function (a field, a constant, a class's parent) concerns every spec that loaded the module.
3. **An added or removed method or import is not by itself a change**, unless code that did not change already names it. It can then
   only be reached by a function that did change.
4. **What cannot be lined up is due.** bun reports positions, and a module whose functions do not all match its text is treated as
   changed (0.9% of the module records on Kyrie).
5. **Due specs may run in shared workers.** Isolated, a spec costs about three times the CPU, which would spend the saving. A shared run can hide
   work behind another spec's cache, so it never makes a record: it adds what it saw to the isolated one.
6. **CI still runs everything**, and `hs proofs due` is still a person's inner loop only. It is checked by breaking functions one at
   a time and looking for a failing spec that was called proved.

## What it does not promise

An added import can change the order modules start in. A shared run can miss a function another spec's cache answered for. Both are for CI
to find, and each wrong answer stops skipping for 30 days, as before.
