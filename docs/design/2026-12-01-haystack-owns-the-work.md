# Haystack owns the work: lanes, agents, landing, and the ladder

> Current for lanes and landing. The agent ladder and agent-driving work are held (docs/decisions/2026-12-09-haystack-alone.md).

_Status: accepted, 2026-12-01. NS-24 is decided ([decision record](../decisions/2026-12-01-landing.md)). Only the frontier budget is still open._

## The shift

Today needle owns the agent loop. needle queues a job, `hs listen` copies the
repository into a temp folder, runs `claude -p` there, and hands back a patch.
needle applies the patch by hand. There are no branches, no rebasing, no
batching, and nothing works without needle running.

The work itself belongs in Haystack:

| Haystack (free, one repository, works alone) | needle (orchestration over many) |
| --- | --- |
| **lanes**: a branch with a working copy, one per piece of work | which work to start, when, on which machine |
| **agents**: start one in a lane, gate its result | the queue, backpressure, schedules, wake notices |
| **landing**: rebase, batch, bisect, merge | the lobby, memory, metrics, approvals, the cloud |
| **support tasks, register, atlas, checks** | |

needle calls Haystack through capabilities, as it already does for `repo:test`.
Haystack never needs needle. `hs listen` becomes a thin shell around
`hs agent run`.

## Lanes

A **lane** is one piece of work: a branch with a working copy, a base commit,
an owner (a person or an agent profile), and usually a register item.

**Haystack latches on.** Agents already make their own worktrees: Claude Code,
Codex and people all do. Haystack adopts any worktree that exists and makes new
ones when asked. Its job is to accelerate the process that is already there,
not to replace it.

```
hs lane list                         every lane: worktrees git knows plus lanes Haystack made;
                                     base, ahead/behind trunk, owner, item, last gates, conflicts
hs lane new NS-77 [--from main]      branch lane/ns-77 + a working copy; prints its path
hs lane adopt PATH [--item NS-77]    claim an existing worktree as a lane
hs lane rm NS-77                     remove the working copy; keep or delete the branch
```

Lane state lives in `.git/haystack/lanes.json`. Like receipts and readings, it
belongs to the clone and is never committed.

**Working copies scale with the repository:**

- **Small repositories** (under 10 MB, counting packed objects plus the tracked tree):
  - The working copy is an isolated `git clone --local` (or shallow) with no remote.
  - When the work is done, *Haystack* fetches it back: `git fetch <clone> HEAD:lane/<id>`.
  - At this size the clone is cheap, and the agent never touches the real `.git`
    (hooks, config, remotes).
- **Larger repositories:** a `git worktree`.
- **The threshold** is configurable.

Either way you get real branches and commits you can `git log`, check out, and
land. That replaces today's copy-and-diff.

## Agents without needle

```
hs agent run --lane NS-77 [--profile claude] [--goal TEXT] [--budget-usd 2] [--json]
```

This is the actor's code, moved:

1. Write the brief.
2. Run the profile's command in the lane.
3. Stream the agent's events.
4. Fetch the agent's commits back.
5. Run the profile's gates on the lane branch.
6. Write a receipt.

It runs in the terminal with no daemon. It enters the lobby (`pals`) like
everything else. When needle is reachable, it reports telemetry, as `hs` does
now.

## Landing: a pure procedure first

```
hs land NS-77 NS-81 NS-83 [--into main] [--dry-run] [--accept-config]
```

The landing procedure is deterministic, with no model involved:

1. **Rebase** each lane onto the target in a scratch integration worktree.
2. **Batch speculatively.** Stack the lanes on the target in one integration branch, then run the
   landing gate (`[gate.land]`, defaulting to `verify` plus `repo:test`) once.
3. **If the gate passes,** land on the trunk with the configured strategy (default: fast-forward to
   a linear history) and close the lanes' register items.
   When the batch changes `.haystack` (NS-388) the gate that runs is the integration head's, and trunk's
   is the baseline: a requirement the batch removes, or one both have whose definition it changes
   (a deleted or edited ratchet, boundary, measure or support entry), is shown as "removed by this
   batch" / "changed by this batch" with the `.haystack` diff, and the landing is refused (`config-refused`)
   unless a person passes `--accept-config`; the receipt records who and when. New requirements and new
   table entries tighten the gate and need no flag.
4. **If the gate fails, bisect.** Split the batch in half, gate each half, and recurse until it finds
   the culprit lane or lanes. Land the rest.
5. **When a rebase conflicts,** try the cheap repairs in order:
   - `git rerere`;
   - a different order;
   - **merge drivers** for the files every lane touches:
     - `docs/register.md` merges by row id: a state change and a new row never conflict. That
       conflict currently hits every agent's patch.
     - The lockfile is regenerated with `bun install`.
     - Append-only logs are unioned.
6. **Receipt.** Record what landed, what didn't and why, and the receipt of every gate run.

Landing is configured beside the gate:

```toml
[land]
trunk = "main"
strategy = "rebase-ff"         # or "squash", "merge"
gate = "land"                  # [gate.land]; defaults to verify + repo:test
batch = 8                      # the most lanes to try at once
clone_under_mb = 10            # isolated clones below this size, worktrees above
offload = ""                   # optional: push the integration branch to a remote and wait for CI there
```

**Trunk-based development is the assumption.** Landing works locally. A PR is
not the default unit of bookkeeping: gates, register and receipts are already
here. The one use of a remote branch is **offload**:

1. Push the integration branch.
2. Let heavy, CI-level tests run on the remote's machines.
3. Read the result back as the gate's receipt.

The same command is the CI merge gate (NS-27).

## The ladder: escalate only when stuck

Every rung *proposes*, and only gates *dispose*. A model's output never lands
until the rung-0 gates pass on it.

| Rung | Who | Used for | Cost |
| --- | --- | --- | --- |
| 0 | pure Haystack | rebase, batch, bisect, merge drivers, gates | CPU |
| 1 | local model (gpt-oss-20b on LM Studio) | classify a failure (flaky? which lane?), resolve a small textual conflict, write a landing summary, triage notes (NS-68) | local GPU |
| 2 | frontier agent (claude / codex profile) | a **rebasing agent** in the conflicted lane: "rebase onto main; the conflicts are …; the gate said …"; a failed lane goes back to its agent (NS-30) | metered |
| 3 | a person | anything that still fails | attention |

Policy lives in `.haystack`:

```toml
[ladder]
local = { endpoint = "http://127.0.0.1:1234/v1", model = "openai/gpt-oss-20b" }
frontier = "claude"                       # an [agent.*] profile
frontier_budget_usd_per_day = 5           # rung 2 stops here and asks a person
local_for = ["classify", "summarize"]     # task kinds trusted to rung 1 today
```

**Measured, not hoped.** Every rung-1 attempt is a *trial*. A trial records the
task kind and whether the gates accepted the result. That makes the local
model's quality an ordinary **measure** (`local_success:conflict`,
`local_success:classify`), with history, trends and bounds in gates:

- **Graduation.** A task kind moves into `local_for` when its success rate
  holds over N trials. Until then, rung 1 runs in **shadow**: it attempts the
  task, the result is recorded, and rung 2 does the real work.
- **Spend as a measure.** Frontier spend is also a measure, with a gate bound:
  `measure:frontier_usd_7d <= 20`.

## Testing

| Tier | What runs | When |
| --- | --- | --- |
| 0 | Scripted git scenarios in drydock fixtures: clean batch, culprit lane, register-row conflict, lockfile conflict, true conflict. Rung 0 end to end; rungs 1 and 2 use fake profiles. | every `bun test` |
| 1 | The same scenarios with gpt-oss-20b at rung 1; prints success rates per task kind | `bun run test:local` |
| 2 | One true conflict through a frontier rebasing agent | rarely, by hand: `test:frontier` |

The tier-0 scenarios double as the trials' answer key. They also become the
benchmark for any local model we try next.

## Slices, in order

1. **Register merge driver.** It's small, removes today's most common conflict,
   and is useful immediately.
2. **`hs lane`.** List and adopt existing worktrees; make new lanes (clone or worktree by size).
3. **`hs agent run --lane`.** The actor's code moves here. `hs listen` calls it.
   `needle apply` becomes `hs land` of one lane.
4. **`hs land` rung 0.** Rebase, speculative batch, gate, fast-forward, receipt.
5. **Bisect** (NS-26).
6. **Ladder rung 1** with trials and measures, in shadow. Tier-1 tests run on gpt-oss-20b.
7. **Rung 2: the rebasing agent and the repair loop** (I-4, NS-30).
8. **needle delegates.** Its queue dispatches `hs agent run`, and its landing
   view shows `hs land` (NS-28).

## Decided (NS-24)

1. **Working copies:** an isolated clone under 10 MB, a worktree above it, and
   existing worktrees adopted.
2. **Landing:** rebase and fast-forward by default. The strategy is configurable.
3. **Trunk-based development:** landing works locally. Remote branches are used
   only to offload heavy CI.
4. **Still open:** the frontier budget. Until it is decided, rung 2 asks a person
   before it starts.
