# Missions

A mission is the main unit of agentic work: a goal, measurable targets, a scope of register items, and one answer to
"where are we". The design is [ways of working, section 1](../design/2026-12-09-ways-of-working.md). Nothing here
exists until `.haystack` has a `[missions]` section; without it, no command, lint rule or kernel answer changes.

```toml
[missions]
register = "docs/missions.md"          # one table: the mission register
dir = "docs/missions"                  # <dir>/<N>/<phase>/r<k>/brief.md
phases = ["alpha", "beta", "gamma"]    # in order; this is the default
```

## A brief of your own (NS-572)

A repository that already keeps its mission somewhere says where, and moves nothing:

```toml
[missions]
brief = "doc/architecture/mission-22/beta/BRIEF.md"
asks = "doc/architecture/mission-22/beta/asks"      # YYYY-MM-DD-….md, one ask in each
```

That brief is then the active mission (`m22-beta`, from its path), and there is no mission register. `hs mission` shows its heading, the five newest asks with
the items each became and which are still open, and the slice of your `[plan]` ([work](work.md)) with its live defects. An ask's items are the ones it
names and the ones whose words cite its file; together they are the scope, unless the brief has front matter with a `scope`. hs only reads
these files: `new` and `advance` refuse, and you move on by pointing `brief` at the next one.

## The register

A Markdown table with the columns `id`, `name`, `state`, `started`, `target`, `brief`:

```
| id          | name       | state  | started    | target     | brief                                  |
|-------------|------------|--------|------------|------------|----------------------------------------|
| m1-alpha-r1 |            | done   | 2026-10-01 |            | docs/missions/1/alpha/r1/brief.md      |
| m1-alpha-r2 | keen-otter | active | 2026-11-12 | 2026-12-31 | docs/missions/1/alpha/r2/brief.md      |
```

- **Ids** are `m<N>-<phase>-r<k>`: mission number, a phase from the configured list, revision. The id is the
  authority; a **name** is a label shaped `adjective-animal` (lowercase, one hyphen). `hs mission new` mints one
  when `--name` is left out, the way pals are named (alliterative, the same for the same mission number,
  never one the register already uses); `--name` overrides it.
- **States** are `planned`, `active`, `done`, `dropped`. Exactly one mission is active. To start a planned mission,
  change its state by hand (this page's `new` only plans).
- An empty `brief` cell means the default place, `<dir>/<N>/<phase>/r<k>/brief.md`.

`hs lint` reports, as errors: two active missions, a malformed id, an unknown phase, a duplicate id, an unknown state,
a name that is not adjective-animal, and a brief that does not exist. As a warning: no active mission.

## The brief

Front matter (YAML), then prose for people:

```
---
goal: "Landing is a queue hs runs"
targets:                       # gate requirements, as in [gate.*] requires
  - "pins"
  - "measure:p95_ms <= 40"
  - "register: no open P0 in runtime"
epics: []                      # named and shown; not judged yet
initiatives: []                # named and shown; not judged yet
target: 2026-12-31             # the date this revision should be met by
scope: "capability = runtime"  # see below
---
```

**Targets on the goal.** Every check can hold while the mission's own work is still open. `register: no open in scope`, a target
only a mission can name, fails while anything in the scope is not closed; `hs mission` remarks on a mission with no such target,
and fails nothing for it (NS-756).

**Scope.** The design takes a mission's scope from its epics. Epics do not exist yet, so for now `scope` is a selector
in the same language as `hs register --where` (and `[stream.*] where`); the work items it picks are the scope.
`epics` and `initiatives` are read and shown, never judged. When epics arrive they replace `scope`.

## Commands

| | |
| --- | --- |
| `hs mission` | the active mission: id, name, phase, goal, targets and whether each holds, scope, velocity, ETA, status |
| `hs mission list` / `show ID` | the register; one mission as it stands |
| `hs mission new N [--phase alpha] [--name keen-otter] [--goal TEXT] [--apply]` | a planned `m<N>-<phase>-r1`: a register row and a brief skeleton. A dry run without `--apply`; an id that exists is refused |
| `hs mission advance [--revision] [--force --reason R] [--apply]` | the active mission becomes `done`; the next phase (or, with `--revision`, or in the last phase, the next revision) becomes active, with its brief carried over. A dry run without `--apply` |
| `hs gate mission` | the active mission's `targets` as an ad-hoc gate, through the ordinary gate machinery |

`--json` works on all of them. Writes take the register lock and replace files whole (NS-423). `advance` is refused
unless `hs gate mission` holds. `--force` overrides, needs `--reason`, and the reason is recorded in the new brief's
front matter (`forced: {reason, from}`) and shown by `hs mission`. A missing or doubled active mission is an error
that says so. The kernel has a read op, `mission` ([kernel](kernel.md)): the same JSON as `hs mission --json`, with
targets judged and never run (`hs mission` also judges without running commands; `hs gate mission` runs them). A
read uses a recorded observation (a cached or same-revision pin run or measure reading, a recorded ratchet reading),
inspects statically, or reports a target `unknown` and names the command that refreshes it (`hs measure NAME`,
`hs pins NAME --run`, `hs ratchets NAME --run`, `hs verify`). It never runs a declared command (NS-605).

## Status and ETA

All of it is computed from evidence; none of it is typed in.

- **Targets:** each requirement judged by the gate machinery; holding / total.
- **Scope progress:** scope items closed / all.
- **Velocity:** what of the scope closed, by the week, over the register's history in git: the `weekly-flow` question
  (`hs facts report weekly-flow`), asked of the scope's items alone. The weeks counted go back to the oldest of the last
  three that closed one, or to the latest that did. Only observed closings count: an item that was already closed when
  the history begins was not closed by anyone we watched.
- **ETA:** what is left of the scope over that pace, in days or weeks: at the best week's pace (the lower end) and at the
  pace of all the weeks counted (the upper). It says what it is from: how much closed in how many days, and how old the
  mission is when it is younger than that. It is `unknown` only when nothing of the scope was ever seen to close.
- **Status:** `on track` when the ETA's upper end is within the brief's `target`; `at risk` when the range straddles
  it; `off track` when even the lower end is past it; `unknown` when there is no target or no ETA.

Not judged yet: a target that regressed this sprint makes a mission off track in the design. Hs keeps no previous
sprint's gate result to compare with, so that rule is left out rather than guessed.

The one-line form, `mission m1-alpha-r2 keen-otter · on track · ETA 2–3 weeks · 9/14 scope`, is the line the
other reports will lead with (a later item); `hs stats`, `attention`, `readiness` and `publish` do not show it yet.
