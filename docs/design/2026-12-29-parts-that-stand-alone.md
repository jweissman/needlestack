# Which parts of hs could stand alone

Status: accepted in part, 2026-12-29. The owner said the same day that the affected-tests engine is not to become a package now: it is separable in thought, and is delivered
because the lead of Kyrie asked for it once, not because it is interesting in itself. Point 1 stands, as a trial (NS-999). The owner lifted the line target of m1-alpha-r3 to 50,000 and asked what could be made clearer, and whether a component, a
framework or a small query language could be taken out whole.

## Does size cost speed?

A little, at the start of every command. Compiled as we ship it, hs with 15,000 made-up functions added (10 MB, about what all of hs adds to an empty program)
starts 4 ms later, 33 ms where it was 29.5. It makes no difference whether that code is loaded. An empty program takes 8. (These builds carried no version
stamp, so their times compare with each other only.) So half of hs gone would save some 2 ms a start.

What was slow this week was never size. It was work done again: `register show` read every file for each item (11 s to 0.4), `register add` asked a model
about 80 old texts (1.15 s to 0.25), the parity comparison started hs from source (67 s to 24, with the first of these). Clear parts help speed by making such things easy to see.

## Where the lines are

45,767 lines of TypeScript ship. Commands and what they print are 11,754 of them, evidence 7,942, adoption 4,952, landing 4,414, reports 3,302.

## The candidates

| Part | Lines | Takes from the rest of hs | Verdict |
| --- | ---: | --- | --- |
| The query language (`packages/lang`) | 272 | nothing | Out already. **Use it for more** |
| Which tests a change affects (`proofs`, `spec-*`, `boundaries`, `data-flow`) | 3,224 | 17 files, nearly all small helpers (git, locks, hashes, state); no register, no atlas | Separable; stays where it is (the owner) |
| Adoption (`adopt`, `init`, `shadow`) | 3,467 | 28 files | Later: used once by each repository, so moving it helps reading only |
| Landing and lanes | 3,603 | 34 files | Leave: it is what joins the others |
| Drawing (`frame`, `report`, `style`) | 552 | little | Leave: small, and 86 files use it as it is |

## Proposed

1. **An entry is a query.** `hs info` was given five kinds of thing on 29 December in 67 lines (`_things.ts`): each is one SQL question whose rows are the lines of
   the screen, (part, text, source). The five kinds before them take 312 lines of TypeScript that join by hand (`_entry.ts`). Move those first, as a trial: the
   same bytes out, and count the lines and the time. If it holds, that form is the small framework for reports, and the commands are where the lines are.
   It stops there if a kind needs more SQL than the TypeScript it replaces, or is slower.
2. *Not taken up.* **The affected-tests engine becomes a package**, `packages/due`: given a repository and a change, which specs must run and why. It knows nothing of items or
   capabilities. Its helpers go with it or are handed to it. It is the part another project could use alone, and the one whose mistakes cost most, so it should
   be readable and testable by itself. A boundary holds it apart from the day it moves.

## What the trial of point 1 found (29 December)

It stops there, by its own rule. The item entry as one question is slower (107 ms where it was 70 here, 208 where 88 on Kyrie) and lacks its proofs. The capability entry is quicker only
because no table holds a capability's readiness, what a state means in words, or where a pin is written. Those 312 lines are wording, configuration and judgement more than joins. So a
question of the tables suits a thing that *is* rows (a landing, a lane, a sprint, a file), and is no framework for every report. Setting both side by side did find a wrong answer (NS-1001).

Neither changes what hs says. Each lands in steps, and each step keeps every test.
