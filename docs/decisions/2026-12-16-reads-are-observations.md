# Reads are observations: one snapshot per report, then native breadth

2026-12-16. Follows [native reads](2026-12-16-native-reads.md) the same day and reorders its later steps.

## What we learned

An architecture review profiled `d570ed5` and reproduced two things we did not know:

- **A read runs commands.** `hs stats --json` executed a provider (through the register census), a command pin and a measure (through mission targets). Each left its marker file and stats exited 0. The MCP server's read grant reaches the same code. (NS-605)
- **NS-595's provider route is slower than what it replaced on a large repository.** At 7,006 inputs it fell back on every run (177 ms against 59 ms), because Bun's memo and Rust print one mtime differently (`.9062` and `.9063`). It also called git twice and walked the input tree before deciding. (NS-606)

The profile also shows where the time goes in the first `stats --json` after an edit, about 340 ms in all. Mission and sprint take 125 ms, because the headline reruns the gate evaluator. The main stats calculation takes 120 ms, and JSON health takes 54 ms. Across one command the register is read 5 times, pin declarations are walked 5 times, the receipt ledger is replayed twice, and the readings log is parsed 21 times. Warm history costs 8 ms. Git and JSON encoding are not the problem. (NS-609)

## Decision

1. **Reads observe; they never collect.** Every read takes an observation policy: use an applicable recorded observation, inspect statically, or report `unknown` together with the command that refreshes it. Collectors run only from commands that are documented to run them (`verify`, `land`, `ratchets --update`, `measure`, `support`). A test fails if any report invokes a collector. This is the contract the Rust kernel and any future `hsd` must share, so it comes first.
2. **One request snapshot per report.** Stats, health and the mission headline share one request-scoped view of git facts, rows, declarations, history and evidence. The headline consumes recorded verdicts. Target: under 100 ms for the first status read after a tracked edit.
3. **Native breadth comes after the shared contract.** Provider repositories get no new native commands until NS-606 has landed and a 7,000-input case passes through the front door. Census and plain repositories continue in the order invocation counts show (NS-350).
4. **Freshness identity is an integer** (size, mtime in fixed integer units per platform, inode). Both languages share it under a version number, and no float comparison is ever treated as proof of freshness.
5. **Not yet: SQLite and `hsd`.** In-memory indexes beat a prepared SQLite query for register lookups at every size measured. SQLite is reconsidered only for evidence logs that grow across invocations, if replay still costs real time after the single-pass index. A daemon comes when a second client needs the same warm state.

## Order

NS-606 and NS-605 (P1, both before the S-12 release), then NS-609, NS-607 and NS-608, then NS-610 and NS-611, then NS-350's remaining breadth. Landing throughput (NS-612) is a separate track.

The warm kernel missing a newly created file that matches a register glob was reported, but we have not reproduced it here. It is filed only as a note until it is.
