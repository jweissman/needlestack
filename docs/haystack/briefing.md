# The operator briefing

`hs stats attention` opens with a briefing (NS-369, the integrator's wishlist, [issue 10](https://github.com/jweissman/needlestack/issues/10)):
what a person needs before choosing what to do, and the one line that says what to do first. `--json` carries it as
`briefing`. The feed below it ("Needs you", "Watching") is unchanged.

```
trunk:  red since 3h ago, recorded 1h ago at abc1234
lanes:  alpha open (2 commits ahead), beta refused (gate-failed in L-7)
queue:  2 queued · 1 held; first Q-1 queued; lease held by pid 4242, 5m ago
gates:  stale at HEAD: land
next:   mend main: trunk is red since 3h ago  → hs landing queue
        because trunk status red since 3h ago, recorded 1h ago at abc1234: repo:trunk failed (exit 1)
```

## What each line reads

| Line | From | Never |
| --- | --- | --- |
| `trunk` | the newest receipt of the `[land] trunk_status` task, with its age. Exit 0 is green, exit 1 is red (red since the first red of the unbroken run), anything else is unknown. No receipt: `unknown (hs landing run records it)`; no task declared: `unknown (no [land] trunk_status declared)` | runs the task |
| `lanes` | `hs lane list`: open (commits ahead of trunk), landed (the landing mark, nothing ahead), refused (the newest non-dry-run landing receipt that took the lane's current tip and did not land) | |
| `queue` | the landing queue log: counts by state, the first live entry, faults, and the runner's lease holder (pid and age), read from the lease file without taking it. A lease whose process is gone is not shown as held | takes the lease |
| `gates` | each gate's kept evidence (`verify`, and each `[gate.NAME]`): stale when it was taken at a revision other than the current one, a dirty tree included | runs a gate |

It runs nothing heavy: no support task, no test, no network. It reads receipts, kept evidence, the queue log, the lease
file and git refs. A test declares a `trunk_status` task that writes a sentinel file and fails if attention creates it.

## The next line

`next:` names the smallest safe next action and, on the line under it, the rows, receipt or queue position that put it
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

## A receipt speaks for its inputs (NS-429)

Every receipt and kept gate envelope records a digest of the worktree when it was taken (`worktree.ts`: `clean`, or a
hash of the changed and untracked-not-ignored paths and their contents; one `git status`, no whole-tree hashing). `hs stats`
and `hs stats attention` compare it with the digest now. When they differ, `stats` shows the gate as `? verify passed ... for <rev>`
with `current: unknown (worktree changed since <rev>)` (`--json`: `inputs_changed: true`, `current: "unknown"`), the briefing
marks the gate stale, and `attention` lists "Verification is out of date for this worktree" under Needs you instead of saying
nothing needs you. Running `hs verify` on the edited tree speaks for it again. A receipt older than the digest is judged by its
revision: taken clean and dirty now is changed.
