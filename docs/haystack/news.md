# News

`hs stats news [--since REF | --days N] [--json]` is the short answer to "what is going on": at most eight lines, most
important first, each computed from evidence. The design is
[ways of working, section 6](../design/2026-12-09-ways-of-working.md). It is a workflow command, beside `attention`
and `sprint`: it says what moved and what needs a person, and it writes nothing.

A section with nothing to say is omitted. A line whose evidence is missing says `unknown`; nothing is guessed.

| # | Line | From |
| --- | --- | --- |
| 1 | `mission m22-beta-r3 keen-otter · on track · ETA 3–4 sprints · 14/31 scope` | [missions](missions.md); omitted without `[missions]`; `mission: unknown (no single active mission)` when none is active |
| 2 | `riskiest domain: lib, risk 7 (watch): …` | [domains](domains.md), on the first boundary with allow edges; omitted without one |
| 3 | `initiatives in S-3 so far: 1 met, 1 missed; lean (source_lines -2%) missed: …` | `[initiative.*]` in `.haystack`, judged over the running sprint as `hs sprint cycle` judges them (the latest reading against the one at the sprint's start), so it is progress so far, not the sprint's verdict; the first missed or unknown one is spelled out. With no sprint running: `N declared; no sprint is running`. Omitted when none are declared |
| 4 | `landed the last day: 2 landings, 3 items closed (…)` | landing receipts; only status `landed` counts, and only the items it closed (`closedOf`) |
| 5 | `needs a decision: N (a owned by a human, b held P0/P1); first ID …` | the register: open items with `owner` human, and held P0/P1 items |
| 6 | `trunk: …` | `[landing] trunk_status`, when declared; omitted otherwise |

The window is the last day; `--days N` or `--since REF` (a git ref, by its commit time) changes it. `--json` has one
key per section (`mission`, `riskiest`, `initiatives`, `landed`, `decision`, `trunk`; absent when omitted) and `lines`,
the same lines as strings.

## The mission line elsewhere

When `.haystack` has `[missions]` and one mission is active, `hs stats`, `hs stats attention`, `hs stats health` (and `hs publish`, which moved with needle: `bun apps/needle/src/from-hs/cli.ts publish`)
start with the mission line, and their `--json` carries it as a `mission` field (the same object `hs mission --json`
gives). Without `[missions]`, or with no single active mission, their output is byte-identical to before.

The kernel has no `news` op: it would need landing receipts and git history, which the kernel does not serve.
