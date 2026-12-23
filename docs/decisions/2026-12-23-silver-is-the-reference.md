# Silver is the reference, and first it has to be right

2026-12-23. We asked for an outside review of [silver first](../design/2026-12-23-silver-first-architecture.md) and got two documents: the
[medallion review](../design/2026-12-23-medallion-pipeline-review.md) and [what one silver answer promises](../design/2026-12-23-silver-read-contract.md).
They change our order of work. We had planned to move files into layers next. The review found that the database can give wrong answers, so that comes first.

## What we checked

Three of its four experiments were run again here, in a throwaway repository, with the same results. The fourth was read in the code, and gets its test with its repair.

| Gap | What happened | Item |
| --- | --- | --- |
| A log replaced by one of the same length and the same first 256 bytes | the warehouse kept the old value (1); a rebuild gave the new one (2) | NS-734 |
| Questions asked together | each opens the database again, so two can see different states; so can an answer and its caveats | NS-735 |
| `select 'ci_run' as label` | made a warehouse, and warned about CI it never read | NS-736 |
| A test file with no time in its report | recorded as 0 ms, the same as a measured zero, though its case took 6,000 ms | NS-737 |

The review also names two smaller ones: a refresh that finds nothing new leaves no trace, so CI facts look older than they are (NS-738); and a read
that may not start a provider calls every result "accepted", also one that never was (NS-739).

## Decided

1. **The database's tables define what hs may claim** about items, pins, ratchets, tests, CI and commits. The files stay the source it is rebuilt from. A
   faster way to an answer is welcome when it gives the same rows, the same gaps and the same order. This adds to
   [a warehouse of facts](2026-12-21-a-warehouse-of-facts.md); everyday reads still open no warehouse.
2. **Order:** bringing up to date equals rebuilding (NS-734); one reading for a whole batch, and tables found by what is read (NS-735, NS-736); times and
   refreshes keep how they were known (NS-737, NS-738, NS-739); then one report through all the layers (NS-740).
3. **That report is the Kyrie lead's question:** spec files that were red, and took over 5 s, in each of the last three nightly runs. A row is a spec file.
   "Over 5 s" is strictly more than 5,000 ms in each run. The runs are the last three scheduled ones, chosen before looking at their results, each
   by its latest completed attempt. The answer has three parts: confirmed, cannot tell, and runs with no results. The review's six fixtures are its tests.
   `failing-specs` stays: it answers how often, which is another question.
4. **The layer boundary starts with that report's files**, each in one layer: a report never collects, and its command never reads files, git or SQLite itself.

## Where we do it another way

- **The log cursor.** The review suggests file identity and writer generations. These logs are at most a few megabytes, so when a file has changed at all, hs
  checks everything it had read of it. No writer has to cooperate.
- **What a question reads.** The review suggests that reports declare their tables. We just found hand-written declarations that were wrong (NS-733), so hs
  asks SQLite which tables the compiled question opens. That covers named reports and typed SQL alike.

## Waits for someone who needs it

Moving all modules into layer folders, a language of views over reports, keeping current tables between commands, and filling tables from Rust (NS-673).
Parsing current state again costs about 30 ms a command on Kyrie, so none of these pays yet.

**2026-12-23, corrected.** Two reads of a person's day do open the warehouse, since only history can answer them: `hs stats register` (the age and
pace of the work, NS-745) and `hs repo` (its hotspots). Bare `hs`, `hs next`, `hs register`, `hs sprint` and plain `hs stats` still open none; a test
holds that for all but `hs sprint`.
