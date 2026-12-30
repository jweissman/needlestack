# A report is brief

2026-12-23. Accepted. The owner, of `hs health`: "this should be a brief report; just print defects/features/debt", and "maybe time for another
aesthetic pass through the command corpus". It adds to [one frame for every report](2026-12-23-terminal-frame.md), which says how a report is
drawn. This says how much it may say.

## The problem, measured

Every command that only reads was run here and on the largest adopter's copy, and its lines, words and widest line counted.

| Command | There | What a reader wanted |
| --- | --- | --- |
| `punchlist` | 479 lines, 10,064 words | the few to do first, and how many there are |
| `atlas` | 385 lines, 4,249 words | the sections, and where the open work is |
| `state` | 29 lines, 418 words | what may be deleted |
| `attention` | 24 lines, 230 words, five headings | what needs me |
| `stats` | one line of 544 characters | where things stand |

`hs health` had 20 lines. Two of them told how its number was made ("an indicator from 4 of 4 parts, for this repository over time and not
against another"), and one word on it ("weighs most") meant nothing without its page.

## The rules

1. **One screen, at any size of repository.** With no words after it, a report is at most 16 lines and 160 words. A list shows its first few,
   says how many more, and names what prints them all. `--all`, `--json`, `--ids` and a word are not bounded.
2. **The answer, then nothing about the answer.** How a number is made, what it leaves out and what a term means are on the page a word opens, or
   in `hs help`. The front page has no caveat unless it changes what the reader should do.
3. **A part with nothing to say is left out**, or says so in two words. Zeros are shown only where zero is the news ("none open").
4. **A number says what it counts, in plain words**, on its own line. Not "pressure 0" and not "0/1".
5. **A title is not repeated.** An item is its id, its priority and the first clause of its text, cut at a word to one line.
6. **`--short` is one line, for a prompt or a status bar**: the one number and the counts, with an icon each. `readiness`, `stats`, `sprint`,
   `mission`, `next` and `atlas` have it.
7. **Icons are for counts read at a glance**, one for each row, all rows or none. They are the same everywhere: 🐞 defects, ✨ features, 🧱 debt,
   🧭 capabilities.

8. **One form** (NS-944, 29 December). A page opens with its title in capitals and prints nothing before it; what is merely worth knowing stands under
   the answer. How to go on stands on the line `more`. `hs assess` ends with the command to run, and `hs next` is itself a list of commands: neither has that line.
   `hs context ITEM` prints the item whole however long it is, since whoever starts on it needs all of it: it alone may pass one screen.

Two tests hold it. One runs every reading command on a repository of an adopter's size and counts its lines and words; a command over the
bound is named, with its count, in a list that only gets shorter. The other holds each `--short` to one line of at most 80 columns.

## What does not change

`--json`, `--ids`, exit codes, and what a pipe gets from `hs next` and `hs register`. A report that a script reads is a report with `--json`.
What is taken off a front page moves to the page its word opens; nothing is dropped without saying where it went.

## The number, large

The owner liked one part of `hs health`: the score in large digits, with its word and the last readings beside it. It heads `hs readiness` at a
terminal, over the share of capabilities that are ready, never over a blended score. The words and their bands are the old ones; the old readings are
not carried over, since they measured something else. A pipe keeps the one-line title.
