# Proofs: what is already known to pass

`hs proofs run` runs spec files and records everything each one read. `hs proofs` then says, without running anything, which
specs and pins are proved at the files as they are now, and why each other one must run
([decision](../decisions/2026-12-21-a-warehouse-of-facts.md), point 6).

```sh
hs proofs run test/tokenizer.test.ts     # run it, record what it read
hs proofs run all                        # every spec a pin names
hs proofs                                # looked up: proved, failed, or must run and why
hs proofs test/tokenizer.test.ts         # the same for the ones you name
```

A spec is **proved** when its last run passed and everything it read is unchanged: the functions it ran, the files it read,
the mode of a file it asked about and where a link leads, the directories it listed, the files it looked for that were not there, which file each import could mean, the lockfile, the bun and package settings, and bun
itself. Lanes of one clone share the record, so a spec proved in a lane is proved on the trunk that took the same files.

Beside its last run each spec keeps, for each worktree, its newest pass on a commit as it stands and its newest on
edited files, four in all. So an edit undone is proved again at once, and a neighbour's run does not cost you yours. If the spec failed on the files as they are, that
is the answer whatever passed before; and one that fails though hs had it as proved loses its earlier passes.

A module it loaded is compared function by function ([decision](../decisions/2026-12-22-due-by-function.md)). A change to a function
the spec never ran leaves it proved, and so does a comment, a type, or a new method nobody names yet. The reason names the
function: `changed: src/shop.ts (static buy)`.

A method, a function, or a constant or static field whose value runs nothing (text, numbers, lists, sets) is told by its name when it is
added, removed or given another value: the specs that ran a function which names it are due, wherever that function is, and so is a
spec that names it itself. The reason says who does: `changed: src/shop.ts (limit, which src/till.ts names)`. Anything else outside
a function concerns each spec that loaded the module, and so does a name that is used while modules load.

A data file that modules import (JSON, a text) is told by who has it (NS-967): the functions that name the import, and those that name a
static or a constant made of it as the module loads. The answer says which: `changed: data/rooms.json (all, in src/rooms.ts)`. A spec that opens the file
itself is due whatever changed in it. One spec that loads it is due in any case, until some run has shown that it still loads. A record made
before this version tells such a file from one that was opened only once its spec has run again by itself (`hs proofs run`).

`hs proofs run` runs every spec it is given, and says which a lookup would have skipped and whether any of those failed.
`hs proofs` ends with the count so far.

`hs proofs due` runs the specs that are not proved first, and says how they ended. It is for a person's inner loop: use
`hs proofs run`, or the suite, for a landing; in CI it refuses. A red there ends it. Then the proved ones run too, as a check on
the lookup, until this clone has ten such runs with none wrong in the last 30 days; from then on they are left out, and it says how
many (NS-966). Ten due specs or fewer wait for no heavy slot; the check after them does. One wrong lookup brings them back for 30 days. A run where nothing at all had changed is not one of the ten, and a
spec that fails is run again alone before the lookup is called wrong.

On Kyrie's 854 quick specs, taking back 39 of its last 90 commits one at a time (28 December 2026) left a median of 41 specs due: 3.5 s of 70 s by their
kept times. A quarter of the commits left 368 or more.

If your quick suite already runs its files in shared processes (`bun test --no-isolate`), add `--shared`, and `--workers N` for how
many. It is faster, and each spec adds what it was seen to use to the record it has. A spec with no record is run isolated first.
Recording has a cost, so after a change that every spec is due for, one run takes longer than the plain suite would (on Kyrie,
90 s against 54 s). The runs after it are short again.

## hs proofs blame: which commit did it?

When a branch of several commits is red, `hs proofs blame SPEC ...` says which commit turned each failing test. It runs the specs at the tip, then the tests that
failed at the base (where the branch left the trunk), then between the two by halves, up to four specs side by side, each in a throwaway worktree made ready by
`[land]` or `[adopt]` `link` and `setup`. A commit that is found is asked first for the next failure, since failures share their cause.

- `--tip REF` asks about a branch that is not checked out; `--base REF` says where the stack begins. A lane that was merged in is one commit, the merge.
- What was red at the base, in a second run too, is said to be so, and laid at nobody's door.
- The commit that is named was red, and the one before it was not, in two runs each. Where the two differ the test comes and goes, and no commit is named.
- It looks at commits only: what is not committed has no part in it, and nothing it runs is recorded as a proof of your files.

It exits 1 when something fails at the tip. `hs ci watch` gives the command to type when a branch of several commits is red.

## hs check: is every promise true?

`hs verify` asks whether the test a pin names is there. `hs check` runs it. It runs what verify judges, then the repository's own `[support.check]` task if there is
one, then every spec the pins name, side by side, each isolated and recorded as `hs proofs run` does. It says by capability which promises do not hold, with the test and its error.

- `hs check landing` or `hs check NS-12` runs the specs of one capability or item, and nothing else.
- `--within 60` runs the specs that failed last time, then the cheapest, that fit in a minute by their kept times. What was left out is counted and the report is
  marked `?`, never `✓`. It exits 0, since that budget was asked for; anything not looked at without a budget exits 1.
- Its runs count towards the ten that let hs skip a spec whose inputs have not changed (below). From then on it skips them, except in CI and with `--all`.
- `hs check --changed` runs what your change can reach and leaves verify out. It is the one for between edits; `--within 60` goes with it.
  It also runs tests that no promise names where they are close to the change: those you edited or added, those that import a file you changed, and the
  package's own where they take under a minute together. Those it reaches only through other files are counted (`further`) and not run. A promise's test with no
  run on record is run too when a file of its package changed, since a test that lists a folder imports nothing that would say so.
  It leaves a spec out only where that spec is proved. One whose record fails to hold for something that is no changed file is run too, and the report says how
  many and why: a new `.env`, what `git ls-files` says, a file that was built again, what came with a merge, a run that failed. So the first one after a merge is longer.
  `hs assess` gives the same answer without running anything, and `hs ci` repeats it on a pull request. A spec with a whole record is judged by what
  it read when it last ran, so an edit to a function it never called does not reach it. One without is judged by its imports, which reach far more; the
  last line says how many were judged each way. On Kyrie an edit to one method in `items.ts` reaches 226 specs, and 204 of those are still proved.
- Its line `your change` says which reds were there before it (NS-1032). A spec that failed has just recorded what it read and ran, and where none of that is
  otherwise at the base, it fails there too: nothing is run for that. The rest are run at the base, in a worktree that is thrown away, as you would by hand
  (NS-1169): what fails there twice was there before, and what does not is the change's. That takes up to a minute, or with `--within` up to half as long again as
  you gave, and some ten seconds more in a large repository to make the worktree (`[land]` or `[adopt]` `link` and `setup` make it ready). What there was no time
  for, and what bun does not run, *may* be the change's. A promise that names no test there is counts apart, where the map may have changed.
- A run of more than half a minute goes in rounds (NS-1170): what failed last and what is cheapest first, for some 15 seconds, then 30, then a minute each. After
  each it says on stderr how many specs have run and which failed. Stopped by Ctrl-C or by a time limit, it prints its report of the rounds that ended, names what it
  did not reach, and exits 1. Those rounds are kept, so `hs check --changed`, asked again, goes on from there.
- Where up to six specs fail while the machine has more to do than it has cores, each is run once more by itself (NS-1171). What then passes is no red: the report
  names it on the line `busy`, with the load, so that a test that is often there can be mended.
- What changed is counted from the trunk: `[land] trunk`, else `main`, else `master`, here or on origin; `--base REF` names another. Where this clone has none of
  them, or not the history that joins it to your commits, `check --changed`, `assess` and `repo at-stake` refuse with exit 2: compared with `HEAD` they would pass over
  everything that is committed. A pull request's checkout is such a clone unless it is fetched whole (`actions/checkout` with `fetch-depth: 0`).
- How each promised test ended is kept, so `hs pins`, `hs verify` and `hs readiness` say it afterwards, for as long as the files stay as they were.
- A run expected to take more than half a minute waits for the machine's heavy slot, as a suite does. One with `--within` never waits: it runs beside whoever has the
  slot, on half the workers, and says so.

### A suite that already ran them (NS-841)

Where a ratchet reads your suite's output, `hs check` runs that suite for verify, and the pinned specs are in it. To run them once, let the suite say what
each test did. Declare it on the task, and have the command write a JUnit report to the file hs names in `$HAYSTACK_REPORT`:

```toml
[support.test]
command = 'bun test ${HAYSTACK_REPORT:+--reporter=junit --reporter-outfile="$HAYSTACK_REPORT"}'
shell = true
report = "junit"
permissions = ["repository:read"]
```

`hs check` then does not run a spec again when the report of this run names every promised test in it, once each, as passed, and no test in it as failed.
A promised test that is skipped, missing, failed or one of two with the same name has its spec run on its own, as before. The file is new for each run and
removed after it, and nothing is kept: a task answered from its cached pass did not run, so it proves nothing. A report is not taken, and `hs check` says
why, when the task wrote none or a partial one, when it failed and names no failed test, or when a file git does not ignore was written since it began.

- The report must name files from the repository's root. A suite that changes folder first names them from there: a spec whose path also ends another
  file's (`a.test.ts` beside `pkg/a.test.ts`) is never taken from a report, but do not declare `report` on such a task.
- What passed in the suite is taken as it is: a test that passes only beside its neighbours is not found out. `--all` runs every spec on its own.
- A spec taken from a report is not recorded as `hs proofs run` records it, so `hs check --changed` knows no more of it than before.
- A test hs reads in a spec that its run did not have is said on a line of its own, `names`: a pin on it proves nothing. Either hs read the spec wrongly,
  or the test is declared only at times. A spec with a failed test is left out, since it may have stopped early.
- Only the whole `hs check` runs the suite. `hs check NAME` and `--changed` run their specs as above.

## Programs a spec starts

Some are followed, and what they read counts as the spec's (NS-683):

- **bun on one script**, or on code given with `-e`, or a file that starts with `#!/usr/bin/env bun`; and what that program starts in
  turn. The program sees the arguments and environment it would have had. Its modules, and all that they import, are compared whole, not function by function.
  An hs that a spec starts is told which revision it is, so asking for that is no reason to run the spec again after a commit.
- **git asked about the repository** with `ls-files`, `cat-file`, `rev-parse`, `rev-list` or `merge-base`: the question is asked again at each
  lookup, and the spec is due when the answer changed. A spec that asks for `HEAD` is due after every commit.
- **git in a temporary directory**, for the everyday local commands, in a repository without hooks. `git remote add` and `set-url` are among them;
  what talks to the remote is not.
- **A few system programs in the spec's own temporary directory** (NS-881): `echo`, `true`, `false`, `exit`, `sleep`, `seq`, `head -c N` of a pipe, `cat`,
  `test -d|-e|-f`, `touch` and `mkdir -p`. Every path must stay in that directory, with no `..` and no link on the way.
- **A plain `sh -c` line there** that only joins those, with at most one bun. An expansion, a pattern, a substitution or input from a file, and the spec
  runs every time.

A `tsconfig.json` or `jsconfig.json` beside the code or above it counts, and so does each file it `extends`. `package.json` counts by what bun reads of it (NS-886). Its `version`, `scripts` and the fields that only describe the package do not count, unless
the spec, or a program it starts, reads the file itself.

## What always runs

A spec that starts any other process (a shell with more than such a line, `bun test`, a package's script, bun in a directory with a `bunfig.toml` of its own), or
a program that was killed before it could say what it read. A spec that uses the network, opens a database file, starts a worker, or reads a file
that changed during the run. `hs proofs` gives the reason for each. A file that a spec writes again with the same contents has not changed.

## What it cannot see

- **The environment and the clock.** A spec that depends on a variable other than `TZ`, `LANG`, `LC_ALL`, `NODE_ENV` or `CI`, or on
  today's date, can be called proved when it would now fail. The predictions are there to catch these.
- **A mode or a link asked of `Bun.file(…).stat()`, or of an open file.** `node:fs`'s `stat`, `lstat`, `access`, `readlink` and `realpath` are seen. A record made
  before hs saw them (v0.5.1 and earlier) is not trusted: each spec runs once more.
- **Whether hs's own checkout has changes**, where a spec starts an hs that runs from its sources.
- **Installed packages** are taken to be what the lockfile says. Editing `node_modules` by hand is seen only for files a spec loaded.
- **A tool's cache.** What is under `node_modules/.cache` is not counted, since a tool may drop it at any time. The sources it was made
  from are, when the spec reads them.
- **Work another spec already did.** In a `--shared` run a value kept by one spec can answer for the next, which then is not seen to
  run the function behind it. The isolated record it started from still counts.
- **Runs outside `hs proofs run`.** Only bun's tests are recorded, each file isolated, because in a shared worker one spec's
  cached read hides the next one's. A repository that shares workers day to day can still look its specs up here.

## What a lookup costs

A lookup asks the disk about each thing a record names once, however many specs read it. A file whose size, time and inode are as they
were is not read. What a listing or a pattern found is kept with the change times of the folders it was found in, and stands until one
of them moves (NS-782): a name that comes, goes or becomes something else moves its folder, and nothing can set that time back. What moved in the
last two seconds, a tree with links in it, and the checkout's own root are listed each time. What a spec asked of git is asked together.
On the largest adopter's copy 68 patterns and 800 listings are looked at in 26 ms, where they took 390 ms on the same busy machine.

What a lookup answered is kept by all that it was worked out from: the records, each thing they name as it is now, and the rules that judge (NS-971). The same
question over the same files is answered from there; any file, record or git answer that moved makes it another question, which is judged afresh.

A record marks the things it names with a bit each, in the order the store lists them (NS-786), so what moved is found with an AND and not by
going through two million numbers. Records of the form before (`proofs.json.gz`) are read as they are; the next run writes `proofs.json.zst` in its place.
