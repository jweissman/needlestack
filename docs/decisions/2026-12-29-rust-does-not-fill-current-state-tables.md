# Rust does not fill the current-state tables

2026-12-29. Settles NS-673, open since 22 December: "Rust fills the warehouse's current-state tables for the questions people really ask, chosen by
`hs facts report commands` after a week of counts". [Questions across tables](2026-12-28-questions-across-tables.md) kept it only for the case that the
measurements still ask for it.

## Decision

Rust does not fill the current-state tables. TypeScript goes on doing so.

## Why

One CPU profile of each question, the second time it is asked, on this Mac. "Around the tables" is all that `current.ts` does or waits on the processor for: the
register, the providers' results and the files. "Filling" is what Rust would take over.

| Question | In all | Around the tables | Filling |
| --- | ---: | ---: | ---: |
| `hs readiness --short`, here | 134 ms | 35 ms | 1 ms |
| `hs context`, here | 145 ms | 38 ms | 4 ms |
| `hs facts report at-stake`, here | 87 ms | 47 ms | 3 ms |
| `hs repo`, here | 156 ms | 16 ms | 3 ms |
| `hs context`, a full clone of Kyrie | 406 ms | 149 ms | 20 ms |
| `hs repo`, there | 315 ms | 43 ms | 15 ms |
| `hs facts report code-risk`, there | 193 ms | 45 ms | 15 ms |

- **The counts say the same.** From 22 to 29 December, on six days with use, the question asked most was `hs readiness`: 1,800 times, 554 s. Filled in no time
  at all, its tables would have given back about 2 s of that, and with everything around them free, about a minute.
- **Lint, pins, next, show and stats** read none of these tables as they are asked here.
- **It would cost a second reader** of the register, the providers and git's index, which must agree with the first on every row.
- **The goals hold without it**: no report takes 500 ms on that clone (NS-943).

## What would reopen it

A question people ask daily that spends 50 ms or more in `fillTables`, as a CPU profile shows it.
