# The native program becomes the client

2026-12-31. Settles what [the design of the process that stays](../design/2026-12-31-a-process-that-stays.md) left open: what becomes of `hsr` when the process answers fast enough.

## Decision

`hsr` ends as a small client that asks the process that stays, and falls back to the TypeScript hs. The rules of hs then stand in one language. The way there, in this order:

1. The native program asks the process first (NS-1095). What it answers itself today, it goes on answering where no process is there.
2. When `show`, `next`, `sprint`, `stats` and `defects list` each take under 50 ms that way (the median, on our repository and on Kyrie's clone, on a quiet machine), and one release has shipped with it and no wrong
   answer is known, the native reports are removed one at a time.
3. Until a report is removed, `repo:parity` in the landing gate holds the two alike. No new rule is written in Rust.

It is looked at again when 1 has landed, and not by a date.

## Why

Measured on 31 December on our repository, medians in ms:

| | hs, asking the process | hs alone |
| --- | --- | --- |
| `show NS-1089` | 63 | 116 |
| `next` | 113 | 132 |
| `sprint` | 44 | 67 |
| `stats` | 50 | 70 |
| `context FILE` | 129 | 183 |

An empty bun program takes 34 of those; an empty native one takes 11. So most of a fast answer is the start of bun, which a native client does not pay, and no more SQL or Rust rules would take it away. The native program
alone answers `show` in 31 and `sprint` in 28, for the price of every rule written twice: a change of this week that says how a kind is read had to be made in both, and compared over 2,629 cases.

The machine was not quite idle (a load of 8 on it), so step 2 measures again.

## What it does not change

`next` and `context` are over 50 ms for their own work, not for the start: NS-1089 stays.

## What would reopen it

A native client that asks the process and is not under 50 ms for `show`; or a place where hs has to answer at once and no process may stay, as in CI.
