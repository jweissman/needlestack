# Draft for Kyrie: eight promises that name the wrong group

**Not sent.** It waits for the owner's word, and for pull request 106. Made on their main at 47ed7449e5, 30 December 2026.

`hs lint` (0.7.3) names eleven promises whose test its spec does not have by the name given. Their own gate passes them: it asks that the group stands somewhere in the
spec, not that the test is in it (`scripts/features/coverage.ts`).

**Eight name another group than the test's.** The patch below corrects the `In:` lines and nothing else. With it `hs verify` passes, and all eight tests are found when they are run:
OR-8668, 11111, 11252, 11453, 12456, 12778, 12957, 13425.

**Three list two tests where a scenario holds one**: OR-12951, OR-12952, OR-12963. The second `Spec` and `Test` replace the first, and the `In` lines add up, so the first test is not counted and
the second is looked for under its group's name said twice. Theirs to choose: a scenario for each test, or one test fewer. OR-12764 has three `Spec` lines and is read the same way.

```diff
diff --git a/doc/features/II-world/expedition-economy.feature b/doc/features/II-world/expedition-economy.feature
index d3f36d6f02..3eab1fce2a 100644
--- a/doc/features/II-world/expedition-economy.feature
+++ b/doc/features/II-world/expedition-economy.feature
@@ -425,6 +425,7 @@ Feature: Preparation, light, supplies, wounds and retreat in how exploring goes
       | OR-13283's homecomings read press by press, 29 December
     Spec: test/town-first.test.ts
     In: a town come home to
+    In: has food for the way below
     Test: with the meal it goes without, at one press, one gone hungry
     Status: closed (29 Dec, homecoming-1229): services.kyr's buy_lot; only of rations, the one good a company runs out of
     When: M22-beta, World
diff --git a/doc/features/II-world/wonders.feature b/doc/features/II-world/wonders.feature
index 0210ede37f..7fab198df5 100644
--- a/doc/features/II-world/wonders.feature
+++ b/doc/features/II-world/wonders.feature
@@ -190,7 +190,7 @@ Feature: Wonders and traps
       (scripts/census/cycles.ts) filled where a spell of the first three levels runs | the owner, 25 December
       ("multiplied from tables, not written one by one", DR-395)
     Spec: test/fight-carried.test.ts
-    In: a thing that casts a spell
+    In: charges in a fight
     Test: lets a warrior cast each worked wand on its intended side and spends one charge
     Status: closed (25 Dec). The table in data/catalog/implements.json feeds the catalog and the loot tiers.
     When: M23, World
diff --git a/doc/features/III-simulation/situation-anatomy.feature b/doc/features/III-simulation/situation-anatomy.feature
index 9695a18998..77a732ecf2 100644
--- a/doc/features/III-simulation/situation-anatomy.feature
+++ b/doc/features/III-simulation/situation-anatomy.feature
@@ -131,7 +131,7 @@ Feature: Situations of participants, circumstances, interests, tensions and ways
   @OR-12456
   Scenario: A companion's trouble is not the same one in every life (OR-12456)
     Spec: test/favours.test.ts
-    In: a companion asks a favour of the company
+    In: a favour asked, and its answers
     Test: is one of three for each ground, and which is the country's to draw
     Wanted: Somebody who goes with the company asks a favour of it once on each kind of ground, and there is one favour
       for the road (the tin bird), one under a roof or the ground (the black hand) and one in a town (the dark lamp).
@@ -171,7 +171,7 @@ Feature: Situations of participants, circumstances, interests, tensions and ways
   @OR-11111
   Scenario: A brick's sockets are called what its author likes, and a second story comes in at the same place (OR-11164)
     Spec: test/favours.test.ts
-    In: a companion asks a favour of the company
+    In: a favour asked, and its answers
     Test: leaves the shared rules their words, whatever its sockets are called
 
   Scenario: What a companion asks is answered wherever they go, and leads before a rest that would outlast it (OR-11494)
diff --git a/doc/features/IV-experience/narration.feature b/doc/features/IV-experience/narration.feature
index 8526e1ad34..f94e3a7e8c 100644
--- a/doc/features/IV-experience/narration.feature
+++ b/doc/features/IV-experience/narration.feature
@@ -657,7 +657,7 @@ Feature: Narration
   @OR-11252 @P1 @requirement
   Scenario: What an act came to is one quiet line that fades, a level gained among it
     Spec: test/small/toasts.test.ts
-    In: what an act came to
+    In: a toast
     Test: moves nothing and fades: plain words in the painting's corner, no band behind them, and gone of itself
     Wanted: "Some slight, very simple, fading toast somewhere just to say things like 'You've gained a level' and drain
       off some pressure from the main narratological element" | the owner, 24 December
diff --git a/doc/features/IV-experience/rows.feature b/doc/features/IV-experience/rows.feature
index 69ef8a8c2a..e5b19a7e12 100644
--- a/doc/features/IV-experience/rows.feature
+++ b/doc/features/IV-experience/rows.feature
@@ -1633,7 +1633,7 @@ Feature: Rows, lenses and the frame
       (asks/2026-12-16-playtest-rows-aside-focus.md (archived: docs-decisions-2026-12-28)); asked a third time, 28
       December (asks/2026-12-23-playtest-you-and-aside.md, DR-382)
     Spec: test/small/party-aside.test.ts
-    In: the party's aside
+    In: the party's aside, put away and unfolded
     Test: is unfolded and put away with nothing else changed: play is neither left nor paused
     Status: closed (28 Dec, aside-1228): a hamburger with no word on it, and the game's own page gone: pressed, or by
       Escape at rest, it unfolds one page of the engine's (PartyAside) in both of the page's dresses and the terminal
@@ -1887,7 +1887,7 @@ Feature: Rows, lenses and the frame
     Wanted: "Ask whether she would come along", with nobody named, and its note cut at "T…" | careful-reader-v3-14,
       P48, 27 December
     Spec: test/small/row-depths.test.ts
-    In: a row's intent
+    In: the engine's question
     Test: gives a row past the four the words it stands alone in
     Status: closed (27 Dec, cold14-1228): where the whole is too wide it is "Ask Tolman to come along"; what the line
       under the rows cuts, the key that asks why says whole (OR-12950)
diff --git a/doc/features/V-language/forms.feature b/doc/features/V-language/forms.feature
index 968e17b025..74f3f855a9 100644
--- a/doc/features/V-language/forms.feature
+++ b/doc/features/V-language/forms.feature
@@ -1533,7 +1533,7 @@ Feature: Authoring forms and their lint
   @OR-12778 @P2 @requirement
   Scenario: A spec sets a drawn die, and compares as a guard does
     Spec: packages/kyr-lang/test/adventure-specs.test.ts
-    In: an adventure's spec, given its ground
+    In: an adventure's spec, read
     Test: reads a figure made so, as a drawn die, apart from a fact made so
     Wanted: a spec sets a die the world draws, and compares a figure as a guard does. A spec of one year's troubles had to search for a seed that drew them, and wrote `= 3` where a guard writes `== 3` | both friction.md of the Straw King (adventure/strawking, adventure/the-tuning-of-saint-orrin), 27 December
     Status: closed (27 Dec, strawking-1227): `Given measure rider() = 2.` before the first page, and `Expect measure x() == 3` beside `= 3`; the figure set and read in play is test/small/spec-play-claims
```
