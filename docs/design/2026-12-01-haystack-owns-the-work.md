# Haystack owns the work: lanes, agents, landing, and the ladder

_Status: proposed, 2026-12-01. Answers most of NS-24. Decisions marked **Decide** belong to the owner._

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

A **lane** is one piece of work. It has:

- a branch, `lane/<id>`, in the real repository
- a base commit
- an owner: a person or an agent profile
- usually a register item
- a working copy

```
hs lane new NS-77 [--from main]      branch lane/ns-77 + working copy; prints its path
hs lane list                         every lane: base, ahead/behind, owner, item, gates, conflicts
hs lane rm NS-77                     remove the working copy; keep or delete the branch
```

Lane state lives in `.git/haystack/lanes.json`. Like receipts and readings, it
belongs to the clone and is never committed.

**Working copies differ by who works in them** (**Decide**):

- **A person's lane** is a real `git worktree`. It's fast and familiar.
- **An agent's lane** is an isolated clone that Haystack fetches back. A worktree
  shares the real `.git`: hooks, config, refs and remotes. An agent there could
  rewrite a hook or push, and NS-10 shows the allowlist is not a boundary.
  - So the agent gets `git clone --local` with no remote.
  - The agent may commit freely inside that clone.
  - When the agent finishes, *Haystack* runs `git fetch <clone> HEAD:lane/<id>` from the real repository.
  - The agent never touches the real `.git`, and you still get real branches and commits.
  - The cost is a few seconds per lane, and `--local` hardlinks the objects.

This replaces today's copy-and-diff. The agent's commits survive as history you
can `git log`, check out, and turn into a PR.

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
hs land NS-77 NS-81 NS-83 [--into main] [--dry-run]
```

The landing procedure is deterministic, with no model involved:

1. **Rebase** each lane onto the target in a scratch integration worktree.
2. **Batch speculatively.** Stack the lanes on the target in one integration branch, then run the
   landing gate (`[gate.land]`, defaulting to `verify` plus `repo:test`) once.
3. **If the gate passes,** fast-forward the target and close the lanes' register items. With
   `--commit-style merge`, Haystack writes merge commits instead.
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
2. **`hs lane`.** Branches and working copies, with the person/agent split above.
3. **`hs agent run --lane`.** The actor's code moves here. `hs listen` calls it.
   `needle apply` becomes `hs land` of one lane.
4. **`hs land` rung 0.** Rebase, speculative batch, gate, fast-forward, receipt.
5. **Bisect** (NS-26).
6. **Ladder rung 1** with trials and measures, in shadow. Tier-1 tests run on gpt-oss-20b.
7. **Rung 2: the rebasing agent and the repair loop** (I-4, NS-30).
8. **needle delegates.** Its queue dispatches `hs agent run`, and its landing
   view shows `hs land` (NS-28).

## Decide

1. **Agent working copies.** Isolated clone fetched back (recommended), or a real worktree?
2. **Landing shape.** Rebase and fast-forward for linear history (recommended), or merge commits?
3. **Where landing lands.** Local `main` first, with GitHub PRs as a later provider? Recommended.
4. **Frontier budget.** The daily cap, and whether rung 2 may start without a person's OK.
