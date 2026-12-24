# One envelope, five kinds of answer, eight widgets

2026-12-24. Accepted, with the two decisions at the end. The owner: "structured/uniform/regular TUI output, maybe a uniform command envelope, more structured dashboards and reports
with widgets". It builds on [the frame](2026-12-23-terminal-frame.md), which gave reports one shape on the screen. What is missing is one shape
underneath: today a command formats strings, prints them, and separately decides what its `--json` is.

## What the inventory found

48 commands that only read were run here on 24 December, each as text and with `--json`. The other 21 run checks, write or serve, or want a clone, and were left out.

| Found | Count | Seen in |
| --- | ---: | --- |
| `--json` is an object / an array / a stream of lines | 30 / 9 / 1 | arrays: `lane` `lease` `boundaries` `baselines` `kanban` `notes` `punchlist` `trend` `tutor`; the stream is `pins` |
| **`--json` is taken and prose is printed, exit 0** | 7 | `support` `plan` `pin` `ratchet` `initiatives` `profile` `ideas`, with no word after them |
| `--json` says which schema it is | 15 of 48 | the next most shared key, `mission`, is in 5 |
| Drawn plainly in the frame, name then aspects | 25 of 48 | |
| Lines wider than 120 columns in a pipe | 14 of 48 | `register` 1,013, `context` 323, `next` 212 |

The same thing is also drawn in different ways:

- **How much is done** is a bar in `sprint` (`████████░░ 9/11`), words in `epics` (`121 of 123 done`), other words in `mission` (`23 of 24 closed`) and in
  `atlas` (`586 of 599 delivered`), and only the remainder in `streams` (`4 open`). There are four functions that draw a bar, with two widths and two empty cells.
- **The title** is `REPO  needlestack · …` in some and `EPICS  11 epics: 690 of 703 done  needlestack` in others: the place is first or last.
- **What to do next** is a `next` line, a `run` line, a `more` line, `→ hs …` at the end of a line, or a sentence.
- **When it was true** is on `gates` in `stats` and `trunk` in `attention`, and on few of the others.

## 1. The envelope

A command returns a `Report`; it does not print. One place draws it, writes it as JSON, takes its exit code from it, and hands it to MCP.

```ts
interface Report {
  report: string;            // "sprint", "epics NAME": what to type to see it again
  about: string[];           // what it is of, most general first: repository, then sprint, item, base
  at: { revision: string; dirty: boolean; time: string };
  says?: string;             // the answer in one sentence
  verdict?: "holds" | "fails" | "unknown";   // only a report that judges; the exit code follows from it
  parts: Part[];             // name, verdict?, widget
  gaps?: string[];           // what could not be read or was not looked at
  next?: { command: string; why: string }[];
  data: unknown;             // what --json gives today
}
```

`--json` puts what is common under **one reserved key**, and leaves today's keys where they are:

```json
{ "schema": 2, "hs": { "report": "sprint", "about": ["needlestack", "S-38"], "at": {}, "says": "9 of 11 done, 2 streams not started", "gaps": [], "next": [] },
  "id": "S-38", "streams": [] }
```

So `jq .hs.verdict` and `jq '.hs.next[0].command'` work after any command, and a script that reads today's object is not broken. Only the nine arrays must change, to
`{ "hs": …, "rows": […] }`: once, in one release, and named in its notes. A `data` key around everything would be tidier, and would break all 30 objects to be so.

**A flag that cannot be honoured is refused.** The seven that print prose under `--json` are a defect whatever else is decided (NS-843).

## 2. Five kinds of answer

The registry has seven modes, which say what a command *does*. They do not say what its answer looks like, so 30 commands are all `show`. An answer is one of five kinds, and the kind,
not the command, settles the layout, the exit codes and which flags must work:

| Kind | The question | Always has | Examples |
| --- | --- | --- | --- |
| **board** | where do things stand? | parts that are words to type; `--short` | `stats` `sprint` `mission` `readiness` `repo` `doctor` |
| **list** | which ones? | a count, the first few, `--all`, `--ids`, `--grep`, `--limit` | `register` `notes` `lane` `epics` `kanban` `decisions` `punchlist` |
| **card** | what is this one? | its title, state, sources, what it touches | `register show` `context` `explain` `pins NAME` `epics NAME` |
| **verdict** | is it true? | ✓ ✗ ?, what broke, what was not looked at | `check` `verify` `gate` `ratchets` `lint` `boundaries` `assess` `ci` |
| **act** | do this | what will change, `--apply`, what did, how to undo it | `land` `lane add` `register add` `note` `release` |

A command may answer with a different kind for a different word (`epics` is a list, `epics NAME` a card). It declares that, and a test holds each answer to its kind. `--grep` is
taken by 8 commands today and `--limit` by 3; a list would have them by being a list. `hs next` is a list of steps.

## 3. Eight widgets

A part holds a value, not a string. These eight cover what the reports show now:

| Widget | Holds | Drawn |
| --- | --- | --- |
| `count` | icon, number, unit | `🐞 6 open` |
| `share` | done, total, word | `████████░░ 9 of 11 done` |
| `held` | value, limit, direction | `1748, held at 1748, may only rise` |
| `trend` | readings, unit | `▁▂▄▅▆█ 1748 now, +51 in 9 h` |
| `verdict` | mark, claim, reason, age | `✗ repo:trunk 10 m ago, on older files` |
| `rows` | items with an id, a title, a reason | the first few, then `… 7 more: hs …` |
| `span` | start, end, today | `24 dec ▓░░░░░░░ 6 jan · day 1 of 13` |
| `text` | words | what is left over; a report that is mostly `text` is a sign |

`dial`, the big number, stays what it is: at most one, for a board's headline. Each widget has one drawing at a terminal and one in a pipe, and one test. They live in `frame.ts`; nothing else draws a bar.

## 4. How it would look

One command from each of three kinds, with the same title, the same share and the same last line:

```text
SPRINT  needlestack · S-38 · 24 dec ▓░░░░░░░ 6 jan · day 1 of 13
  9 of 11 done, 2 streams not started
  inner loop  ██████████  3 of 3 done
  adopter     ░░░░░░░░░░  0 of 2 done    NS-824 NS-334
  evidence    ░░░░░░░░░░  0 of 1 done    NS-673
  next        hs context NS-824          the first open item

EPICS  needlestack · 11
  I-1         ██████████  121 of 123 done    1 open, 1 held
  10 more     all done: hs epics --all
  next        hs epics I-1

? CHECK  needlestack · 2 files changed
  323 of 365 promises proved; 42 not looked at
  specs       22 run in 50 s, 204 still proved
  gaps        25 specs did not fit in 60 s
  next        hs check --changed         runs them all
```

## 5. Dashboards

With parts that are values, a dashboard is only a list of them. A panel is a report's name, or one of its parts:

```toml
[dashboard.morning]
panels = [["sprint", "mission.targets"], ["landing", "facts report slow-and-red"]]
```

`hs stats morning` draws it: two columns where the terminal has 130, one below the other where it has less or in a pipe. `hs stats` itself becomes a dashboard that hs ships. A
`[report.NAME]` of a repository's own says which widget its columns are (`draw = "share"`, with columns `name`, `done`, `total`), so a question written in SQL gets a panel without any
TypeScript. That is the way in for Kyrie: its own numbers, in one screen, from one read of the tables. The local page (NS-461) would draw the same panels.

What it must not become: a second place to compute. A panel only asks; a number that is in no report is not in a dashboard.

## In what order

1. **NS-843** Refuse or answer `--json` on those seven.
2. **NS-844** The widgets, one bar, one title order, and a test that reads every report's first line. No JSON changes.
3. **NS-845** The `hs` key on every `--json`, and the nine arrays, with one contract test over all commands. The native hs answers some of these, so its parity gate moves in step.
4. **NS-846** Commands return a `Report`, a kind at a time: lists first, as most of them share `lists.ts` already. A ratchet counts the calls of `console.log` outside the drawing (366 today) and may only fall.
5. **NS-847** Dashboards, and `draw` on a `[report.NAME]`.

Steps 1 and 2 are worth doing whatever becomes of the rest. Step 4 is the long one. It can stop at any kind and leave everything working.

## What was not chosen

- **A full-screen interface** (panes, keys, redraw). Most of who reads hs is agents and pipes, and the frame's words are already its navigation. `--watch` on a dashboard could come later at little cost.
- **`parts` in `--json`.** Programs want the facts, not their arrangement. The local page can ask for them when there is one.
- **Colour or boxes around panels.** A heading and the column do it, and they survive a pipe.

## What was decided

The owner left both to our judgment on 24 December.

- **The nine arrays change once, in v0.5.0**, to `{ hs, rows }`. A second format behind `--json=2` would have to be kept and tested for as long as anyone used the first.
  The release notes name the nine and show the one change a caller makes (`.[]` becomes `.rows[]`).
- **A dashboard is `hs stats NAME`**, not a command of its own: `stats` is already the page of panels, and there are too many commands (NS-839).
