# Can someone who does not know hs read its reports?

A sheet for one reader, about ten minutes (NS-944). It needs nothing installed.

**To the reader.** Below are five reports that a program prints about a software project, just as it prints them. You are not being tested; the reports are. Please don't look
anything up. Answer each question from the page, in a few words, or write "can't tell". Then name the word or line that puzzled you most on each page, if one did.

**To whoever hands it over.** Give this file alone; the answers are in a file beside it. Explain nothing until the end, and write down what is asked aloud.

## Page 1

Printed by `hs stats`:

```
STATS  needlestack · main @ 52f5ba22 · S-44 day 2 of 13
  mission  steady-heron · 11 of 14 closed · 4 of 7 targets hold
  work     14 open · 1 P1
  gates    ✓ repo:test 4m ago (stale) · ✓ repo:trunk 4m ago (stale) · ✓ pins 42m ago (stale)
  next     NS-334 Kyrie's first step is a shadow window: hs shadow on Kyrie's clone, the report's…
  more     hs stats register · sprint · proof · recent · all · news · attention · readiness · doctor   (or any word above)
  (gate: the checks that must pass before a change lands or ships; pin: a claim tied to the test that proves it)
```

1. How much work is open, and how much of it is urgent?
2. Is anything wrong right now?
3. What would you type to see what is planned for this sprint?

What puzzled you most here?

## Page 2

Printed by `hs punchlist`:

```
PUNCHLIST  needlestack · 3 open defects and friction, worst first
  P2 1 · P3 2
  NS-1014 P2 · hs assess lists a changed file as one that no…
  NS-1007 P3 · the same question about pins says held_by 'name' on…
  NS-988 P3 · a stacked lane that…
  areas    I.B Checks and measures 3
  more     hs punchlist --why: how the order is made
  (pin: a claim tied to the test that proves it; lane: one change, in a folder and a branch of its own)
```

1. What is this a list of, and in what order?
2. Which one would you take first?
3. Is this everything, or are there more?

What puzzled you most here?

## Page 3

Printed by `hs readiness`:

```
READINESS  needlestack · main @ 52f5ba22 · 17 of 20 capabilities are ready
  🐞 defects      3 open
  ✨ features     9 open, 440 delivered
  🧱 debt         2 open · 37 numbers kept in files, so that they do not get worse
  🧭 capabilities one thing the product can do, a line of its feature map
                   3 partial   some of what was asked of it is still open
                  17 ready     all that was asked of it is built, and no test it relies on is known to fail
     more         hs readiness NAME opens a capability · or any word above
```

1. Roughly how finished is the project, by this page?
2. What is a "capability"?
3. What would you type to look closer at one of them?

What puzzled you most here?

## Page 4

Printed by `hs atlas`:

```
ATLAS  needlestack · 855 items done, 14 open, 1 held
  haystack-i  █████████░ 745 of 760 done · 14 open, 1 held
  platform    ██████████ 110 of 110 done · none open
  journeys-iv nothing filed
  unfiled     4 of 30 capabilities have no item filed
  unpinned    8 of 30 have no pin (a test that proves a claim)
  unmapped    3 items not on the map
  more        hs atlas NAME opens a part · --all prints the whole map
  (held: set aside on purpose, with a reason; capability: one thing the product can do)
```

1. Which part has the most open work?
2. What does "no pin" mean, and is it bad?

What puzzled you most here?

## Page 5

Printed by `hs context NS-1013`:

```
CONTEXT  NS-1013
  item             NS-1013  P2 open requirement · hs names the commit of a stack that turned a test
                   red by running it: at the tip, at the base, then by halves, asking a culprit
                   already found first, and saying which failures were red before the stack. On
                   Kyrie's joined branches of 28 and 29 December 42 of 49 failures had one, one
                   commit turned 9 of 9 on one branch and another 10 of 13, and the nearest commit
                   by imports was right in 7 of 34 (docs/adopt/kyrie-inner-loop.md). It runs
                   declared specs only, in a throwaway worktree #found-agent
                   (docs/register.md:1044)
  specs of runner  apps/haystack/src/proofs.test.ts  9 pins, one is: a folder listed once answers…
    15 in all      apps/haystack/src/spec-report.test.ts  2 pins, one is: a promised test is taken…
                   apps/haystack/src/proofs-data.test.ts  3 pins, one is: a changed data file that…
                   apps/haystack/src/check.test.ts  2 pins, one is: a failure no promise names is…
  touched          docs/adopt/kyrie-inner-loop.md  1 commit  (699af8f51)
                   docs/register.md  1 commit  (699af8f51)
  likely           apps/haystack/src/adopt-kyrie-retest.accept.test.ts  its name has these words
    383 in all     docs/adopt/kyrie-landing-replay/run.sh  its name has these words
                   apps/haystack/src/trunk-tip.test.ts  its name has these words
                   apps/haystack/src/asking.test.ts  its name has these words
  attempt          699af8f51  NS-964 is measured and not built: the nearest commit is the wrong…
  more             hs context NS-1013 --top 383   every row
                   hs facts report context-item id=NS-1013
  · current state: this checkout at 52f5ba22
```

1. What is being asked for, and has it been done?
2. Where would you start reading before working on it?
3. How would you see everything the page left out?

What puzzled you most here?

## At the end

1. Having read the first page, were the later ones easier? What did they have in common?
2. Which page would you want each morning, and which never again?
