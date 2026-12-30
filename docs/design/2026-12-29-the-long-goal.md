# The long goal: hs is what you reach for first

Status: accepted, 2026-12-29. The owner asked for a long-horizon goal and continuous work towards it, over several dimensions of the product: speed, how it looks and reads, and use
to Kyrie. This page is where that work is resumed from. It runs to the end of m1-alpha-r3 (4 February 2027), and is read again at each sprint's close.

**The goal.** Somebody building Kyrie asks hs before they open a file or start a test, because the answer is there at once, is right, and fits on one screen.

## Four dimensions, each with a number

| Dimension | Today (29 December) | By 4 February | How it is measured |
| --- | --- | --- | --- |
| **Speed for them** | everyday questions on a full clone: 0.04 to 0.6 s; first `hs repo` after a clone 4.3 s | each under 0.3 s, the first under 2 s | `bun scripts/adopter-times.ts CLONE`, and `--first` |
| **Speed for us** | a change waits 7 minutes: the suite 178 s, a landing 237 s | under 5 | `hs db query` over `invocation` |
| **One screen** | upkeep notices above answers (NS-997), things said twice (NS-998), lists that run on | the ten everyday questions fit 24 lines at 100 columns, say nothing twice and put nothing above the answer | a test over the ten, on our fixtures; then a reader who does not know hs (NS-944) |
| **Use to Kyrie** | their builders run no hs by hand; three draft patches unsent | one thing they do daily is faster through hs and offered to them, with the time measured on their clone | their own scripts and CI, read at each sprint's start |

Under all four, **clarity**: one place for each thing hs works out, so that two pages cannot disagree (NS-1001). Up to 50,000 lines is fine.

## The way of working

1. **Start each cycle as their builder**: fetch their main, run what they run and the ten questions, read the screens. What annoys is filed with what was printed.
2. Take the worst from a *different* dimension than last time. Not speed twice in a row: speed is the easiest to measure and so the easiest to overdo.
3. A gain is claimed from a whole run, before and after, with the same bytes out or a reason.
4. A sprint closes with a retro and a release. Only a release reaches Kyrie.

## First, in this order

1. NS-997 and NS-998: what a Kyrie builder sees above and twice in every answer.
2. The ten everyday questions as pages: read each on their clone, set the 24-line test, mend what fails it. This is most of NS-944.
3. NS-999: entries as questions. *Tried on 29 December and not taken up: slower, and most of an entry is not rows.*
4. Their `test:small` (15 s) and ratchet update (8.7 s): the drafts in docs/adopt/kyrie-inner-loop, measured again on today's main.
5. What a landing test costs to set up: the only way left to a shorter suite.

From S-49 on, the order is in [the next sprints](2026-12-30-the-next-sprints.md).

## What it does not do

It sends nothing to Kyrie or its people by itself: patches and notes are drafts for the owner. It removes no command before the owner has seen the list ([NS-946](2026-12-29-commands-hardly-used.md)). It does not make the affected-tests engine a
package, nor let lanes run fewer tests than all: that question is open with the owner.
