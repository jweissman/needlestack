# A spec is due when a function it ran changed

2026-12-22. Extends point 6 of [a warehouse of facts](2026-12-21-a-warehouse-of-facts.md). The owner's goal: Kyrie's inner loop at least 2 to 3
times faster. Its builders' loop is `check:fast`, `test:small` and the specs being fixed (Kyrie's AGENTS.md).

## What we measured

On this Mac (8 cores), Kyrie at `c26c81475`, 2026-12-22.

| | |
| --- | ---: |
| `check:fast`, caches warm | 3.2 to 3.6 s |
| `test:small`: 3,543 tests in 1,124 files, three shared processes | 54 s |
| a ninth of those files, isolated, four processes | 14 s |
| the same, recording every function each spec ran | 16 s |

So the loop is `test:small`. Every spec boots 1,053 engine modules or more before its first test, so a record of files makes every
spec due after any engine edit. 125 specs, every ninth, were recorded, and Kyrie's last 100 commits replayed against the record. The share
of the suite's kept time that each commit made due:

| A spec is due when | mean | median | mean, the 37 engine commits |
| --- | ---: | ---: | ---: |
| any file it loaded or read changed (hs before this) | 42% | 3% | 97% |
| a function it ran changed, or anything outside a function | 32% | 1% | 78% |
| the same, but a method or an import merely added is not a change | 25% | 1% | 60% |

An edit between two runs is smaller than a commit, so a builder should see less than these. That is not measured.

## Decision

1. **The recorder keeps the functions each spec executed**, from bun's own precise coverage. A module is compared as bun transpiles it, so
   types and comments do not count.
2. **A changed module is compared function by function.** A spec that ran none of the changed ones does not need to run. Anything outside a
   function (a static field, a constant, a class's parent) concerns every spec that loaded the module. An object's own fields belong to the
   constructor, where the class writes one.
3. **An added or removed method or import is not by itself a change**, unless code that did not change already names it. It can then
   only be reached by a function that did change.
4. **What cannot be lined up is due.** bun reports positions, and a module whose functions do not all match its text is treated as
   changed (0.9% of the module records on Kyrie).
5. **Due specs may run in shared workers.** Isolated, a spec costs about three times the CPU, which would spend the saving. A shared run can hide
   work behind another spec's cache, so it never makes a record: it adds what it saw to the isolated one.
6. **CI still runs everything**, and `hs proofs due` is still a person's inner loop only. It is checked by breaking functions one at
   a time and looking for a failing spec that was called proved.

7. **Contents decide, not times.** Two things had made nearly every Kyrie record useless: one spec writes the page's bundle again on each run, as it
   was, and the parse cache in `node_modules/.cache` grows as specs run. A file that holds what it held before the run has not changed, and
   that cache is no input.

## What it came to on Kyrie

All 1,124 small specs were recorded once, in about 100 s. A lookup then takes 0.6 s; 1,101 are proved and 23 always run (19 start another process).

**What commits make due.** 33 of Kyrie's last 60 engine commits still reverse cleanly at `c26c81475`. Each was taken back and looked up: the
median makes 109 specs due, 21 of them fewer than half, and 9 all 1,124.

**Time, against 54 s for all of `test:small`**, three shared processes in both:

| Commit taken back | Specs due | `hs proofs due --shared` |
| --- | ---: | ---: |
| `d098c7d77` | 48 | 14 s |
| `7a8b7e109` | 72 | 14 s |
| `862e20732` | 94 | 19 s |
| `55599c8fd` | 132 | 19 s |
| `17d7035f9` | 256 | 30 s |
| `078e978a0` | 460 | 41 s |
| `1aa3f1f87` | 1,124 | 91 s |

So the target of 2 to 3 times is met for the median commit and missed for the largest: a change to what every spec runs costs more once, for the
recording (coverage mode adds about 12%, and reading it out 40 ms a spec). Half of the smallest runs is the 23 that always run and starting the engine.

**Whether it is right.** Functions chosen at random in Kyrie's `src` were made to throw, and every spec still called proved was run. Three rounds, 19
functions, and one commit taken back: 8,730 tests passed and none failed. In two rounds the specs called due for a named
function were run as well: 208 of 274 tests failed, and 195 of 309.

## Extended on 2026-12-24: by who names it (NS-776)

Points 2 and 3 called every spec that loaded a module due for one added constant, or for a method that unchanged code anywhere named. On 661
edits of one module each, from Kyrie's last commits, 126 made all 1,124 specs due. Now:

- **A constant, or a static field of a class with no parent, whose value runs nothing** is told by its name, as a method is. A changed or
  removed constant that is exported still concerns all who loaded the module, since `import *` takes its value with no name.
- **Who names it decides.** The code of every module on record is parsed and each use of a name put down to the function it is in. A spec is due
  when it ran one of those functions, or names the member itself. Where the use runs as a module loads, all who loaded that module are due.
- **A class handed on as a value** (`list(Shop)`, `Shop[key]`, a bare `this` in a static method) counts as a use of all its statics there.
- **Prose is no use**: a word in a sentence, a path or a style sheet. A whole text that is the name (`a["held"]`), and a key of a table, are.

Of the same 661 edits, 54 now make all 1,124 due. The mean is 219 specs for 310, and the median 20 for 22. Of the 54, 19 change what runs as the
module loads. Whole commits gain nothing (28 taken back: a median of 183 either way): a commit of several modules nearly always has one that everything runs.

**Whether it is right.** Three rounds: 14 values and static methods of Kyrie's, chosen at random, were given a wrong value or another name at once,
and every spec still called proved was run. 5,181 tests passed and none failed. Of the specs called due, 1,873 tests failed. An earlier round had six
failures, and found that a spec's own file was not asked what it names (put right here), and that the modules of a program a spec starts were
mostly not on record (NS-777).

## Extended on 2026-12-28: data that modules import (NS-967)

Kyrie's engine imports its data, so each spec loads every file of it before its first test. Of its last 600 commits 188 touch data, and by the rule for
files read the median of those made all 854 small specs due. Of the engine's 393 data imports 104 are named in functions alone, and nearly all the rest
make one static field: `static rooms = parse(text)`. Now:

- **A changed data file concerns whoever names it**: a spec is due when it ran a function that names the import, or one that names a static or constant
  made of it as its module loads, there or in another module, and so on through what is made of that.
- **What is not followed concerns all who loaded the module**: an import handed on by `export`, asked for by `import()` or `require`, or by a name worked
  out as it runs; an exported constant; what a module does with it as it loads; and a static no code reads, made for what making it does.
- **A spec that opened the file is due**, as before, and so is one in whose record no module imports it.
- **One spec that loads it is always due**, the quickest, until a record has the file as it is: data that stops the engine from loading fails every spec.

A static made of data is taken to give what it holds by its name alone. One whose making also puts the data somewhere else is not seen; no such one was found
in Kyrie, and CI runs every spec.

The median of the 188 is now 56 specs, and 55 of them make more than 400 due for 115: those files are opened by each spec, or installed as the engine starts.
Of 39 commits of all kinds taken back, the median is 34 specs for 41, and the upper quarter begins at 181 for 368.

**Whether it is right.** Seven data files' imports, and the statics made of them, were made to throw at any use once the engine had started, and all 854
specs were run each time: 22 failed, and each was called due. Fourteen changes to such files' words, numbers and lines failed 10 specs, each of them due.

## Extended on 2026-12-29: values that modules make of others (NS-969)

Point 2 still called every spec due for an edit to `static order = [...Aims.first, "door"]`, since making it reads a name. Of 450 source commits of
Kyrie's, 75 change something outside a function, and 45 of those nothing but such values. Now:

- **A value that only puts others together** is told by its name: lists, tables, sets, patterns, sums, the methods of built-ins that change nothing, and
  static methods of its own class that do no more. A change to one, or to a plain value it is made of, is followed to whoever has it, as data is.
- **Anything else still concerns all who loaded the module**: a call to other code, an assignment, an exported constant, a child class's static, and values
  that changed places, since each may be made of those before it. So does the module where a followed value goes into one of these (`Caches.make(Aims.all)`).
- **One spec that loads the module is always due**, as for data: a value made wrongly can stop it from loading.
- `x.list.map(...)` is taken for a built-in's method by its name. One of the repository's own called so, that changes something, is not seen.

Of 982 single edits taken back, 46 change something outside a function: their median is 303 specs due for 529, and 23 make fewer due. **Whole commits
hardly gain**: 68 taken back have a mean of 219 for 228, since they nearly always change code that most specs run as well.

**Whether it is right.** Four rounds of five values, chosen at random, were made undefined, and every spec still called proved was run: 6,636 tests, none
failed. Of specs called due, 160 were run and 304 tests failed, none of them in the third round, which so says little.

## What it does not promise

An added import can change the order modules start in. A shared run can miss a function another spec's cache answered for. Both are for CI
to find, and each wrong answer stops skipping for 30 days, as before.
