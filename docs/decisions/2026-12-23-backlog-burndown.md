# The backlog is burned down: every held item gets a ruling

2026-12-23. The owner asked to close revision 1 of the mission and to give revision 2 one brief: burn down the backlog. 26 items were held, most since
2026-12-11, "until m1 holds". An item that is neither done nor refused costs a reading each time someone plans. So each gets a ruling now.

## Closed without doing (16)

| Items | Why |
| --- | --- |
| I-0, I-4, I-7, NS-1, NS-34, NS-35, NS-125, NS-134, NS-136 | the agents, workers and probes they are about left with needle and pals |
| I-9, NS-117, NS-118 | missions, sprints and streams group work already; no one has missed a third grouping |
| NS-119 | one stated order of choosing (severity × prevalence) has served 29 sprints; settings nobody asked for are a cost |
| NS-255 | 58 open agent items were to be groomed; 8 items are open |
| NS-68 | `hs notes triage` makes notes into items; a linter that rewrites the register by a model's guess is not wanted |
| NS-22 | the same as NS-461 |

Closing one is not forgetting it: `hs register show ID` gives the reason, and `hs register set ID --state open` takes it back.

## Taken on now (S-30)

| Item | Why |
| --- | --- |
| NS-745 | the owner asked how old and how fast, and hs answered "unknown" 1,751 times |
| NS-67 | rates of opening, closing and settling, week by week: the database now holds what they need |
| NS-746 | S-29's retro: a hang left no trace, and hs named commands that were gone |
| NS-149 | claims beside open items per capability: a question for the database |
| NS-84 | small: a pin in .haystack may name its capability |
| NS-294 | find why once, then pass the environment explicitly wherever it matters |

Looked at the same day: NS-149 was already so (`hs atlas` shows pins beside open items), and the cause of NS-294 was found and handled in
`test/setup.ts` when another test hit it. NS-84 is refused: there is one such pin here, and the atlas is where a claim belongs.

## Taken on next: look at what is left, then do it or close it

| Item | What to settle |
| --- | --- |
| NS-100 | most of these landing scenarios have tests now; say which do not, and add them |
| NS-27 | whether the landing's own gate can be the merge gate in CI, or `hs ci` is that already |
| NS-121 | support tasks and scripts exist; say what of this is still missing, if anything |
| NS-301 | receipts carry effects since NS-360; check that no text calls a command read-only without enforcement |
| NS-250 | a person's sign-off beside a capability: build it small, or close it |
| NS-396 | one record behind ratchets, boundaries and the census: after the views, or closed as done by them |
| NS-673 | not before 2026-12-29, and only for a measured need |

Looked at, 2026-12-23: NS-396 is closed as done; NS-121 and NS-250 are refused, each with its reason in the register; NS-27 is a real gap (CI runs `verify`,
which leaves out the land gate's typecheck). NS-100, NS-27 and NS-301 are in S-31.

## Kept, and not part of the burndown

| Item | Why |
| --- | --- |
| NS-310 | three outside repositories: needs people, and is the next phase's goal, not a backlog item |
| NS-334 | the shadow has run and agrees; making it a required check is for the Kyrie lead |
| NS-461 | the local app: a direction for the owner, after the reports it would show are good |
| NS-443 | the editor extension: a direction for the owner |
| I-2 | landing: open while NS-27 and NS-100 are |

## Rule from here

No item is held without a date or an event that ends the hold. When revision 2 closes, every item still held names one.

## Revision 1, as it ended

Its targets held, and 14 of its 15 items are closed. **Its goal was not met:** Kyrie runs hs from a release and its check agrees with Kyrie's own,
but the check is optional there. Making it required is the Kyrie lead's decision (NS-334), so the revision ends here and does not wait for it.
