# A warehouse of facts: SQLite for what happened, memory for what is

2026-12-21. Reopens point 5 of [reads are observations](2026-12-16-reads-are-observations.md) ("not yet: SQLite").
The owner and Kyrie's developer asked whether silver should be a real database: facts about the repository kept
together, reports answered from them quickly, and GitHub mirrored so CI can be followed over time.

## What we measured

On this Mac, 2026-12-21, two or three runs each, against Kyrie at `12e5bf90f` in a fresh clone, and its scheduled nightlies of 15 to 21 December.

**A database is cheap and answers new questions.**

| | |
| --- | ---: |
| Open SQLite in Bun and run one query | 1.5 ms |
| Load 7 nightlies of JUnit (68,991 test results, 27 MB of XML) | 191 ms, a 14 MB file |
| Failed or slow specs across those nights | 5 to 16 ms |

One query asked which spec files' fastest night since 17 December is over five times their slowest night before it.
It returned one row in 5 ms: `test/small/casting-audit.test.ts`, 0.9 to 2.1 s before, 15 to 17 s every night since.
Another found seven specs that Kyrie's kept timings call quick (under 2 s) and that took over 5 s on each of the
last three nights. No single run can show either.

**An index alone does not make `check:fast` fast.** With no file changed it takes 7.5 s, or 3.5 s once Kyrie's on-disk
parse cache is full. Its parts run at once, so it lasts as long as the longest:

| Part | parse cache cold | full |
| --- | ---: | ---: |
| ultrafast specs, 189 files, alone | 6.8 s | |
| ultrafast specs, inside `check:fast` | 7.4 to 7.6 s | 3.3 to 3.4 s |
| typecheck, inside `check:fast` | 2.9 to 3.5 s | 3.1 s |
| Kyrie's own haystack verify, alone | | 0.27 s |
| lint, one edited file, first run then repeated | 4.3 s, then 0.6 s | |

With the cache cold, one file, `casting-audit`, takes 5.4 s of the 6.8. The rest of the suite takes 1.7 s: the 52 files that
read the repository (layers, registers, feature files, words) take 1.7 s run by themselves, and the 136 plain unit
files 0.6 to 0.7 s. The split is a text match on each spec's source, so it is approximate.

`casting-audit` is in the fast suite because its kept time, 92 ms, is stale. Running the suite does not fill the cache
for it: from an empty cache, a second run took as long as the first (7.0 s both times). Running the audit as a script did.
That is Kyrie's to fix, and it is worth more to a cold checkout than any index. What a warehouse adds is noticing it, and
then not rerunning the repository checks whose inputs did not change.

**Most changes touch few specs.** Of the last 150 commits, 79 changed code. The median one reaches 9% of the
ultrafast specs through imports, and the 90th percentile reaches 70%. But 80 of the 189 can read files at run time,
which imports do not show.

**Verifying pins is mostly a lookup.** `bun scripts/features.ts run` starts one `bun test` per spec, one after another, to
learn whether each met scenario passes. The same question was put to the last scheduled nightly's results, matched by
Kyrie's own rules:

| | |
| --- | ---: |
| `features.ts run testing`, 15 scenarios | 13.3 s |
| `features.ts run rows`, 93 scenarios | 22.5 s |
| all 1,688 met pins, joined live in SQLite | 3 ms |
| all 1,688, from kept verdicts | 0.15 ms |

It found 1,614 passing and 74 with no result, mostly adventure and browser specs whose reports are not published or are named
differently. Whether an old pass still counts is the hard part. By imports alone, 66 of the 1,614 were unchanged since that
nightly (223 commits), and 1,604 since ten commits back.

**The earlier finding stands.** For looking up a register item, an in-memory index beat SQLite at every size measured.
That is a question about what is true now. These are questions about what happened.

## Decision

1. **One warehouse, for history and joins.** `<git common dir>/haystack/facts.db`, through `bun:sqlite`. Every row
   carries its source, its revision where it has one, and the time it was observed.
2. **It is a projection, never an authority.** The append-only stores and the repository's files are the source. It is
   brought up to date from what was appended, rebuilt when its schema changes, and always safe to delete.
   `receipts.ndjson` is trimmed to its last 500 lines today; the source must stop losing history the warehouse needs.
3. **Everyday reads do not open it.** Bare `hs`, `next`, `register` and `stats` keep their in-memory facts and native
   path. No SQLite in hsr yet.
4. **GitHub is mirrored by one collector.** Runs, jobs with their conclusions, test reports and pull requests are
   recorded as point-in-time observations in append-only files, then projected. The mirror is a source because GitHub
   deletes artifacts (Kyrie's after 14 days). Only the named refresh command calls the network. Two lessons from the
   prototype are requirements:
   - keep each file's own time: `casting-audit` spends its time loading, so the sum of its cases reads as zero;
   - keep job conclusions: all seven nights were red, four of them with every published test report green. Browser,
     quantity and quality jobs failed without publishing one. An answer must name the runs it has no report for.
5. **Questions are named reports.** `[report.NAME]` holds a query and its parameters. `hs facts query` takes ad hoc SQL
   from a person, on a read-only connection with `ATTACH` and extensions refused. MCP callers may run named reports
   only.
6. **A proof is looked up before it is run, and the answer says which kind it is.**
   - *Last known*: the pin's latest recorded result, with its revision and age. Always available, never a gate.
   - *Proved here*: a pass recorded with the same digest of everything the spec read. This may stand in for a run.

   What a spec read is its import closure, the runner settings, and the repository files it opened while running, which the
   recorder observes. A spec whose reads were not recorded, or that starts another process, always runs. (The first
   draft asked specs to declare their inputs; 573 of Kyrie's 672 pin-proving specs can read files at run time, so that
   would have saved almost nothing.) Results are recorded from every run, local and CI, not only the nightly. It starts in
   predict mode: everything runs, and any spec it would have skipped that failed is reported. Skipping is offered only
   after a window with none. CI always runs everything.
7. **Commands declare their family.** Each command names the noun it belongs to, its opposite and its neighbours; help
   is grouped from that. Listings print bare ids and commands that take ids read them from stdin, so they compose.
   This extends the [vocabulary](../design/2026-12-11-vocabulary.md) and renames nothing without a quiet alias.
8. **Bound startup directly, and keep the line bound.** Lines stand in for startup time, so startup gets its own
   measure. The `source_lines` bound, which the owner offered to drop, rises once from 29,000 to 30,200 for this
   work. It rises when the warehouse lands, not before.

## What would change this

- If bringing the warehouse up to date costs more than 50 ms after an ordinary command's worth of new rows, the
  projection is wrong and is fixed before anything depends on it.
- If predict mode finds one spec that would have been skipped and failed, skipping stays off until the input it missed
  is recorded.
- A daemon (`hsd`) stays out, for the reason given on 16 December.

## What it costs

About 1,200 lines, one more store to migrate, and a mirror that grows: Kyrie's nightly is about 4 MB of XML before
compression. The mirror needs a retention window.

## Measured afterwards: current state is not kept (NS-665, 2026-12-21)

NS-665 asked whether the parsed register, pins, ratchets and declared test names should be kept too, so that each process
need not parse them again. It was to be dropped if it did not win on a provider-backed repository. On Kyrie at 12e5bf90f,
with warm file caches:

| What | Time |
| --- | --- |
| Kyrie's `scripts/haystack.ts verify` as it is | 217-265 ms, about 145 ms of it parsing feature files and spec names |
| the same, with its feature files parsed once in the process | 145-149 ms |
| pin rows from a kept SQLite copy, after a stat of all 1,021 files | 11-12 ms |
| hs `lint`, `ratchets`, `pins` | 330-510 ms once warm |
| of which hs reads files and parses JSON | 11-32 ms |
| of which hs waits for git | 150-280 ms, mostly one or two `git status` at about 105 ms each |

A kept copy is much faster than parsing, but parsing is not where hs spends its time: it could save hs about 30 ms a
command. So hs does not keep current state, and point 3 stands. Two better changes came out of it: hs asks git for the
status once in a command that only reads (NS-666), and a repository's own script can parse its files once per process.
A test runner that isolates each file parses again in each, and that is where a kept copy could still pay; it would be the
repository's own.

## Measured before building: what a spec reads can be recorded (NS-661, 2026-12-21)

A preload that wraps `node:fs`, `node:fs/promises`, `node:child_process`, `Bun.file`, `Bun.spawn`, `Bun.$` and `Bun.Glob` was
tried on 46 of the 415 Kyrie pin specs that run in under 3 s (every ninth, at 12e5bf90f):

- All 167 tests passed with it and without it, in 3.9 s each time. No spec in the sample started a process.
- It records what was read, what was listed and what was looked for and not there. `require("fs")` needs its own patch.
- **It must run isolated.** In a shared worker one spec's cached read hides the next one's, so `check:fast` and `test:small`,
  which share workers, can use records but cannot make them.
- Not seen by it: `bun:sqlite`, `bun:ffi`, workers and the network. A spec whose imports reach one of those always runs.

Against each of Kyrie's last 60 commits, taken alone: 45 needed none of the sampled specs, and 13 needed nearly all. Those 13
are exactly the commits that touch the 1,267 modules Kyrie's test preload boots for every spec. With the preload left out
of the count, no commit needed all and the 90th percentile was 70%. Leaving it out would be unsound; a smaller preload is
the repository's own choice. So the saving is large for commits to words, data and tools, and none for engine commits.

## Reopened: current state belongs in the warehouse, for its questions (NS-669, 2026-12-21)

Closing NS-665 measured how long hs spends parsing. It did not test the Kyrie lead's hunch: that builders lose time because
answers about the register, CI, features, pins and ratchets mean scanning miles of markdown. So Kyrie's current state at
12e5bf90f was loaded into a scratch database (4,192 items, 1,688 pins, 322 capabilities, 751 ratchets, 2,548 specs) and
asked nine questions a builder might ask, beside Kyrie's own commands:

- **Scanning is not the machine's cost.** Kyrie's readers parse the register, feature files and capability map in 92 ms.
- **Simple questions already have a command**, at 170-410 ms, against 1-3 ms for the query (starting a process, about 0.1 s,
  is not in the query's time). Some answers are far longer than the question: open P0 and P1 defects are 22 KB as a query and
  207 KB from the command, which has no priority filter; one capability's open items and pins, 37 KB against 95 KB.
- **Questions that join have no command at all**: four of the nine. Which pins does this spec prove; which specs read the file I
  edited; which pins are then at stake (6, in 1 ms); which capabilities have open P1s and a pinned spec that failed in two nightlies.

So the hunch is wrong about the scanning and right about the missing uniform way to ask. How much time it saves a builder is not measured:
that needs a builder's own sessions. Decided: the warehouse gains current-state tables (item, capability, pin, ratchet, spec, and
what each recorded spec read), filled from the readers and providers hs has, each row naming its source and revision, and brought up
to date before a question is answered. Named reports are the interface and SQL the plumbing beneath. Point 2 holds: files stay
the authority. Point 3 holds: everyday reads do not move onto it for speed, since parsing is 11-32 ms of them; a command moves only
where a query replaces code.

**As built (NS-669).** The current-state tables are not kept in `facts.db`. Lanes share that file and each has its own register and
atlas, so a kept copy would need a checkout in every key and a check that it is current. They are filled in memory, on the question's own
connection, only when it names them. Filling the largest, 110,000 recorded reads of Kyrie's specs, takes about 0.1 s. A row does not carry its
revision: the whole answer is of one checkout, and says which.

## The line bound is raised; its purpose is the layering (the owner, 2026-12-21)

The `source_lines` bound goes from 30,200 to 35,000, which replaces the figure in point 8. The owner's reason for a bound was never the count: it was to
keep the TypeScript small enough that the fast work is written beneath it, in Rust and SQL, and TypeScript scripts high-level calls across
that layer. A count does not measure this. So new work asks first whether its core is a query or a native read; the bound stays only as a
far fence; and startup (NS-664) and `read_times` hold the speed itself.

**2026-12-23.** 37,000, from a reading of 35,291 at the S-30 close. The release was the first thing to say that the bound was crossed, two landings after it
was; a landing should say so (NS-762).
