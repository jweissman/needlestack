# Ratchets: one thing that can only get better from today

**The experience.** You pick a number you would like to see fall (TODOs, type
errors, the longest file) or rise (passing tests, coverage). You adopt it at
**today's value**, whatever that is. From then on, a change that moves it the
wrong way fails `hs verify`. A change that moves it the right way lets you
tighten the baseline with `--update`, which never loosens it.

There's no cleanup sprint, and nobody has to agree a target first. The codebase
improves by refusing to get worse.

```toml
[ratchet.todos]
command = "grep -rho TODO src | wc -l"   # the last number printed is the reading
baseline = "ratchets/todos.json"         # { "value": 1 }
compare = "nonincreasing"
inputs = ["src/**"]                      # cached by these files' content
```

**Kinds** (all in examples/orchard):

| Kind | Example | Direction |
| --- | --- | --- |
| **count** | TODO markers, lint warnings, `any` casts | down |
| **floor** | passing tests, coverage | up |
| **size** | the longest file, bundle bytes, p95 latency from a baseline file | down |
| **existence** | `console.log` in `src` | held at zero: a rule, not a trend |
| **boundary** | imports that cross a line | a set, not a number ([boundaries](boundaries.md)) |

**Why it matters alone.** It gives you a direction to hold instead of a target
to argue about. It is also cheap to adopt in a repository with years of debt:
the baseline is the debt, and it is allowed to exist, just not to grow.

**Try it:**

```sh
hs ratchets add any_casts --command "grep -rho ' as any' src | wc -l" --compare nonincreasing --apply
hs verify                       # passes at today's value
hs ratchets any_casts --update   # after a cleanup: the baseline only tightens
hs ratchets remove any_casts     # a dry run; --apply takes it out of .haystack
```

`hs ratchets remove NAME` edits `.haystack` as `add` does, in reverse. Its baseline file is left in place and named in
the output, so the history is not lost. It refuses while a gate requires the ratchet by name (`ratchet:NAME`), and says which gate.

**A number a test run already printed.** A ratchet on passing tests should not run the suite a second time just to
count. Name the support task and a pattern instead of a command (NS-450):

```toml
[ratchet.tests]
from = "repo:test"                       # a support task
pattern = '^\s*(\d+) pass'               # one capture group; the last match in the output is the reading
baseline = "ratchets/tests.json"
compare = "nondecreasing"
```

Within one gate run the task runs once, whether a requirement (`repo:test`) or this ratchet asks first, and every
reader gets its whole output, stdout and stderr together. A task with `cache_inputs` keeps the end of a passing run's
output, so a later gate that finds the cache fresh reads the number without running anything (`--fresh` runs it
anyway). `hs verify`, `hs ratchets --run` and `--update`, and any `hs ratchets` or `hs ci` in a CI run (`CI` is set) run the task themselves, once per
command. At hand, `hs ratchets` and `hs ci` start no task (NS-836): where it has not passed on the files as they are, the ratchet is
*unknown*, with what it last read, when and at which commit, and the exit code is 1. A
failing task still gives its count (the task's own requirement judges the failure); output without a match, a task that
timed out or was refused, or no cached output leaves the ratchet *unknown*, never failed and never held. `hs lint`
checks that the task exists and the pattern has exactly one capture group. List the task before `ratchets` in a
fail-fast gate, so a red suite blocks the ratchet and does not hide behind it.

**In a terminal, `hs verify` does not wait for a long task (NS-932).** It answers what it can, starts the task in the background and says when to
ask again. Until the task is done the verdict is unknown and the exit is 1, never a pass; one that failed is quoted, and is not begun again
for the same files. This holds for a task with `cache_inputs` that last took over five seconds, or was never timed. `--foreground` stays until it is
done, as a script, a gate and CI always do; `--background` does not wait anywhere.

**Numbers you already hold.** A repository often keeps its baselines already:
`test/perf-baseline.json`, a census, a ratchet file of its own. Name the file
and every number in it is a held value, named by its path:

```toml
[ratchet.perf]
source = "test/perf-baseline.json"        # { "p95_ms": 42, "alloc_mb": 12 }
command = "bun run perf --json"           # optional: today's numbers, same shape
directions = { throughput = "nondecreasing" }
slack = 0.05                              # noisy numbers may drift 5% the wrong way
```

Without a command each value is *observed*: `held at 42 since 2026-11-30 by the
repository's own tools`. With one, each value is judged in its own direction.
hs never rewrites the file; the repository's own commands do. `hs init`
proposes a source for every baseline file it finds (NS-209).

A provider can supply held numbers its repository keeps in its own format, with the
file and line each lives in: they gate and tighten the same way, named
`PROVIDER/NAME` ([providers](providers.md)).

**How it composes:**
- `hs readiness debt` names a slipped ratchet, and says which held numbers no ratchet checks;
- the doctor names it;
- gates can require `ratchets`;
- a [measure](measures.md) is the same number without the judgement.

**Owed.** The gists asked for every held value to be one normalised record (id,
direction or band, reading, baseline, slack, collector, freshness), so stale
collectors can be scheduled. Measures in the needle language (NS-238) would
let a ratchet be a count over the register with no shell at all.
