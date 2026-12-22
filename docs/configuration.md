# Configuration sketch

_Status: file-format sketch. See [Haystack](haystack.md) and
[Space Needle](space-needle.md) for component responsibilities._

Needlestack begins with two files because local capability and remote
coordination have different owners and lifetimes.

## `.haystack`

`.haystack` describes what the repository can reliably do. It contains named
support tasks, pins, ratchets, and the landing entry point. A local user, a local
runner, or Space Needle should address the same task by the same name.

The eventual resolution order is expected to be:

1. repository-local definition;
2. selected repository profile;
3. organization support repository;
4. Haystack default.

The CLI must be able to explain the selected implementation before this
resolution mechanism is added. Hidden precedence would make agent execution
hard to audit.

## `Needlefile`

`Needlefile` gives Space Needle the repository's stable identity, provider
connections, desired posture, and available runner advertisements. Secrets do
not belong in it; connection names refer to credentials held by the relevant
Space Needle or runner installation.

The initial postures are:

- `observe`: synchronize and report;
- `recommend`: propose work and landing plans;
- `dispatch`: start approved agent work under configured policy.

## Implemented sections (2026-11-30)

`.haystack`:

```toml
[register]                       # Markdown tables with an `id` column
sources = ["docs/register.md"]
states = ["open", "active", "held", "closed"]

[lanes]
root = "../steady-lanes"         # where new lanes live; default <repo>.lanes beside the repository
without = ["assets"]             # NS-563: paths a lane is made without (a sparse checkout); hs lane add --full has them all

[support.test]                   # advertised as repo:test
command = "bun test"
permissions = ["repository:read"]
inputs = { filter = "Only tests whose name matches" }   # → HAYSTACK_INPUT_FILTER

[support]
dir = "script"                   # NS-328: where tracked executables with a `# hs: DESCRIPTION` line become tasks (default)

[support.refresh]
command = "script/support refresh"
permissions = ["unknown"]
effects = ["repo:read", "worktree:write", "history:write", "remote:read"]   # NS-360, beside the command

[pin.exports]                    # holds when the command exits 0
command = "bun script/exports.ts | cmp - pins/exports.txt"   # not `diff -`: sandboxes may block it reading stdin

[ratchet.todos]                  # last number printed is the reading
command = "grep -rho TODO src | wc -l"
baseline = "ratchets/todos.json" # { "value": n }; `hs ratchets --update` only tightens
compare = "nonincreasing"

[ratchet.tests]                  # NS-450: read a support task's output instead of running a command
from = "repo:test"               # the task runs once per gate run, whoever asks first
pattern = '^\s*(\d+) pass'       # one capture group; the last match is the reading
plus = ['^\s*(\d+) skip']        # NS-615: more patterns, added in (0 when absent): declared tests, whichever machine skips
baseline = "ratchets/tests.json"
compare = "nondecreasing"
```

Support tasks are found in `.haystack` first, then in the support directory (NS-328): a git-tracked
executable file there with a `# hs: DESCRIPTION` line in its first five lines is the task named for the
file, listed as from `script/`. A discovered script has `permissions = ["unknown"]` (no agent or MCP grant
reaches it; a person runs it from the terminal), `[support.NAME]` wins over a script of the same name,
and `hs NAME` is short for `hs support NAME` unless a built-in command has the name (`hs lint` says so), except where a built-in's own table names it (`[land] support = "land"`); `hs init` proposes `NAME-script` for a task that would shadow a built-in.
Words after the name reach the script as `"$@"`, only from a person's terminal (NS-517). MCP `run_capability` (it has no `args` field) and needle jobs pass only the inputs a task declares by name (`inputs = { NAME = "…" }`, delivered as `HAYSTACK_INPUT_NAME`); the execution layer refuses words on any request the CLI did not mark, with an error naming the declared inputs. MCP runs carry receipt origin `mcp`. The landing queue passes its own ref names to `[land] queue_support`. See [the decision](decisions/2026-12-11-support-task-inputs.md).

Support task `effects` (NS-360) say what a task does, finer than a permission. The
vocabulary is closed, and an unknown word is a `hs lint` error: `repo:read`,
`worktree:write`, `history:write`, `remote:read`, `remote:write`, `external:write`,
`delegate`. They live in `.haystack` next to the task's `command`; the command is never
copied. Absent `effects` means undeclared (unknown), not none. `permissions` mean exactly
what they meant; effects are additional. A task whose declared effects are not all covered
by a grant is refused for that grant (MCP `run_capability` today). The mapping is minimal:
`repository:read` covers `repo:read`; `repository:write` covers `repo:read`,
`worktree:write`, `history:write`; `network:github` covers `remote:read`; nothing covers
`remote:write`, `external:write` or `delegate`. Nothing is migrated for you: `hs init`
proposes `effects` (with `effects_inferred` and `effects_why`) only where the task's text
proves them, and `hs lint` warns where effects go beyond the task's own permissions.
`hs support explain NAME` shows `effects:` and `effects from:` (authored, inferred or
undeclared). A receipt for a task with effects records `capability.effects` and
`capability.definition`, the digest of the task definition used (the same as `version`).

`Needlefile`:

```toml
[runner.local]
kind = "local"
command = "hs serve --stdio"

[pilot.test]
kind = "deterministic"

[pilot.local]                    # any OpenAI-compatible endpoint with tool calling
kind = "local-model"
endpoint = "http://127.0.0.1:1234/v1"
model = "openai/gpt-oss-20b"
max_steps = 6

[schedule.daily-support]         # local time; read authority only
cron = "0 9 * * *"
run = "verify"                   # or: task = "summarize open defects", pilot = "local"
```

`NEEDLE_PILOT_ENDPOINT`, `NEEDLE_PILOT_MODEL` and `NEEDLE_PILOT_KEY` override a
model pilot without editing the Needlefile. `HAYSTACK_TELEMETRY` is a spool path,
an HTTP URL, or `off`.

On a terminal, register ids in hs's text output are links to their row (an OSC 8
hyperlink to `vscode://file/…/docs/register.md:LINE`; the text stays `NS-42`).
Piped output and `--json` stay plain. `HAYSTACK_LINKS=off` turns links off, `on`
forces them (for `| less -R`), and any other word is the editor's URL scheme
(`HAYSTACK_LINKS=cursor`).

### `[alias]`

```toml
[alias]
morning = "stats attention"
open    = "register --state open"
```

The repository's own word for an hs command and its arguments (NS-327). `hs morning` runs `hs stats attention`; words
after the alias come after the target's (`hs open --json`). No shell runs: the target is split into words and handed
back to hs. An alias may not shadow a built-in command or a support task, may not point at an unknown command or at
another alias (`hs lint` says so, naming both), and `hs help` lists the repository's aliases in a short section.

### `[assess]`

```toml
[assess]
timings = "test/timings.json"    # JSON map: spec path -> seconds (the repository's own file)
ceiling = 10                     # seconds a spec may take to run locally (default 10)

[assess.lanes]                   # glob = lane, first match wins; unmatched specs are "local"
"test/push/**" = "ci"
"test/e2e/**" = "nightly"
```

With `[assess]` declared, `hs assess` splits the specs a change would run: **run
locally** (lane `local`, timed, at or under `ceiling`), **deferred** (any other lane,
or timed over the ceiling, with the reason) and **no timing** (named, with the command
that measures them, derived from `[support.test]`; never guessed). A deferred spec is
never in the local command, and `hs assess --run` does not run it. A timings file that
is declared but missing or malformed is an error in `hs lint` and a note in the report.

### `[sprint]`

```toml
[sprint]
dir = "docs/sprints"
days = 14
scope = "strict"                 # the funnel: "strict" | "warn" (default) | "off"
```

`scope` decides what happens when work outside the running sprint enters a lane
(`hs lane add --item`), is landed (`hs land`, checked before the gate runs), or is
closed as delivered (`hs register set ID --state closed`). `strict` refuses, `warn`
prints the same text to stderr as a note (and stays quiet when no sprint is running),
`off` is silent. An item is in the sprint if it is listed under a stream or under
`## Added`, or carries `#hotfix`. See [work](haystack/work.md#streams-and-sprints).

## Colour

hs colours what it prints at a terminal: ✓ green, ✗ red, ? yellow, IDs and commands picked out, asides dim
([design](design/2026-12-11-output.md)). The marks and words are the same without colour, so a log reads the same.
`NO_COLOR` (any value) turns colour off. `FORCE_COLOR` (anything but `0`) turns it on in a pipe; hs reads it once and
does not pass it to the commands it runs. `--json` is never coloured.

## Open questions

- Whether organization support definitions are fetched as a Git repository or
  exposed by a service.
- How a local runner authenticates and phones home without becoming an ambient
  remote shell.
- Which operations require an interactive approval even in `dispatch` posture.
- Whether a support task remains command-shaped or grows a small DAG format.
- How pin and ratchet results are bound to a revision and execution environment.
