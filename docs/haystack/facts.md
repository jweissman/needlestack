# The warehouse: what happened here, and what is so now

`hs facts` keeps this clone's history in one SQLite file, so it can be counted and joined. The logs, git and the mirror
of GitHub are the source; the file is a copy, brought up to date each time you ask and safe to delete
([decision](../decisions/2026-12-21-a-warehouse-of-facts.md)). Everyday commands (`hs`, `next`, `register`, `stats`)
never open it. The register's history is the trunk's, from its first commit (the newest 2,000 that changed it, where there are more).

The trunk is `[land] trunk`, else `main`. While your local copy of it only lags behind its upstream, `origin/main` is read instead: a
lane cut from there has changed what you changed, not all that your `main` has yet to take in. `hs lane` counts from the same place.

```sh
hs facts                                            # the tables, their columns, and the days they cover
hs facts refresh github nightly.yml --event schedule --runs 14
hs facts report                                     # the named questions
hs facts report failing-specs workflow=nightly.yml times=3 seconds=5
hs facts query 'select name, count(*) n from ci_job where conclusion = $c group by name' c=failure
```

## Red and slow, three nights running

```sh
hs facts refresh github nightly.yml --event schedule
hs repo nightly                              # confirmed, or cannot tell and why, with what each file proves now
hs facts report slow-reds workflow=nightly.yml runs=3 seconds=5     # the same rows alone
```

`unfinished` lists the commands of hs that never finished here: they hung, or someone stopped or killed them.

`item-ages` and `weekly-flow` are what `hs stats register` shows: each open item's day, or the latest day it can have been opened on (`how`: filed,
named by a commit, or numbered below one that was), and each week's openings and closings, null for a week the register's history does not reach.
`trunk-since` is what `hs news` shows where hs landed nothing: the commits on the trunk since a moment, the items they name, and those closed.

`failing-specs` counts how often a file failed. `slow-reds` asks something stricter: red, **and** its own time over the limit, in **each** of the
last three scheduled runs. The runs are chosen before their results are looked at, each by its latest attempt, on one branch. One green or quick night
rules a file out. A night with no results, or a time that is not known, makes it `cannot tell`, and the answer says which night and why.

## Ask any table

```sh
hs list items --where "state = open and pin.holds = 0" --ids | hs show -   # the same under a shorter name, ids out and ids in (hs list says the kinds)
hs facts item --where "state = open" --by epic                       # the flags of hs register, over any table
hs facts test_file --where "failed > 0 and at >= -7d" --by file      # spec files that failed in CI this week, by how often
hs facts receipt --where "status = failed" --fields at,capability --limit 5
hs facts item --where "component = landing and pri <= P1" --ids | hs register show -
```

- `--where` takes a selector, as `hs register --where` does, and it means the same: `=`, `!=`, `~` (contains), `<` to `>=`, `in (…)`, `and`,
  `or`, `not`. Letter case never matters, and the last part of a path is enough (`file = lamp.test.ts`).
  In a sentence it is not: `what = b` does not pick "a/b" (NS-1018).
- A time (`at`, or a name ending in `_at`) compares with a date (`2026-12-01`), an instant (`2026-12-01T17:00:00Z`, in any time zone) or an age
  (`-7d`, `-12h`, `-2w`). A date is that whole day in UTC: `at > 2026-12-01` begins the day after, and `at >= 2026-12-01` that morning.
- `--by F,F` counts by one field or more; `--fields F,F` picks columns; `--order F` sorts, and `--order -F` turns it round; `--limit N` cuts.
- Rows of tests, CI jobs and landings also carry when they happened, and tests and jobs their workflow, branch and commit.

### Step to another table

```sh
hs facts item --where "state = open and pin.holds = 0"                 # open items with a pin that does not hold
hs facts item --where "state = open and not pin (holds = 1)" --by pri  # with no pin that holds, by priority
hs facts item --where "needs.state = open"                             # waiting for another item
hs facts file --where "changed.how = M and spec.state = failed"        # specs you changed that failed
```

- `pin.holds = 0` is true of an item when **some** pin of it does not hold. `pin (holds = 0 and asks = limit)` asks both of the same pin;
  `pin.holds = 0 and pin.asks = limit` may be answered by two. `not pin (…)` says that there is none.
- A row of `pin` is one proof of one claim, and `holds`, `held_by` and `fault` are that proof's own (NS-1017). A claim holds where the least of its rows does:
  `select id, min(holds) from pin group by id`.
- Steps go on: `pin.spec.state = failed`. After the last one, any condition on that table's fields.
- `hs facts` lists the steps of each table after its columns (`→`), and a step that is not there is refused with those that are.
- `not pin (holds = 0)` is also true of what has no pin at all, and of a pin nobody has judged. For what is known to hold, ask `pin (holds = 1)`.
- `hs register --where` reads the register alone. Given a step, it names the `hs facts item` that answers it.

For sums, or columns of two tables side by side, write SQL: `hs facts query`. A question asked twice deserves a name: `[report.NAME]`, below.

## Where the code breaks, and what a gate costs

```sh
hs facts report hot-files          # code by the defects fixed in it, and how often it changes
hs facts report code-risk          # the same by component, with pins and tests for its size
hs facts report changes-together   # code files that keep changing in the same commits
hs facts report defect-life        # days from filed to closed, by component, and what is open past the median
hs facts report found-by           # how defects were found, by component, and at least what share got past our own checks
hs facts report stale-capabilities # capabilities whose code moved on while their pinned specs did not
hs facts report pins-kept-up       # capabilities whose items close faster than their pins grow, from the feature map at every commit
hs facts report gate-cost          # time per gate and check, and failures that passed again with the same inputs
hs facts report ratchets-moved     # the kept numbers this branch moves, tighter or looser
```

How a defect was found is a tag on its row: `hs register add --kind defect --found cold-trial …` writes `#found-cold-trial`, one of `gate`, `ci`,
`agent` (our own checks), `review`, `cold-trial`, `owner`, `issue`, `adopter` (past them). `said` counts those and `#review`; `from_words` counts older
rows whose text says it exactly ("issue #12", "cold trial", "(owner, …)"). Any other row is `not_said`. Older rows
say where a defect came from only when it came from outside, so the share is a floor (`past_checks_at_least_pct`, of all defects), not an estimate.

A defect counts as fixed by a commit whose subject starts with its id. Components are the modules of `[boundary.components]`, or of the
first boundary with edges; with `files = []` a boundary only names parts and judges no import.

## What happened to an item

```sh
hs facts report item id=NS-674             # filed, committed, landed, closed, its proofs' red runs in CI, and how it stands
hs facts report broken-items               # items whose proof is red in CI now: since when, at which commit, what landed since it was green
hs facts report item-times                 # items by the CI time of the specs that prove them, now and before
hs facts report numbers-moved item=NS-674  # the kept numbers its commits moved
```

- **Changes of state** (`item_event`) come from the register's history in git. Where the register comes through a
  [provider](providers.md), ask for them: `hs facts refresh register` runs the provider at the newest 50 trunk commits that touched its
  inputs, or, where two weeks have more than that, at the last one of each day of them (`--commits N` and `--days N` say which), in
  throwaway worktrees made as `[adopt] link` and `setup` say, and keeps what changed from one to the next. A commit is asked about
  once. A change is dated by the first commit read that shows it, and where that one stands for several, its subject is "one of 412
  commits since 24bc380d6". An item filed and closed between two readings appears closed.
- **Commits** (`item_commit`) are those on the trunk whose subject names an item, written like `NS-674`.
- **Files changed** (`file_change`) are every file each trunk commit touched. `added` and `removed` are known for code and tests; for documents,
  data and pictures they are empty, since counting those lines is nearly all the time a first read takes.
- **Numbers** (`number_event`) are every move of a number in a JSON file committed here: the files your ratchets keep, and any you name:

  A partial clone (`git clone --filter=blob:none`) leaves old versions of files out. No read fetches them: an answer that needs the
  register's history says how many versions are not here. `hs facts refresh register` fetches them, all at once, and gives up after two
  minutes if the remote does not answer.

  ```toml
  [facts]
  numbers = ["test/timings.json"]
  ```

- **Pins** (`pin_event`) are every change in how many pins a capability has in the authored feature map, from its first commit:
  `hs facts pin_event --where "capability = cli" --order at` is one capability's series.
- **Proofs** (`proves`) join an item to its specs: its own pin, or a pin whose claim, spec or test names it.

Only commits that are here are read. A partial clone (`--filter=blob:none`) knows the numbers of the versions it holds, and hs fetches no others.

## What GitHub said

Only `hs facts refresh github` calls the network itself. It needs `GITHUB_TOKEN` or `GH_TOKEN`, and it records completed runs that
are not here yet: their jobs, the steps that failed, and the JUnit reports in artifacts named like `junit…`, `test-results…`
or `test-report…`. GitHub deletes artifacts after some days, so what was recorded is kept under `<git dir>/haystack/mirror`.

`test_file.ms` is a file's time, and `timed` says how it is known: `suite` is the file's own, measured whole; `cases` is the sum of its cases, where
the report gives the file none; empty is not known (also for reports kept before 2026-12-23, unless the time can only be the file's own). A time not
given is empty, never 0. GitHub keeps reports by run, not by attempt: `earlier` is 1 for one made before the attempt it is listed with began.

Each refresh is a row of `ci_poll`: when, what it asked for, how many runs it was shown and added, and whether it got them all. So "last refreshed" is
when hs last looked, also when nothing was new.

An answer about CI ends with what it cannot see: runs that kept no test results, and runs that failed though every
published test passed. To see into those, have the failing job upload its report.

## What is so now

A question can also name the current state of this checkout, and join it to the history:

| Table | One row for each |
| --- | --- |
| `item` | register item, with its state (held where its initiative is), capability, components, stream, facet and epics; `names` holds the other items its text names |
| `capability` | capability of the atlas, with its section |
| `pin` | proof of a pin: the claim, what it asks, its spec and its test |
| `proves` | item and spec that proves it, with the pin and test between them |
| `ratchet` | ratchet, as last read; asking measures nothing |
| `spec` | spec that a pin names or `hs proofs` has recorded: proved, failed or must run, and why |
| `reads` | thing a recorded spec read: a `file`, or a `list` of names, whose path is then a GLOB pattern. On a large repository it is millions of pairs: name first what you ask about, and `cross join` this (`from changed c cross join reads r on r.path = c.path`) |
| `changed` | file that differs from the trunk, committed or not |
| `file` | committed file: code, test, doc or data, its component and its lines |
| `import` | import your boundaries read, with the modules at both ends |
| `moved` | kept number that differs from the trunk's |
| `note`, `lane`, `decision` | note, lane and decision record |
| `finding` | thing `hs lint` says now |
| `question` | question that needs a person's ruling, as `hs decide` lists them (without `--all`) |
| `doc` | document, with the items it names and its text: those `[facts] docs = ["guide/**"]` names, else `docs/design` and `docs/decisions`, else (where there is neither) every Markdown file but the register |
| `lease` | range of ids a lane holds, and how many it has used |
| `sprint` | sprint, with what it is for (`goal`), its days and its file |
| `sprint_item` | item a sprint planned, with its stream |
| `term` | word that an item, pin, document or file can be found by, with how many of its kind have it (`things`) and how many have any word (`kind_things`), and how much its own words weigh together (`norm`) |
| `measure` | watched number: its last reading, when and at which revision it was taken, and the one before |
| `boundary` | boundary as the files are now: whether it holds, what crosses it, files in no module, the largest knot and the most it may be |
| `held` | number checked in as a baseline or census, with whether a ratchet or boundary checks its file |
| `journey` | cold journey declared, and where its last runs stand |
| `store` | file hs declares under `<git-dir>/haystack`, with its kind and size, and each file there that no store declares (`class` = `other`); what `hs state` shows |

Whoever joins a relation needs more than its name. For those that hs's own [plans](#reports-that-feed-one-another) read, `hs facts --json` gives, under `relations`,
what one row is, its key, whose record it is, and how it says that it is incomplete. A table above is of this checkout; any other is
history, the same from every worktree of the clone.

**A project in a folder of a larger repository (NS-957).** A folder with its own `.haystack`, as `examples/orchard` here, keeps its records apart: receipts, readings,
kept passes, provider results and the command log are in `<git-dir>/haystack/within/FOLDER`, and neither project reads the other's. What belongs to the whole clone is
shared: lanes, landings, the notes log and what was fetched from GitHub. What such a folder recorded before this was with the larger project's records, and stays there.

```sh
hs facts report at-stake                            # the specs that read what you changed, and the pins they prove
hs facts report capability id=tokenizer             # its unclosed items, its pins, and what is known of each proof
hs facts report failing-pins workflow=nightly.yml   # pins whose spec keeps failing, with their capability's unclosed items
hs facts query "select id, what from item where pri = 'P1' and state = 'open'"
```

These tables are read from the register, the atlas, the ratchets and the records of [`hs proofs`](proofs.md) each time a question names
one, and are gone when it is answered. Nothing is kept, so nothing is out of date, and one lane never sees another's.
A [provider](providers.md) whose inputs changed runs first, as it does for `hs pins`; an agent's tool may not start one, so it
answers from the last accepted result and says at which revision that was. Where nothing was ever accepted, it answers from the
provider's last run and calls it provisional.

`hs repo at-stake` asks it for a person: what is changed, the specs that must run (an edit that leaves the code the same reaches none), what they
prove, and which changed files no recorded spec reads. `hs repo at-stake --ids | hs proofs run -` runs them.
Where that takes more than a minute, by the times kept, it says how long, and names `hs check --changed --within 60` to run first: the cheapest that fit, each recorded, so that the next answer is nearer (NS-1027).

`hs repo at-stake --within 60` says what to run first in the time you have. A changed spec is always one of them. Up to half of the 60 seconds goes to the
specs CI found red lately, those that failed most for what they cost first, whether or not your change is seen to reach them; the rest to the specs nearest
your changes by import, cheapest first, while their kept times fit. What CI found is what `hs facts refresh github ci.yml` has mirrored here. What is left is counted, and
is the gate's and CI's: this list proves nothing about it. `--ids` prints the names for your own test command:

```sh
bun test $(hs repo at-stake --within 60 --ids | sed 's|^|./|')
```

"By import" takes in a file whose path a spec writes in quotes, and a program: a spec that names `target/release/NAME` is reached by an edit to
the crate here that builds `NAME`, or to a crate here that it needs. `hs assess` and `hs check --changed` follow the same links.

On 91 red CI runs of a large repository (December 2026), each judged from the reds that ended before it began, the 60 seconds held a spec that failed in 57% of
them, against 31% by nearness alone; the whole of a red in 5%. So it warns early, and CI is still what says a change is good. Those reds are what the
builders' own checks had let through, so nearness did better than that before the push. How fast an old red fades made no difference to it.

The times come from the file `[assess] timings` names, or from `test/timings.json` where bun keeps one there. It is
what `bun test --timings=test/timings.json --update-timings` writes, or a JSON map of spec to seconds. A spec with no time is taken for a slow one, and one that `[assess.lanes]` sends to another lane is left out and counted.

The order is plain because nothing cleverer did better. Over 300 commits of Kyrie, each asked with its code files alone, 90 seconds of the nearest
specs held 45% of the specs changed in the same commit, and at least one of them in 75% of commits. Putting first the specs that had changed
together with those files before gave 37% and 66%; using that only among the equally near gave 43% and 74%. The imports were today's and the measure
favours no order over another in a way we know of, but a spec that changed along is not the same as one that would have failed.

### What is behind a failure

When a named test fails, `hs verify`, `hs check`, `hs land` and `hs landing run` end with the same block, `behind it` (NS-942):

```
  behind it
    bell.test.ts › the bell > rings
      proves   the bell is heard  (bell · D-1)
      touched  ef8ae74df 2026-12-28 make it louder
      before   failed 2 times, last on 2026-12-28 here
```

`touched` is the last three commits that changed the spec, as of the revision it failed at: what touched it, not what broke it. `before` counts the failures that CI's
results, the landings and this clone's own runs have on record; a run's failed tests are kept since v0.5.5, so an older failure may be missing. The failures
themselves are in the receipt, each as `failed` on its verdict: `rule`, `spec`, `test`, `revision`, `run` and `why`. Tests are named for bun's runner; of another one
only the pins are known. `hs facts report behind-failures` answers for any test: `tests=[{"spec": …, "test": …}]`.

The branches CI saw it fail on are named, the newest first. In a large repository's 130 red runs (December 2026), 48% of the failed tests had been red on
another branch in the 24 hours before, and 34 runs held nothing else. Whose fault it is this does not say: a joined branch fails for the commit it took in.

Where another branch is red on the same test and has some of the same commits that the trunk lacks, two more lines say so (NS-965):

```
      shared   red on batch-12 too (run 5193), which has 29 of the 37 commits here that the trunk lacks
      passes   on batch-13 (run 5201), which has the same 29 and 1 commit not here:
               0f3ab12cd The census counts a page once
```

Of several failed tests, those that no other branch shares come first, and the block ends with how many are shared, with which branches, and how many pass somewhere since.
The branch named is the one with the most of them, from the CI runs of the day before. `passes` is a later run that has them all; the commits it has and you lack
are where a mend would be, and it is not known to be among them. In the same 130 red runs 321 of 1,036 failed tests were shared like this; an earlier run with the
same commits had passed for 4 of them, and 97 passed elsewhere already, with 2 commits more at the median. Commits are matched by when they were written and
their subject, which a rebase keeps. A run whose commit was never fetched here cannot be compared, so `git fetch` first; hs does not.
`hs facts report test-runs` gives the runs.

Before it, a run that failed names the files of the repository that were changed while it ran (NS-1023): edited, edited and put back, moved, new or gone.
Such a red may be no fault of the code, so it is run again with nothing edited meanwhile. A command that writes files of the repository itself is named with them,
since hs cannot tell who wrote. It is asked only of a failure, of every command `.haystack` declares and of `hs check`.

### A run of CI, as it goes

`hs ci watch` follows the run of this commit and ends at its first failed job, with the tests that job's report names and what is behind each. In 40 red runs
of that repository the first job had failed at a median 4 minutes, and the run ended at 22. `--all` goes on to the end, `hs ci watch ID` takes any run, and
`hs ci watch ci.yml` the run of one workflow. It exits 0 only where the run ended green. Reports are found as `hs facts refresh github` finds them: JUnit XML
in an artifact named for it (`junit-…`, `test-results-…`), uploaded by the job whether or not its tests passed. The runs that have ended are recorded meanwhile.

### Reports that feed one another

`hs repo nightly` and `hs repo at-stake` are each a plan: named reports in order, where one takes a column of another's rows. Both end in
`proves-now`, the pins that some spec files prove here. What a report could not show stays with it: under `coverage` in `--json`, each line has
its `scope` (`history` or `checkout`), what it is `of`, whether something is `missing`, and what it `says`. A source that cannot be read is
named there; a source with nothing in it is not. A `[report.NAME]` of your own with the name of one of these takes its place in the plan, if it returns
the same columns.

`reads` knows only what `hs proofs run` and `hs check` have recorded, so `at-stake` says how many pinned specs it cannot speak for. `hs assess` and
`hs check --changed` judge those by their imports, so they name more specs than `at-stake` does until every one has a record. It is a
guide to what to run first, not a reason to skip a gate.

## What is run here

Each `hs` command adds one line to `<git dir>/haystack/invocations.ndjson`: its name, its verb, the names of its flags, whether the native
front door or TypeScript answered, how long it took and its exit code. It never holds an id, a search or anything else that was typed, and it never
leaves this clone. `hs facts report commands` adds the lines up, so what is made native next is chosen by where the time goes.
`HAYSTACK_TELEMETRY=off` and `--pure` write none.

The log is what people and agents ran. What a repository's own tasks and tests run in it is left out: a gate's `bun bin/hs register --json` or
a test that starts `hs` on this checkout. `hs` marks each command it starts from `.haystack`, and each spec it runs, with `HAYSTACK_TASK_OF`, the
git directory they belong to (this repository's `test/setup.ts` sets it too, for `bun test` run by hand), and `hs` run with it notes nothing in that
repository. So an `hs` that a task runs there is not counted even if a person asked for the task; the command that started the task is.

## Your own questions

```toml
[report.slow-landings]
description = "landings whose gate took over $minutes minutes"
sql = "select key, at, round(gate_ms / 60000, 1) minutes from landing where gate_ms > $minutes * 60000 order by at desc"
params = { minutes = 6 }
```

A question is one `SELECT`, asked read-only, and every `$name` in it needs a value. Agents, through MCP, can run named
reports but not write a query or refresh the mirror.
