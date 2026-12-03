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

`hs measure` reads them all, `hs trend NAME` shows one by revision, and `hs
stats` draws them as sparklines. A measure is where a ratchet starts: watch it
for a week, and adopt it as a ratchet once you know which way it should go.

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
