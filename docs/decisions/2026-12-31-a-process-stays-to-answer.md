# A process stays to answer, and keeps what it has read

2026-12-31. Replaces [no tables are kept between calls](2026-12-30-no-tables-kept-between-calls.md), which named what would reopen it: an adopter who says that they wait.
The owner, for whom Kyrie is built, says that speed is part of what would make it worth switching.

## Decision

hs may keep a process that answers its reading commands from what it has read, for every working tree of one user. It looks at the disk before each answer. Every command still works without it. No new
command is answered by the native program while this is tried. The shape, the numbers it must meet and what would stop it are in [the design](../design/2026-12-31-a-process-that-stays.md).

## Why now, and not yesterday

- Yesterday's count was of our own commands, and rightly found little waiting. It could not count the questions nobody asks because hs is not at hand.
- The kept thing is in the memory of one process and not in files, so it ends with that process, and a new version never reads what an old one kept.
- The fault feared then is feared still: an old answer given as new. It is the first thing tested.
