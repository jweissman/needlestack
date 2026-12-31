# A builder's day in Kyrie, with hs and without

31 December 2026 (NS-1080). What somebody working on Kyrie asks between edits, what their own guide or habit has them type for it, and the question hs has for it.
It is meant to be read in two minutes by somebody deciding whether hs is worth typing at all, so it also says where it is not.

Each pair was run on a clone of Kyrie at 7772e6fdde (6,311 rows, 3,447 met pins), on one Mac, by hs 0.7.10 and what has landed since. Times are the middle of three.
The second hs time is with the process that stays (`HAYSTACK_STAYS=1`), which is new and off unless asked for.

## Where hs gives more than what is typed today

| The question | Today | hs | Time today | hs | hs, staying |
| --- | --- | --- | ---: | ---: | ---: |
| What is this row, and does anything prove it? | `git grep OR-13200` | `hs show OR-13200` | 81 ms | 134 | 120 |
| What should I know before I change this file? | `git log` and `git grep` on its name | `hs context src/canon/canon.ts` | 125 ms | 346 | 249 |
| Is this filed already? | `git grep` for its words | `hs register similar 'the damage of a creature…'` | 74 ms | 121 | 71 |
| Which defects are open in fights? | reading `bugs.md` and the feature files | `hs defects list --capability fights` | | 97 | 39 |
| What do we know about fights? | searching | `hs info fights` | | 374 | 263 |
| What rests on what I changed? | `bun scripts/test-changed.ts --list` | `hs repo at-stake` | 1,377 ms | 347 | 352 |

- **A row**: grep finds the lines that name it. hs gives its state, where it came from, its place in the plan and whether its test passed when last run.
- **A file**: who imports it, what it imports, and the 47 specs that read it with what each proves. Two searches give 17 lines of commit subjects and mentions.
- **Filed already**: hs ranks rows by likeness, so other words for the same thing are found: here AB-03, "a creature's damage does not grow with its level", came first.
- **What rests on it**: the two answer different questions. Kyrie's follows imports from the last commit; hs says which recorded specs and claims rest on what differs from main,
  and names the files no recorded spec reads. It only knows specs that hs has run.

## Where it is about the same

| The question | Today | hs | Time today | hs | hs, staying |
| --- | --- | --- | ---: | ---: | ---: |
| What is next? | `bun scripts/planning-views.ts` | `hs next` | 107 ms | 126 | 61 |
| Is the record whole? | `bun scripts/haystack.ts verify` | `hs verify` | 266 ms | 487 | 514 |

- **Next**: hs reads Kyrie's own plan and gives two lines, each with its reason. Kyrie's gives the counts as well. `planning-instruments.ts next` (415 ms) also weighs gain against effort, and hs does not.
- **Verify**: both read the same facts. Kyrie's is quicker and is the one that gates. Nothing is gained by changing it.

## Where hs is no use, or not yet

- **Running the specs near a change.** `bun run test:for` chooses by nearness and by kept times and is what to use. hs could tell it which of those are already proved (`hs proofs`), but here it had records of
  few specs, and asking cost seconds in Kyrie's own trial.
- **What moved over the nights.** `scripts/support health` says what got better and worse in the game's own numbers. It took longer than the 25 seconds it was given here. hs has nothing like it.
- **The held numbers.** `hs ratchets` says that none is declared, though `hs verify` passes over 1,517 of them that Kyrie's own provider holds. That answer misleads (NS-1085).
- **Prose, the lookbook, the world gate, the census of lives.** They are Kyrie's, and hs should not have a word for them.
- **Landing.** The queue already is hs's (`hs landing`); the work in it is Kyrie's scripts, and stays there.

## What it says about where to begin

Nothing in Kyrie's process has to change to ask these. The three to try first are `hs context FILE` before an edit, `hs register similar 'WORDS'` before filing, and `hs show ID` for a row.
`hs help` lists the rest on one screen.

What hs has still to earn: `context` and `info` take a quarter of a second or more, also with the process that stays, and should take under a tenth (NS-1078).
