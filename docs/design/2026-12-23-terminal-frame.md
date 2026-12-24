# One frame for every report

2026-12-23. Accepted. The owner: "a tiny 'foundations' terminal design system to structure our reports in a
consistent/coherent way", where the parts of a report "should generally be things to dig into". It extends
[how hs output looks and reads](2026-12-11-output.md), which stays in force for colour and for how a failure reads.

## The problem, seen

48 commands were run and read side by side. They open in about ten ways (`needlestack · main @ …`, `HEALTH  needlestack`,
`Upkeep since …`, a bare table, nothing). `hs landing` printed one line, "(47 landed or retired hidden)", and not what it
was about. `hs next` put its reasons at column 115. Each report chose its own widths, and a word in one report
(`hotspots`) could be typed after the command while the word below it (`riskiest`) could not, and nothing said which.

## The frame

```text
[mark] NAME  what it is about
  one sentence, when there is one to say
  aspect     what is so
  aspect     what is so
             a line under it
  more       hs NAME its · other · reports   (or any word above)
  61ms
```

1. **NAME is the command's.** What is on the screen can be typed again. The repository comes next, then the rest (NS-844): `EPICS  needlestack · 11 epics`.
2. **A mark only when the report judges.** ✓ ✗ ? are verdicts. A report that only tells has none.
3. **Every aspect is a word you can type after the command.** `hs repo` shows `riskiest`, so `hs repo riskiest` answers.
   This is the navigation, and there is nothing else to learn. A command declares its words in `aspects`: a word it
   answers itself, or the command that does (`riskiest: "facts report code-risk"`). A test types every word shown.
4. **Nothing is cut.** At a terminal a long value wraps under its own column, between parts and not inside one. In a pipe
   it is one line, so `grep` and `cut` work and the same facts give the same bytes.
5. **The time is last, dim, at a terminal only**, in the unit that fits it: `840µs`, `61ms`, `1.24s`.
6. **An empty report is one line that says how to start.**

In colour, cyan means "you can type this": an id, or an aspect. Bold is a name or a command. Dim is an aside.

## What it is made of

`apps/haystack/src/frame.ts`. A report returns a `Frame` (data) and one function draws it. Commands do not pad,
wrap, paint or measure the terminal. `--json` is unchanged and is still what a program reads.

## What it does not cover

- **Listings of items** (`hs register`, `hs register show`): rows, printed the same by the native hs.
- **`hs next` in a pipe**: its lines are the steps and nothing else, at most four, as NS-491 promised scripts. At a
  terminal it has the frame.
- **Receipts** (`verify`, `gate`, `pins`, `ratchets`): the failure anatomy of 2026-12-11 stands.
- **Dry runs and writes**: they say what would change, and what to type to do it.

The reports not yet in the frame are listed by name in `frame.test.ts`. The list only gets shorter.
