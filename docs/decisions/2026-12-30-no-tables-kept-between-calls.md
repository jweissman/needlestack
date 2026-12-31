# No tables are kept between calls

**Replaced on 2026-12-31 by [a process stays to answer](2026-12-31-a-process-stays-to-answer.md).**

2026-12-30. Settles what [core verbs](../design/2026-12-30-core-verbs.md) left open in its step 2, and S-52 might have built. [The decision of 29 December](2026-12-29-rust-does-not-fill-current-state-tables.md) stands.

## Decision

The tables of what is so now are made afresh by each command, as they are. No store of them, or of whole answers, is built.

## Why

NS-1038 showed that hs can tell in 12 to 16 ms whether a kept answer is still good. It did not ask whether anybody waits. The log of commands on this machine, 22 to 30 December, says who does:

| | Runs | Time |
| --- | ---: | ---: |
| every command that answers in under 2 s on average | 10,495 | 43 min |
| those that run the suite or a gate (`run`, `land`, `landing run`, `ratchets --update`, `gate`) | 694 | 2,043 min |

A run that starts another is in the log twice, so the second line may count some minutes again; it would have to be 40 times too high to change this.

- **The question asked most was not asked by people.** 1,538 of the 1,555 runs of `hs readiness --short` fell within three hours of 24 December, a loop. The decision of 29 December took them for demand.
- **The price is a new kind of fault**: an old answer given as new. What it would buy is about 5 minutes a day over all readers, if every read were free.
- **The adopter's builders** use hs through a job in CI. What waits there is a checkout, not a question.

## What would reopen it

People or programs that ask one question often enough to wait for it: 5 minutes a day in one command that only reads, or an adopter who says so. A caller that asks many at once has `hs kernel` and the MCP server, which stay.
