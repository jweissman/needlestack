# Readiness: what the feature map can be held to

2026-12-23. NS-764. It replaces `hs health` (the owner: "maybe we should just call it readiness and have it explicitly judge from your stated feature map").

## What was wrong

`hs health` mixed four scores into one number. On Kyrie it said 30, "ailing", with features at 62, and "debt: not tracked".

- **The number could not be checked.** Nobody can say what 62 is 62 of. It averaged delivery over the whole register with pins over the whole atlas. So it hid
  that 274 of Kyrie's 322 capabilities have no pin at all.
- **"Not tracked" was not so.** Kyrie keeps its debt as held numbers in checked-in baselines (17 files; one holds more than 760 numbers), and not as items of kind debt.
  hs reads those files for `hs ratchets --baselines` already.
- **What it named did not open.** `hs health defects` printed the same page in v0.3.24 (words are refused or answered since NS-763).

## The report

The atlas is what the repository says it does. Readiness puts **each capability in one state**, by rules a person can check by hand, and counts them.
There is no blended score and no adjective.

| State | The rule, the first that fits |
| --- | --- |
| **broken** | an open P0 or P1 defect is in it, or a pin of it does not hold |
| **quiet** | no item asks for anything there (counted apart, and never as ready) |
| **unbegun** | items ask for it and none is delivered |
| **partial** | something is delivered, and something it was asked for is still open |
| **unproven** | all it was asked for is delivered, and no pin holds it |
| **ready** | all it was asked for is delivered, and its pins hold |

"Asked for" is an open or closed item of the features facet (requirement, feature, direction), as `[health]` maps kinds; held and refused items are neither. An open P2 or P3
defect does not change the state, and is counted beside it. A pin that holds because its test ran is told apart from one that only names a test there is: `ready` says
how many of its pins ran at these inputs.

```
READINESS  9 of 26 capabilities are ready  needlestack · main @ b8f6d871
  ready      9   delivered, and pinned: register ci boundaries cold …
  unproven   10  delivered, and nothing holds it: runner lobby postbox …
  partial    7   …
  broken     0
  unbegun    0
  quiet      4   in the map, and no item asks for it
  unplaced   14  items no capability claims, so this report does not judge them
  debt       3 items · 9 held numbers in 5 baselines, 0 slipped
  newcomers  2 of 2 journeys pass
  more       hs readiness ready · unproven · …   (or a capability's name)
```

- **Every word opens.** `hs readiness broken` lists those capabilities, the worst first, each with what put it there (the item or the pin). `hs readiness landing` opens one
  capability: its state and why, what is open, its pins and by what they hold, and the one thing that would move it to the next state.
- **Debt says where it looked.** Items of the debt facet; and the numbers held in baselines, with how many files a ratchet gates, and how many slipped. Only where there is
  neither does it say that nobody looked. It is a count beside the states, never a grade.
- **A repository with no atlas** gets its capabilities from its items. With no register it says so and names `hs init`.

## How it is made

One named question, `readiness`, over the tables `capability`, `item`, `pin` and `spec`: a row for each capability with its state and the counts behind it. `hs facts report readiness` gives
the same rows, and anyone can ask more of them. The command binds no rule of its own; it puts rows into words in the one frame (terminal-frame). The state's rule is in SQL, once.
This is the owner's shape for reports: porcelain over a gold question over silver tables.

## Names

`hs readiness` is listed, under status. `hs health` and `hs stats health` stay as old names for it. `--json` is a new shape, schema 1. The measure `health` stops being recorded; `readiness`
is recorded in its place, the share of asked-for capabilities that are ready, for the trend. What else read the blended score (the guru, the warden, a line in `hs stats`, the doctor) reads this.
`[health]` in `.haystack` keeps its name and meaning: it maps kinds to facets.

## Not done here

A person's own acceptance of a capability (NS-250) is refused for now: readiness says by which proof a capability holds, and nobody has asked for a sign-off since it was filed.
