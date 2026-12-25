# One change, one answer: the order of work for r3

2026-12-25. An outside review of main at 43b030df proposed that [revision 3](../missions/1/alpha/r3/brief.md) be built around one path: **given a change, hs
says which specs must run and why, runs them, and ties a failure back to the promise it breaks.** We take it, with its order.

## What we checked

| The review says | In the code | Item |
| --- | --- | --- |
| A mistyped capability and one with nothing open look alike | `registerRule` (gate.ts) compares strings; reproduced, `hs gate` passes | NS-945 |
| A claim with one stale proof sends its other proofs to be run too | `assess` adds every proof file of a claim that is not proved | NS-891 |
| at-stake makes its own union of two answers | `stake` (views/stake.ts) adds what `assess` found to the plan's rows | NS-891 |
| A pin's result counts at one revision only, so a commit of documents makes it stale | `pinReadingMatches` (pins.ts) | NS-890 |
| Failures are made into sentences, and then taken apart again | `failuresOfVerdict` (anatomy.ts) reads them back by patterns | NS-942 |

## Decided

1. **Who owns what.** Silver says whether evidence applies. Gold answers a named question from it. The command does what the person asked with that
   answer. An answer keeps apart what is *required*, what was *selected* (a budget may leave some out), and what *ran*.
2. **The right answer is written by hand first.** NS-940 begins as a small repository with its expected specs and reasons worked out by a person. Five commands
   that agree with each other can all be wrong. The fixture holds: a file read while running; an import with no whole record; a commit of documents; a spec
   that failed last time; two claims on one spec; a claim with two proofs of which one still holds; a base that is not the trunk; a provider that could not
   be read, which is not "nothing is due".
3. **Two grains.** Whether a spec *file* must run is `due`, one row for each spec, with its reasons in rows of their own (NS-891). Whether a *named test*
   proves a claim is another question (NS-890): a file can pass while the test was renamed or skipped.
4. **A failure carries what it is about** (rule, spec, test, run, revision) from where it happens, beside its words (NS-942). `hs info` opens those (NS-941). A
   commit that touched a spec is shown as that, never as the cause.
5. **Order:** NS-945; NS-940's fixture; NS-891; NS-890; every asker moved over, with its base kept; NS-942; NS-941. Time is measured from the
   fixture on, the first word on the screen apart from the whole answer (NS-943). `due` is worked out on each request until a measurement says to keep it.
6. **Two ways to be mature.** That the path is right, consistent, navigable and fast is for r3 to show. That someone outside understands it, comes back and finds it worth the
   upkeep needs those people, and stays with [the maturity decision](2026-12-07-maturity-is-dependable-promises.md). r3 does not claim it.

## Where we differ

`hs info` is being built now, before the failures have identities: for items, epics, capabilities and hs's own words, which have them already. Specs and files join
with NS-941. If its shape turns out wrong for them, we change it then; it is young, and people can use it meanwhile.
