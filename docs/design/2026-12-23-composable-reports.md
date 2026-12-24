# Reports that compose, over relations that say what they are

2026-12-23. Accepted. An outside review of the architecture gave the order: make silver's relations explicit, make gold's reports composable,
make porcelain depend on that interface, then make what is behind it fast. The owner asked for "a sprint or two" on internals and speed.
This says what is built, and what was measured first. It carries on from [what one silver answer promises](2026-12-23-silver-read-contract.md).

## What was found

- `hs repo nightly` asks two named reports, `slow-reds` and `proves-now`. The command casts the rows by hand, picks files out of them, writes
  the files as JSON for the second report, and merges what neither could show as lines of prose. Any other command would write that again.
- What an answer could not show is only prose. Nothing says which of the two reports a note belongs to, or whether it is about history or
  about this checkout.
- What a changed file reaches (`at-stake`) is a report with no command of its own. It joins the pins itself, as `proves-now` also does.
- The slow readers are slow for different reasons. On the largest adopter's copy, each run three times or more on a quiet machine:

| Command | Whole | Where the time goes |
| --- | --- | --- |
| `attention` | 0.67 s | 0.41 s in git, one process after another |
| `facts report at-stake` | 0.71 s | judging each spec's record 0.22 s, the query 0.17 s, git 0.15 s, one JSON file 0.08 s |
| `context ITEM` | 0.67 s | queries 0.19 s, filling tables 0.13 s, git 0.13 s |

So no one table kept, and no one reader in Rust, would halve them all.

## What is built

1. **A relation says what it is.** For each relation the two workflows read: what one row is, its key, where it comes from, whether it is of
   *history* (the same from any worktree at any commit) or of *this checkout*, and how it tells that it is incomplete. A test fills each
   and refuses a repeated key.
2. **A report says what it returns.** Its columns and their types are declared beside its SQL, and a test holds each to its query. A command's
   row type comes from that and is not written again.
3. **A plan is reports in order.** A step may take a column of an earlier step's rows, with a filter. Steps are data, not code. The whole plan is
   answered by one reader, from one state of the file, and a step with nothing to ask about is not asked.
4. **What a step could not show stays with the step**, as `{scope, of, missing, says}`: history or this
   checkout, whose record, whether something is absent, and the words. An absent source and a
   source with nothing in it are different, and stay so through the plan.
5. **Two commands stand on it.** `hs repo nightly` is converted with no change in what it says. `hs repo at-stake` is new: what my edits reach,
   and what to run. Its second step is `proves-now`, the same report nightly uses.
6. **A view cannot go round it.** Views are given a function that answers a plan, and nothing else. hs's own boundary check has a module for
   them that may import only the interface's types, and each view's test draws it with that function alone.

It is an interface inside hs. There is no plan language for users: `hs facts` with SQL remains the way to ask a new question.

## How it is judged

- Two worktrees at one commit with different edits to a pin give the same nightly rows, and each its own "proves now".
- A provider that cannot be read and a provider with no pins give different answers, through both plans.
- With one night's results removed, nightly in words and in `--json` name the same missing run.
- `--json` and the words come from one result.

## Then speed, one relation at a time

For each candidate: a fresh process, a second read, and the first read after an edit, each with its rows, order and coverage held equal to what
the present reader gives. A relation is kept on disk or read in Rust only when that table says it wins the whole command, not its own part.
The aim is that `attention`, `at-stake` and `context` each take under 0.35 s on that copy; today each takes about 0.7 s.
