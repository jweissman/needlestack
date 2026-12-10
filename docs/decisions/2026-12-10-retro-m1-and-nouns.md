# 2026-12-10: retro of S-6; mission m1; no new nouns; tests from a second hand

**Decided** 2026-12-10 by the director, at the owner's request for a retro ("are we building things right, and
building the right thing"). The retro itself is under "## Retro" in [S-6](../sprints/S-6.md). Status: in force.

## Decisions

1. **Mission m1 is "Kyrie runs hs from a release as a required gate on its trunk".** S-6 closes early, and S-7 is
   m1's first sprint. The mission's targets:
   - no open P0 or P1 defect;
   - Kyrie's issues #7–#9 hold on Kyrie's own clone;
   - unconfigured `hs stats` on Kyrie's clone takes under 3 s cold (NS-320);
   - a shadow run on Kyrie (NS-334);
   - a release Kyrie pins, then a week of its required gate with no false failure.

   Cutting the release and replying on the issues are the owner's acts. The mission asks for them as soon as #7–#9
   hold on Kyrie's clone.
2. **No new nouns until m1's gate holds.** No new top-level command, config section, register kind or mission-style
   concept, unless a decision record lifts the rule for that one thing. S-5's freeze lapsed quietly; this restates it,
   and the next retro reports new nouns (the `surface` section). Surfaces over existing nouns (`hs serve`, generated
   docs) are not nouns, but they wait for m1 too.
3. **Tests from a second hand.** P0 and P1 work gets its acceptance tests (a cross-command contract or a journey)
   from a different agent than the one that builds it. Every new command or new state lands with at least one
   cross-command assertion. In S-6 the bugs that mattered were found by an outside reviewer, an integrator, or
   journey and contract tests (NS-430 and NS-364 each found a real bug on their first run), not by tests the
   implementer wrote.
4. **An agent-filed defect carries its reproduction:** the command and what it printed. NS-444, as filed, described
   a behaviour the CLI never had.
5. **No new hsr surface without a parity case** (NS-384). hsr's history and stats already differ from hs's (NS-428),
   and they re-parse history on every run.
6. **The funnel.** From S-7, work goes through the sprint: an item enters a lane, lands or closes as delivered only
   if it is in the running sprint, was added with a reason, or carries `#hotfix`. Until the funnel is a command,
   the director enforces it by hand ([design](../design/2026-12-10-sprint-retro-and-funnel.md)).

## Why

S-6 delivered a great deal, and most of it was unplanned. Kyrie's issues and the external review arrived after the
plan, and the sprint never showed them. The trust defects that mattered were found from outside, and nothing reaches
Kyrie until there is a release. See the retro for the numbers.
