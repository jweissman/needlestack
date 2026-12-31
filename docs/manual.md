# The manual: how to do each everyday thing with hs

One section for each thing you may want to do. Each stands alone: find yours, type what it says. What a word means is in [the ideas](ontology.md) (or `hs help pin`), and every flag is in
[the reference](haystack/commands.md) (or `hs help COMMAND`).

This page is run as a test, on the repository that [Getting started](getting-started.md) leaves. `…` stands for what differs with you.

**[Your list](#your-list)** · **[Your promises](#your-promises)** · **[Numbers that may not get worse](#numbers-that-may-not-get-worse)** · **[Decisions](#decisions)** ·
**[Changes and landing](#changes-and-landing)** · **[An agent beside you](#an-agent-beside-you)** · **[When hs says no](#when-hs-says-no)**

## Which writes happen at once

`hs bug`, `hs feature` and `hs note` write at once, and say how to take it back. `hs lane add`, `hs lane remove` and `hs land` do what they say, too. Everything else that would change your files shows you what it would do, until you add `--apply`.

## Your list

### Write down what is wrong, or wanted

```console
$ hs bug "Zero coats still asks for a tin"
✓ T-4 filed: P2 defect in TODO.md
  take it back: delete its line in TODO.md
```

In a checklist a line is a wish (a feature) unless it says otherwise, so a defect is marked with a tag: `#defect`, or `#bug`. `--pri P1` says it matters more, from P0 (stop everything) to P3. `hs note "…"` keeps a thought you do not want to sort yet, and `hs notes` shows them.

### See what is open, and what to do next

```console
$ hs register --state open
T-3 … Say the price
T-4 … Zero coats still asks for a tin
2 items
$ hs next
  learn   hs show T-4 … the next piece of work: Zero coats still asks for a tin
```

`hs next` gives the few things that need you, the most pressing first, each with what to type.

### Look at one of them, or at anything else

```console
$ hs show T-1
T-1 … Windows are painted over: take them off the wall
source: TODO.md:3 (To do)
read: state closed
…
```

`hs show` takes any name hs prints: an item, a file, a lane, a decision, a part of the product, a word.

### Change one

```console
$ hs set T-4 --pri P1
dry run: set T-4 pri P2 → P1
  TODO.md:6 (section "To do")
  - - [ ] T-4 Zero coats still asks for a tin #defect P2
  + - [ ] T-4 Zero coats still asks for a tin #defect P1
re-run with --apply
$ hs set T-4 --pri P1 --apply
set T-4 pri P2 → P1
```

It is your file: you may as well edit it by hand. hs reads it again each time.

### Know what you need before you begin

```console
$ hs context src/litres.ts
CONTEXT  src/litres.ts
  file         src/litres.ts  code · 1 lines
  imported by  test/litres.test.ts
  spec         test/litres.test.ts  reads it; proves: two coats take twice the paint
  changed for  T-1  …
…
```

For a file: the tests that read it, what they prove, and the items it was changed for. For an item: the files it is likely to touch.

## Your promises

### Tie a claim to its test

Under a part of the product in `docs/atlas.md`, write the claim, the file, and the test by its name:

```md docs/atlas.md +
  - pin: windows are not painted → test/litres.test.ts › windows are not painted (T-1)
```

### Ask whether they still hold

| To ask | Type | It takes |
| --- | --- | --- |
| is each promised test still there, and no number worse? | `hs verify` | a moment: it runs no test |
| do those tests pass? | `hs check` | as long as they do |
| and only what my change can reach? | `hs check --changed` | less |

```console
$ hs check
✓ CHECK  paint
  verify   ✓ holds: register · pins
  promises ✓ 2 of 2 proved · in 1 capability
…
```

### See what the product does, and how well it is held

`hs atlas` is the map, and `hs readiness` says which parts are ready. `hs show amount` opens one part.

## Numbers that may not get worse

Type errors, lint warnings, the length of a file: anything a command can print as a number can be held where it is, and only improve. That is a **ratchet**.

```console
$ hs ratchets add litres_lines --command "wc -l < src/litres.ts" --compare nonincreasing --apply
add ratchet litres_lines to .haystack; then …
$ hs ratchets litres_lines --update
litres_lines: none → 1
```

From here `hs verify` fails if it rises:

```console
$ echo "// one line more" >> src/litres.ts; hs verify
✗ verify: 1 thing no longer holds

  ✗ litres_lines rose 1 → 2, and may only fall  (ratchet litres_lines)
…
$ git checkout -q src/litres.ts; hs verify
✓ verify passed …
```

When a rise is right, record the new number with `hs ratchets litres_lines --update` and say why in the commit.

## Decisions

```console
$ hs decide "Windows are measured by eye" --because "nobody has a ladder" --apply
✓ decided, and written down in docs/decisions/…
…
```

`hs decide` alone lists the questions that wait for somebody. Name an item in the words of a ruling, and `hs show` finds the one from the other.

## Changes and landing

```sh
git add -A && git commit -qm "The manual's changes"
```

### Begin, and finish

`hs lane add NAME` gives a change a folder and a branch of its own, `hs lane` lists them, and `hs land NAME` puts one on main if its checks pass there. `hs lane remove NAME` clears it away.
[Getting started](getting-started.md#3-make-a-change-beside-your-work) walks one through.

### Close an item by the commit that does it

Begin the subject with its id, and say what shows it:

```text
T-4: no coats, no tin

Shown-by: test/litres.test.ts › no coats need no paint
Left: none
```

### Ask first, without landing

```console
$ hs lane add tin
tin: clone on lane/tin
…
$ cd ../paint.lanes/tin && echo "export const tin = 10;" > src/tin.ts && git add -A && git commit -qm "The size of a tin"
$ hs land tin --dry-run
✓ would land on main: … (rebase-ff, dry run)
  stacked   tin (lane/tin, 1 commit)
  dry run: nothing moved, closed or recorded
```

`--dry-run` runs every check and moves nothing. `--dry-run --no-gate` says in a second what would be refused before any test is run.

### Many at once

`hs land A B C` puts them on top of one another and runs the checks once. If they fail, hs finds which of them it was, and lands the rest. Where several people or agents land,
`hs landing enqueue NAME --apply` waits its turn and `hs landing run --apply` takes the queue.

## An agent beside you

`hs mcp setup` shows how to connect one, and `--apply` writes it. It may read, until you grant it more. In a terminal the short forms are for it: `--compact` after any report is one line
with long lists cut and counted, and `--ids` after a list is the ids alone.

```console
$ hs register --state open --ids
T-3
T-4
```

Give each agent a lane, and have it type `hs context ID` before it starts and `hs land --dry-run` before it says it is done.

## When hs says no

| It says | It means | Do |
| --- | --- | --- |
| a pin's test is not there | the promised test was renamed, skipped or deleted | bring it back, or change the pin to the test that proves it now |
| a ratchet rose | a number you hold got worse | mend it, or record the new number and say why |
| nothing to land | the lane has no commit that main lacks | commit in the lane first |
| not a use of the command | a flag or a word it does not take | `hs help COMMAND` |
| `?` in place of `✓` or `✗` | it could not be judged, which is not the same as passing | read the line under it: it says what was missing |

Every refusal exits with 1 or 2 and changes nothing: 1 says a check failed, 2 that it was not asked rightly.
