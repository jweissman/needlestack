# A process that stays, and a product that can be seen

Status: accepted, 2026-12-31. The owner asked for both after [the marathon's retro](2026-12-31-marathon-retro.md): what hs can do made much clearer and easier to reach, and speed good enough to switch for:
"warm, server-backed, consistent across many working trees and regardless of where you invoke it". Kyrie takes the upgrade (pull request 107), and has been asked whether its inner loop could use hs.

## What was measured

On Kyrie's clone (6,311 items), a quiet machine, the middle of six or more, in ms. A throwaway server ran the real commands; the answers were the same as today's.

| | today | process kept | and what it read kept |
| --- | ---: | ---: | ---: |
| `hs show ID` | 146 | 73 | 36 |
| `hs list items --where …` | 188 | 138 | 59 |
| `hs next --short` | 118 | 64 | 34 |
| `hs sprint` | 55 | 28 | 4 |
| `hs repo at-stake` | 320 | 893 | 106 |
| `hs context ID` | 340 | 288 | 202 |
| `hs info WORD` | 470 | 351 | 206 |

(`at-stake` was 938 in the first round and 320 in the second: the two columns to compare are the first and the last.)

- **A warm process alone gives little.** What it has read has to be kept. The last column is a ceiling: nothing in it looked whether a file had changed.
- **`context` and `info` make their SQL tables anew each time**, so those have to be kept too. `hs kernel`, which keeps its model and looks at the files each time, answers for an item in 8 ms.
- **The way Kyrie installs hs has no native program.** Installed so, `show` takes 200 ms. A client of ten lines of Bun, asking the server, takes 44, and one in Rust 32. So the client is Bun first.
- **File events are not enough.** None of 2,040 was lost, but each came some 50 ms after the write. An agent that writes and asks at once would be told what was so before.

## What is built

1. **One process for each user and version of hs**, for every repository and working tree. It listens on a socket only that user can open, and ends when it has not been asked for a while.
2. **`hs` asks it, and does the work itself where it cannot**: no process, another version, CI, a command that writes or runs something, a word it does not know. An answer never waits for the process to start.
3. **It looks before it answers.** What an answer was read from is compared with the disk at the time of asking; events only say where to look first. An old answer given as new is the one fault this must not have.
4. **Working trees share what they have in common**, by content and not by path: twenty lanes of one repository read a register once.
5. **The place does not matter**: any folder of a repository, any working tree of it, a link to it. The same question has the same answer.

**Done when**, on Kyrie's clone and installed as they install it: `show`, `next`, `sprint` and `list` under 50 ms, `context`, `info` and `at-stake` under 100; every reading command says the same with the
process and without; and each case of the table in [core verbs](2026-12-30-core-verbs.md) (an edit of the same size, a time put back, a new file two folders down, a commit of no file, another worktree) is seen on the next question.

**Stopped if** looking costs so much that `show` cannot come under 50 ms, or an old answer is given as new and its cause is not one that a test can hold.

**As it stands on 31 December, after a day**, on Kyrie by their way of installing: `show`, `next`, `sprint` and `atlas` 29 to 40 ms; `list`, `readiness`, `defects` and `info` 83 to 102; `context` 159, which is not there
yet (NS-1089). It holds 90 to 130 MB after many questions, and 311 at the most while it worked. The 440 MB first written of it (NS-1087) was what `ps` says, which on a Mac counts what was given back; `footprint` says what is held.

**The native program** answers no new command meanwhile. If the process meets the numbers above, the rules need to stand in one language only, and that program can go or become the client. That is decided then.

## A product that can be seen

`hs help` is 328 lines. The first screen names twenty commands and says what none of them is for. So:

1. **`hs help` is one screen**: what you may want to know or do, in your words, and what to type. Every command stays under `hs help all`.
2. **One page of a builder's day in Kyrie**: each thing they do now with a script or a search, beside the one question of hs that does it, with its time; and what hs is no use for.
3. **Then it is tried**: somebody building Kyrie works a day with it, and what stopped them is the next work.

## At work for one, it leaves the others to themselves

It answers one question at a time. Six commands at once took 600 to 710 ms when they queued for it, and 300 to 350 ms when each did its own work; and while it read a repository for the first time, all waited for 4 to 6 seconds. So it says by a first byte that it has taken a question (1.7 ms in the median and 5 at most, of 600), and leaves any that come while it is at work. Without that byte within 50 ms, or without an answer a second after it, the command does its own work. Six at once then take 154 to 160 ms, and 147 to 160 alone.
