# The next sprints: S-49 to S-52

Status: accepted, 2026-12-30. The owner asked for a plan of several sprints. It serves [the long goal](2026-12-29-the-long-goal.md) and takes from [core verbs](2026-12-30-core-verbs.md) what
its review left standing. Each sprint is planned again when it opens; nothing here has a date.

## Where the time goes

Two things are slow, and they are not the same thing.

- **Waiting.** A change is tested whole in its lane (about 195 s), then whole again as it lands (the gate, 307 s the last time), then by CI. Of the suite's 1,571 s of work, 20 of 265 files hold
  42 %, and most of those are the tests of landing and adopting, which build repositories.
- **Feel.** Every read together is about 1,800 s of some 146,000 s logged since 22 December. It is little time, but it settles whether anybody asks.

## The sprints

| Sprint | Goal | Items | Done when |
| --- | --- | --- | --- |
| **S-49** what was seen, kept | hs remembers what it saw fail, a landing catches what CI catches, a change is tested whole once before main, and we know whether tables can be kept | NS-1036 (landed), 1037, 1041, 1042, 1043, 1038, 1040 | a change waits one suite less; the freshness check has answered |
| **S-50** one way to ask | `list` asks for any kind of thing, and two ordered lists are data and not code | NS-1044, 1045, 1046 | each move takes away more code than it adds, or stops |
| **S-51** a shorter wait | the twenty slowest test files cost half of what they do | NS-1047 | a change waits under 5 minutes, from lane to main |
| **S-52** Kyrie's day | what a Kyrie builder does daily goes faster through hs, with the time measured on their clone | the hs upgrade and the drafts in docs/adopt, NS-944; kept tables for one question, if S-49's check passed | one of them is in their hands |

Speed for us and use to others take turns, as the long goal asks. S-52 needs people: the drafts go out on the owner's word, and NS-944 needs a reader who is new to hs.

## Testing a change whole, once

No test is left out. hs already takes a pass again where every input is the same. It never can here, because closing the item in the register changes the tree between the lane's run and the
landing's. So the lane's run is made of the tree that will land, closed item and all (NS-1041). If main has moved meanwhile, the inputs differ and the landing runs the suite, as it does today.

## What would change the plan

- **The freshness check misses a case, or takes over 40 ms on a quiet machine:** nothing is kept between runs, and that part of S-52 goes.
- **An ordered list turned into data is longer than its code:** S-50 stops at `list`.
- **Kyrie's builders say what they want:** it goes first.
