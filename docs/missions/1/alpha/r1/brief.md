---
goal: "Kyrie runs hs from a release as a required gate on its trunk"
targets:
  - "lint"
  - "pins"
  - "ratchets"
  - "boundaries"
  - "register: no open P0"
  - "register: no open defect in landing"
  - "register: no open defect in adopt"
  - "register: no open P1 in adopt"
epics: []
initiatives: []
target: 2026-12-24
scope: "id in (NS-320, NS-334, NS-335, NS-365, NS-370, NS-372, NS-447, NS-448, NS-449, NS-450, NS-451, NS-452, NS-453, NS-460, NS-471)"
---

# m1-alpha-r1 (steady-heron)

**Why.** Everything Kyrie asked for in issues #7–#9 is on main, and none of it has reached Kyrie. A feature an
adopter cannot pin is worth nothing to them, and nothing we learn from Kyrie can come back until they run a release.
The S-6 retro ([decision](../../../../decisions/2026-12-10-retro-m1-and-nouns.md)) made this the one mission.

**Done looks like.**

- The targets above hold. They are what `hs gate mission` judges.
- Kyrie's own clone, which only a person or Kyrie's integrator can check:
  - #7–#9 hold there;
  - unconfigured `hs stats` takes under 3 s cold (NS-320);
  - a shadow run has produced its first-gate proposal (NS-334).
- The owner cuts a release and answers issues #7–#9.
- Kyrie pins that release, and its required gate runs a week with no false failure.

**Revised 2026-12-10 (review).** The targets above measured only needlestack. NS-471 adds the rehearsal: a
release-candidate hs adopts a fresh Kyrie clone the way the integrator would, before we ask them to. The target
"no open P1 in adopt" holds only when it is closed (NS-310, external trials, is also P1 in adopt and is out of this
mission's scope: it is held for m1). First contact with Kyrie's clone that day found the 21 s cold stats (NS-320),
hs loading Kyrie's bunfig preload, in the compiled release too (NS-466), and prose read as priorities (NS-468).

**In scope.**

- Kyrie's remaining P2 asks: test lanes in assess (NS-370) and usable support receipts (NS-372).
- The plumbing contract integrators read (NS-335).
- A failed release that says so (NS-365).
- Measurement on Kyrie (NS-320, NS-334).
- What makes the work steady:
  - the retro and the funnel (NS-447–449);
  - landings that run the tests once and that a lane can predict (NS-450, NS-451);
  - lanes that survive and refuse to lose work (NS-452, NS-453);
  - hsr not answering slower than hs (NS-460).

**Out of scope.**

- New nouns (the decision record).
- `hs serve` as an app (NS-461).
- Outside trials (NS-310, which follow m1).
- Issue #10's P3 wishlist, until Kyrie ranks it.
- Anything needle or pals.

**How it ended (2026-12-23).** The targets held and 14 of 15 items closed. The goal was not met: Kyrie runs hs from a release, and hs's check
agrees with Kyrie's own, but as an optional check. Whether it becomes required is the Kyrie lead's decision (NS-334)
([decision](../../../../decisions/2026-12-23-backlog-burndown.md)).
