# Initiatives: standing deltas per sprint

An initiative is a target phrased as a change per sprint over something hs already measures
([ways of working §3](../design/2026-12-09-ways-of-working.md#3-initiatives)):

```toml
[initiative.lean]
about = "the product gets smaller while it grows"
measure = "source_lines"     # any [measure.NAME] or [ratchet.NAME]
per_sprint = "-2%"           # or "-50" (absolute), "+1" (a count that must grow)
```

`per_sprint` is a sign and a number, with `%` for a share of the start value. **The sign is the required direction**:
`-2%` is met by a fall of at least 2% of the start value, `+1` by a rise of at least 1. A value with no sign is a lint error,
as is a `measure` that is not declared.

(In the register, rows of kind `initiative` are epics, see [epics](epics.md). In `.haystack`, *initiative* means this.)

## How a sprint is judged

A sprint records its start as a date (its file's heading, `# Sprint S-4: 2026-12-01 → 2026-12-14`) and, once cycled,
the day it closed. hs compares two readings from `readings.ndjson` (the history `hs ratchet NAME --trend` reads, per clone, in
git's directory):

- **start:** the latest reading of the measure on or before the start date;
- **now:** the latest reading (for a closed sprint, the latest on or before the day it closed).

With no reading at or before the start, or none after it, the verdict is **unknown**, never met. Otherwise it is **met**
or **missed**. Run `hs measure` at sprint start to keep a baseline.

## Where it acts

- **`hs sprint initiatives [--sprint S-N] [--json]`** lists each initiative's delta in the running sprint against its target:
  start value, value now, delta, the delta needed. A separate command rather than a `hs sprint` subcommand, because it
  needs no streams and is read on its own (and `hs sprint` is the ceremony). `hs sprint cycle` prints the same lines.
- **`hs sprint cycle --apply` refuses to close** while an initiative is missed or unknown, naming it, the start value, the
  value now and the delta it needed. `--force --reason R` closes anyway; the reason is recorded in the sprint's file, in
  its review (`Forced close: … Reason: R`). `--force` without a reason is refused. (`--force` also still closes over a
  failing verify, as before.)
- **`hs stats health`:** an initiative missed in each of the last two closed sprints counts as debt, like a slipped
  ratchet (a load of 10), and the debt line says so (`1 initiative missed two sprints running (lean)`). An unknown is
  not a miss, and the running sprint is not judged until it closes.
