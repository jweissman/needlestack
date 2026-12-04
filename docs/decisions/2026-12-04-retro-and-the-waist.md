# 2026-12-04: retro, housecleaning, and the waist

_Status: decision. A retro on the first five days (2026-11-30 to 2026-12-04),
read against the original Haystack gists, the Kyrie adoption report (PR #1),
our vision and architecture docs, the strategic review, and an outside
architecture review. It settles direction for the next cycles. The product view
and the maturity path are in [Haystack as a product](../design/2026-12-04-haystack-maturity.md)._

## Where we started

The three gists described a small, sharp thing:
- **Markdown is the database and git is its history.** A feature scenario is
  the join between an issue and its proof, and the existing runners stay the
  authority on whether a proof holds.
- **Bronze, silver and gold layers:** evidence, then facts, then verdicts.
  Every verdict cites its facts and sources and never becomes another
  authority.
- **`verify` is CI's first gate,** cheap and quasi-static, and `validate` is
  its dynamic complement.
- **Haystack stays extractable:** a repository's policy is data.

The outside review names the same nucleus in one sentence: _read a
repository's existing sources of truth, turn selected claims and constraints
into explicit evidence, and expose the resulting facts and verdicts
consistently to people, CI, and agents._

## What happened in five days

| | |
| --- | --- |
| Commits | 145; about +46,700 and -4,000 lines |
| Haystack | about 13,000 lines in 51 files; a 1,259-line CLI with 57 command cases |
| Register | 308 items (140 closed); 25 filed and 15 retired today |
| Tests | 355, all passing on macOS and, since today, on Linux CI |
| Sprints | S-1 to S-3 by hand; S-4 (1 of 18) closed early; S-5 focus (adoption 9/10, experience 5/7) |
| Outside evidence | one adoption trial (Kyrie, PR #1), three cold regimes, one Python trial today |

## What went well

- **The nucleus held.** The register, pins, ratchets and `verify` are still the
  centre, and everything added reads them. The gists' principles survived
  contact with Kyrie: the adoption report asked for seams (providers, IDs,
  aliases), not a different model.
- **The checks caught their author.** `hs verify` and the boundaries refused my
  own changes four times this week. Two new knots and one forbidden import were
  fixed properly rather than accepted.
- **An outside adopter beat months of dogfooding.** The Kyrie report found the
  first-minute failures (a silent `stats`, a 109 KB `init`) in one afternoon.
  Sprint S-5 closed nine of its ten items.
- **Cold tests are cheap and find real gaps.** The `hs init` hint, the soft
  judges and the magpie journey each came from one.

## What went poorly

- **Surface grew faster than evidence.** We have 57 commands, five
  personalities (doctor, guru, tutor, steward, warden), streams, sprints,
  evolution and cold tests. Most were built within two days and validated
  mostly by the project that made them.
- **The tool that says "verify first in CI" had no CI.** Found today. On its
  first run, a cold Linux machine found:
  - a stale lockfile;
  - the wrong Bun;
  - fifteen tests that fail without a git identity.
- **A ratchet that never tightens is a vanity gate.** The tests baseline sat
  at 149 while 352 passed. CI was green on Linux only because 203 tests were
  allowed to fail.
- **"Haystack builds itself" is still aspiration.** The agent ladder never
  landed unattended work. One night produced 26 escalations because the ladder
  itself was broken, and the local model still can't edit files (NS-253). The
  code this week was written by the director, a frontier agent, working
  through the register and the gates by hand.
- **Queues aged.** Two agent patches waited three days for review, and 31 notes
  waited for triage, because triage had no command.
- **Interpretation multiplied.** Health, stats, the doctor, the guru and eight
  pals each restated the same facts differently. On a Friday afternoon, three
  pals gave three different open-item counts.

## A fresh look: the negative space

These are things nobody filed until today, because the system can't see them
from inside:
1. **No outside machine had ever run the gate.** CI now does, on every push
   (NS-287).
2. **Drifted baselines.** Nothing notices when a baseline has drifted far from
   its reading (NS-290).
3. **Only Bun and TypeScript.** Pins, boundaries, CI and install all assumed
   them. Today a Python trial adopted hs:
   - the register (a checklist) and the Makefile tasks were read correctly;
   - the proposed CI workflow would have failed (fixed, NS-289);
   - pytest pins were unreadable (fixed for pytest, Go and RSpec, NS-288);
   - there is still no Makefile wiring (NS-291), no install without Bun
     (NS-292), and no boundaries outside TypeScript (NS-293).
4. **One Markdown file holds 300 rows.** Every agent lane touches it, and IDs
   from parallel branches can collide. The merge driver (NS-95) is still open.
5. **Nobody has left.** Offboarding is untested; "leaving leaves plain
   Markdown" is a belief, not a journey (NS-306).
6. **One person, one machine.** There's still no second human in any test:
   their concurrent edits, review load and permissions.
7. **The cost of the metadata is unmeasured.** How many edits this week were
   to Haystack's model rather than to the product? (NS-306.)

## Decisions

1. **The waist.** Haystack has three layers:
   - **core:** sources to facts, evidence and verdicts;
   - **workflow:** changing the register, plans, work and landing;
   - **experience:** everything people, CI and agents see, including the
     experimental parts.

   Imports point down only. This is now a check: `[boundary.layers]` in
   `.haystack`, with today's 28 crossings as the baseline, which may only fall.
   Most come from one file: `execute.ts` is both the core runner and the
   dispatcher of every capability (NS-308).
2. **A freeze on new nouns** until an outside journey improves measurably. A
   verb on an existing noun is allowed (today, `hs notes triage`). A new
   concept, command family or personality is not.
3. **One journey by default.** `hs` with no command shows eight commands in
   order. `hs help all` lists the rest by layer, and marks the experimental
   ones (the guru's sketch, steward, evolve, warden) as not for a required
   gate.
4. **Models advise, mechanisms gate.** Cold-test judges become advisory until
   their error rate is measured (NS-305). No model-only verdict feeds a release
   gate or the health score.
5. **The maturity path** in [Haystack as a product](../design/2026-12-04-haystack-maturity.md)
   replaces feature-by-feature growth. Each phase has an exit, and the next
   doesn't start before it.

## Housecleaning done today

- **Notes:** all 31 triaged with the new `hs notes triage`.
  - 26 escalations from the broken-ladder night → NS-184.
  - The handoffs → NS-175 and NS-201, and two new items, NS-285 and NS-286.
- **Waiting patches:** both ported to the new layout, gated and applied
  (7ec5778):
  - patch 198 → NS-203, a rejection's reason reaches the next attempt;
  - patch 200 → NS-202, untested work is sent back once.

  The needle jobs say "superseded, not refused".
- **Retired as obsolete:** speculative or frozen items, with their reasons
  here.
  - NS-3: capability resolution beyond the repository.
  - NS-47: an atlas split, superseded by the layers.
  - NS-71 (solve and spike) and NS-102 (Hayfile rename): new nouns.
  - NS-168: the hacksaw language; selectors exist.
  - NS-245: the academy.
  - NS-140: vibecraft home.
  - NS-59: a forum experiment.
  - NS-87: the dashboard strip.
  - NS-251: hs script.
  - NS-243: more ceremonies.
  - NS-244: more kanban.
- **Merged into new items:**
  - NS-120 (query language) → selectors;
  - NS-252 (medallion names) → NS-296;
  - NS-23 (content-addressed cache) → NS-298.
- **Held for phase 5:** NS-247, NS-256, NS-257 and NS-260 to NS-262 (evolution
  at night, the warden on a schedule, clusters).
- **Net effect:** 25 filed, 3 closed as done, 15 retired, 6 held. Open went
  from 161 to 168. That's still growth, and NS-307 proposes the intake budget
  that would have stopped it.
- **Lanes:** 37 stale working copies remain, all for closed items or the
  broken night. Removing them in bulk was refused as destructive, so it's the
  owner's call:

  ```sh
  bun bin/hs lane list --json | bun -e 'for (const l of await Bun.stdin.json()) console.log(l.id ?? l.name)' | xargs -n1 bun bin/hs lane rm --force
  ```

  This keeps the `lane/*` branches.

## For the owner

- **NS-276:** a licence, and the v0.1.0 tag.
- **NS-307:** the program constraints:
  - three active initiatives;
  - a review queue at most two days old;
  - an intake budget.
- **NS-309:** who owns local agent lifecycle, hs or needle.
- **The lanes above.**
