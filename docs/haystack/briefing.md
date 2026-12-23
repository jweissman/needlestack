# The operator briefing

`hs stats attention` says what needs a person, what is ready and what moved, in one screen
([issue 10](https://github.com/jweissman/needlestack/issues/10)). A part with nothing in it is left out, and so is what is as it should be.

```
ATTENTION  2 things need you  kyrie
  needs    Checks fail at this revision: pin: X-3 does not hold (and 1 more)  → hs verify
           Decide X-4: choose a licence (holds 3 items back)  → hs decide --grep X-4
  next     mend main: trunk is red since 3h ago  → hs landing queue
  trunk    red since 3h ago, recorded 1h ago at abc1234
  lanes    1 open · 1 refused
  queue    2 queued · 1 held
  ready    X-1 add fruit (P1, in sprint S-2, no owner)
  landed   lane1 3h ago: closed X-7
```

- **needs**: checks that fail here, P0 work, a landing refused until a person approves it (while its branch stands where it was judged), a
  provider that failed, and the questions that wait for a ruling, those that hold others back first.
- **next**: the smallest safe next action, where the needs do not already say it. **trunk** is shown when it is red.
- **ready**: the plan's first three items with why they rank there. **landed**: the last day's landings and what they closed.
- **watching**: what is not wrong yet.

`hs attention owners` says whose the open work is: a named owner, `agent`, `human` and no owner at all are counted apart, since nobody's work is
not a person's. `--json` carries everything, the whole briefing below as `briefing` included.

## What the briefing reads

| Line | From | Never |
| --- | --- | --- |
| `trunk` | the newest receipt of the `[land] trunk_status` task, with its age. Exit 0 is green, exit 1 is red (red since the first red of the unbroken run), anything else is unknown. No receipt: `unknown (hs landing run records it)`; no task declared: `unknown (no [land] trunk_status declared)` | runs the task |
| `lanes` | `hs lane list`: open (commits ahead of trunk), landed (the landing mark, nothing ahead), refused (the newest non-dry-run landing receipt that took the lane's current tip and did not land) | |
| `queue` | the landing queue log: counts by state, the first live entry, faults, and the runner's lease holder (pid and age), read from the lease file without taking it. A lease whose process is gone is not shown as held | takes the lease |
| `gates` | each gate's kept evidence (`verify`, and each `[gate.NAME]`): stale when it was taken at a revision other than the current one, a dirty tree included | runs a gate |

It runs nothing heavy: no support task, no test, no network. It reads receipts, kept evidence, the queue log, the lease
file and git refs. A test declares a `trunk_status` task that writes a sentinel file and fails if attention creates it.

## The next line

`briefing.next` names the smallest safe next action, and with it the rows, receipt or queue position that put it
first. The first rule that applies wins, so the same state always gives the same line:

1. **stop the line**: open P0 work (not an initiative, not held).
2. **mend the trunk**: the last recorded trunk status is red, or a queue entry is remote-red.
3. **the queue**: a live runner holds the lease (wait); an entry is held or failed (a person decides); entries are
   queued and no runner holds the lease (`hs landing run --apply`).
4. **ready lanes**: a lane with commits ahead that has not landed and was not refused at its current tip
   (`hs land LANE --dry-run`, with the `land` gate's word at HEAD).
5. **stale gates**: a gate last judged at another revision (`hs gate NAME`, or `hs verify`).
6. **ranked work**: the first agent- or person-workable item of the plan.
7. nothing: it says so.

The signals and the rules are in [briefing.ts](../../apps/haystack/src/briefing.ts), tested in
[briefing.test.ts](../../apps/haystack/src/briefing.test.ts). The kernel does not serve `attention`.

## Only what changed

`hs stats attention --changes NAME` prints what is different since NAME last asked, and nothing at all when nothing is (NS-381). It fits a hook, a
schedule or a chat bridge: send what it prints, and silence costs nobody anything. The MCP tool `attention` takes the same name as `changes`.

```sh
said=$(hs stats attention --changes slack) && [ -n "$said" ] && post-to-slack "$said"
```

What counts is a fixed list: an open P0 or P1 item, a landing waiting for approval, trunk turning red or green again, a queue entry held, failed or
remote-red, a gate that changes its word, a provider that fails or falls behind, a mission whose targets all hold, and an open item that leaves the
plan's slice. An age, a count or a new wording is not a change. What could not be read (trunk's CI, a gate, the plan) neither raises an alarm nor ends
one. Each name hears of a thing once; what it was told is in this clone's `.git/haystack/told.json`.

## A receipt speaks for its inputs (NS-429)

Every receipt and kept gate envelope records a digest of the worktree when it was taken (`worktree.ts`: `clean`, or a
hash of the changed and untracked-not-ignored paths and their contents; one `git status`, no whole-tree hashing). `hs stats`
and `hs stats attention` compare it with the digest now. When they differ, `stats` shows the gate as `? verify passed ... for <rev>`
with `current: unknown (worktree changed since <rev>)` (`--json`: `inputs_changed: true`, `current: "unknown"`), the briefing
marks the gate stale, and `attention` lists "Verification is out of date for this worktree" among the needs instead of saying
nothing needs you. Running `hs verify` on the edited tree speaks for it again. A receipt older than the digest is judged by its
revision: taken clean and dirty now is changed.
