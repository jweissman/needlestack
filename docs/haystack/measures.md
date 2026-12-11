# Measures, gates and tasks

## Measures: numbers with history, watched and not judged

A measure is a ratchet without the judgement: a number, recorded by revision,
with a trend.

```toml
[measure.source_lines]
command = "cat src/*/*.ts | wc -l"
unit = "lines"
inputs = ["src/**/*.ts"]      # cached by content: a measure costs nothing when its inputs have not changed
```

`hs measure` reads them all, `hs ratchet NAME --trend` shows one by revision, and `hs
stats` draws them as sparklines. A measure is where a ratchet starts: watch it
for a week, and adopt it as a ratchet once you know which way it should go.

One verdict per ratchet reading (NS-399): `hs verify`, gates, `hs measure`,
`hs ratchets` and `hs ratchet NAME --run` all judge it the same way (`ratchetOutcome`):
regressed fails, could-not-measure is unknown, anything else holds. The glyphs follow:
`✓` only for a value hs read and judged to hold, `✗` fails, `?` unknown, `·` a held value
no command reads (observed, not judged). Only a hold exits 0; fails and unknown exit 1.
`--json` readings and receipts keep their old fields and add `verdict`; a receipt whose
ratchet could not be measured is `unknown`, not `failed`.

## Gates: one policy, the same everywhere

A gate is a named list of requirements, each one a check, a register rule or a
support task:

```toml
[gate.land]
requires = ["lint", "pins", "ratchets", "register: no open P0", "repo:test"]
```

`hs gate land` runs it the same way on a laptop, in CI and in an agent's lane.
`hs land` uses the `land` gate to decide each change. `verify` is the first and
cheapest gate.

## Support tasks: your commands, by name

```toml
[support.test]
command = "bun test"
permissions = ["repository:read"]
```

`hs test` runs it, the same for a person, CI and an agent. An existing
`script/support` wrapper is read as it is: `hs init` turns its `case` arms into
tasks, and words after the task name reach it as `"$@"`. Nothing runs that a
repository didn't name; there is no "run any command" path.

**Removing one.** `hs measure remove NAME` is `measure add` in reverse: a dry run that shows the edit to `.haystack`, applied with
`--apply`. It refuses while a gate requires the measure by name (`measure:NAME`) and says which gate.
