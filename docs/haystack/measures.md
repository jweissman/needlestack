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

`hs measure` reads them all, `hs ratchets NAME --trend` shows one by revision, and `hs
stats` draws them as sparklines. A measure is where a ratchet starts: watch it
for a week, and adopt it as a ratchet once you know which way it should go.

**Beside readiness (NS-795).** A measure can be shown on the page a person opens first, `hs readiness`, next to what hs counts itself:

```toml
[measure."app.play_readiness"]
command = "jq -er '.gates.play.readiness' docs/health.json"
shell = true
unit = "%"
inputs = ["docs/health.json"]
show = true                          # beside the others in hs readiness, and with --json under "measures"
observed = "docs/health.json#gatesAt" # when what it reads was made: a JSON file, and the key in it that holds a time (a.b for one inside another)
stale_after = "36h"                  # older than that, it is called stale
```

It is display only: no share of readiness counts it. Nothing is run to show it: the number is the last one `hs measure` read, with
the time its source gives, which a reused reading keeps. When the source has a newer time, or is older than `stale_after`, the
reading is called stale; where it was never read, or its source or the time in it is gone, unknown. Each says why, and what to run
where that would help. `hs readiness measures` lists them with their descriptions and sources.

One verdict per ratchet reading (NS-399): `hs verify`, gates, `hs measure`,
`hs ratchets` and `hs ratchets NAME --run` all judge it the same way (`ratchetOutcome`):
regressed fails, could-not-measure is unknown, anything else holds. The glyphs follow:
`✓` only for a value hs read and judged to hold, `✗` fails, `?` unknown, `·` a held value
no command reads (observed, not judged). Only a hold exits 0; fails and unknown exit 1.
`--json` readings and receipts keep their old fields and add `verdict`; a receipt whose
ratchet could not be measured is `unknown`, not `failed`.

## When a kept result is reused (NS-298)

hs reuses a result only for a check that says what the result depends on. It never guesses.

| In a check's table | The result is kept until |
| --- | --- |
| nothing | it is not kept: the check always runs |
| `inputs = ["src/**"]` (a support task: `cache_inputs`) | a file they match, or the command, changes |
| `cache_env = ["CI", "TZ"]`, beside them | one of these variables has another value (only a digest is written down) |
| `cache_ttl = "10m"` (`s`, `m`, `h`, `d`), alone or beside them | it is that old: for a check that asks the world outside |

`[pin.NAME]`, `[ratchet.NAME]`, `[measure.NAME]`, `[provider.NAME]` and `[support.NAME]` take them. A support task's result also depends on
hs's version, and only a pass is kept; a provider's also depends on the commit. A pass is shared by every worktree of
the repository: `.git` and `node_modules` are never inputs, but files git ignores are, so take those out of a wide pattern (`"**", "!dist/**"`)
or a pass earned where they are missing is not found where they exist. A check that could not run (a timeout, a provider that
exited) has no result, so the next run tries again.

Every reused result says why in the evidence (`"reused": "its declared inputs and $CI are unchanged"`), with `--json` or in
`evidence/verify.json`. `--fresh` reuses nothing, and a gate can always ask for that:

```toml
[gate.release]
requires = ["pins", "repo:test"]
fresh = true
```

`hs verify` also says how long a provider took when it is half a second or more, `1.2s (provider native 0.7s)`: that time is the
repository's to shorten, not hs's (NS-694).

## Read times: a measure the release gate bounds (NS-597)

`[measure.read_times]` keeps the everyday reads from getting slower unseen: bare `hs`, `next`, `stats`,
`register --state open`, `register show ID`, `landing`, and the cache-miss reads `stats~miss` and `next~miss` (run with
`HAYSTACK_FRESH=1`: the first read after a commit or a register edit, the number S-12 is meant to move). `stats --json` is timed
with nothing changed and as the first read after a line is added to the register (`stats-json~edit`, NS-645). Each is timed on two
repositories: a copy of `examples/orchard`, and the NS-580 fixture (`test/kyrie-fixture.ts`, provider-backed like Kyrie's)
grown to 600 register items, so the front door would hand every read to TypeScript. The scale script's synthetic
repositories are not provider-backed and cost seconds to build; the Kyrie fixture is deterministic and quick.

A third repository, `large` (NS-543), is that fixture at the largest adopter's size: 3,000 register rows and 7,000 provider input
files. `register show`, `next` and `verify --pure` are timed on it, so a read that hashes or stats the whole tree more than it
must (NS-520's regression) fails the release gate here, before an adopter meets it.

```sh
bun scripts/timing.ts --table    # every reading in ms; no flag prints the JSON the baseline has; --startup adds process start-up apart
bun scripts/timing.ts --worst    # the one number the measure keeps: the slowest read as a multiple of its baseline
```

**How it is timed.** In this process: the registry's own `run(call)`, output swallowed, so neither Bun's start-up nor hs's
module load is in the number, and load moves it less than a wall-clock spawn does. A warm-up run, then 7 timed runs (5 for
the miss reads, 0.1 to 0.4 s each); the reading is the **lower quartile**, since a pause from another lane lengthens runs and
never shortens one. A reading is never below 2 ms (a cache hit is 0.1 to 1 ms, timer noise). The numbers are an in-process
floor: they omit the roughly 35 ms every TypeScript command pays to start (`--startup` prints it apart: `bun -e 0`, and
`hs --version`, as the floor of 7 spawns, which Rust removes), and the in-process miss reads are cheaper than a cold
process's, because git and module state stay warm. They are for comparing a change with the one before it, not for quoting.

**How it judges, and why it is not a ratchet.** The baseline is `ratchets/read_times.json` (second-lowest of 8 runs; hs never
rewrites it). The measure is the worst reading divided by its baseline, and the release gate requires `measure:read_times <= 3` (a reading of 3.67 was seen under heavy load; run a release on a quiet machine):
tolerance is that factor, so noise does not flake it. Load here swings a run 2 to 5 times, so the script measures again anything
above 1.5x its baseline (up to 3 rounds, each key keeps its lowest): a real regression is slow every round, load is not. Even so,
a ratchet inside `ratchets`, and so in the land gate, failed a good landing, because land runs while other lanes' suites hold the
machine for minutes (8 of 16 reads at 3 to 4x, after the second round). So it is a measure, cached by its inputs, plotted by `hs stats`
and trended by `hs ratchets read_times --trend`, and judged where the machine is quiet: the release gate. A ratchet's
tolerance (`slack`, for a held-numbers ratchet) would express it, but not a way to keep it out of `ratchets`; that is the
smallest change if land should hold it too (a gate-level opt-out, or a retry that waits for a quiet machine). To tighten the
baseline after a real gain, run `bun scripts/timing.ts` on a quiet machine a few times and take each key's second-lowest.
About 3 s on a quiet machine, 10 to 25 s loaded; the measure re-runs only when code changes.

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

A task that runs your tests may also declare `report = "junit"` and write the report where hs says, so that `hs check` need not run the pinned specs
again ([a suite that already ran them](proofs.md#a-suite-that-already-ran-them-ns-841)).

**Removing one.** `hs measure remove NAME` is `measure add` in reverse: a dry run that shows the edit to `.haystack`, applied with
`--apply`. It refuses while a gate requires the measure by name (`measure:NAME`) and says which gate.

A task is found one way, and the first definition of a name wins:

1. `[support.NAME]` in `.haystack`;
2. an executable file tracked by git in `script/` (`[support] dir = "tools"` changes the
   directory; direct children only) with a `# hs: DESCRIPTION` line in its first five
   lines. The task's name is the file's name.

`hs support NAME [ARGS]` runs it, and `hs NAME` is short for that unless a built-in command
has the name (the built-in always wins; `hs support NAME` still reaches the task). Both are
listed by `hs support` and `hs repo tasks`, a script marked `(from script/NAME)`. A
discovered script has `permissions = ["unknown"]`, exactly like a task that declares none:
no agent, MCP, steward or warden grant reaches it, and a person runs it from the terminal.
Add `[support.NAME]` with `permissions` to say more (it then wins over the script). Words
after the name reach the script as `"$@"`, data to the shell, from a person's terminal only: MCP and jobs pass declared named inputs, never words (NS-517). `hs lint` warns on a script or
task whose name is a built-in command's (naming both), and, once, on executables in
`script/` without a `# hs:` line (they are not tasks). Neither warns for a task `[land]` names as its support, nor for a script some `[support.*]` command already runs.

## Startup: what every command pays first (NS-664)

A read the native front door hands over starts the TypeScript hs, so what that costs before it does anything is held by itself, in the
release gate:

- `measure:startup` is the compiled `hs --version` as a multiple of an empty compiled program, each at its fastest of 25 runs taken in turn.
  Load falls on both, so the ratio holds where milliseconds would not. `bun scripts/startup.ts` shows the milliseconds.
- `measure:startup_modules` counts the modules loaded before hs knows which command was asked for. It never varies, so it says which change
  added one. A command imports what only it needs when it runs.

The released binary carries bytecode, the program already parsed, which halved this: 39 ms to 19 for `hs --version`, 51 to 28 for `hs register`
(this repository, medians of 25, 2026-12-21).
