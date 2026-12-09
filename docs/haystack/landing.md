# The landing queue

`hs land` lands a batch you hand it in one invocation. The landing queue is the other half: reviewed changes
*waiting their turn*, kept durably, so what is next to land, and why, is something you can read rather than
remember. It is not Needle's queue: that holds work waiting for an agent; this holds exact commits waiting to land.
Its commands are `hs landing ...`, to keep the two apart.

## What is there now (NS-362)

```sh
hs landing enqueue alpha --tag mend --reason "repairs main" --apply
hs landing enqueue beta,gamma --batch --reason "gamma needs beta" --apply
hs landing queue                    # in order: id, state, refs at exact SHAs, tags, age, reason
hs landing hold Q-3f9a1c --reason "waiting on review" --apply
hs landing resume Q-3f9a1c --apply
```

- **Entries.** Each has a stable id, the time, who enqueued it, its refs, the trunk, its tags and a reason. A ref is
  a lane id (or its register item), a branch, a tag or a SHA, resolved to the exact commit *when it is enqueued*; the
  queue shows the SHA, so a branch that moves later is not what the entry means. Several refs with `--batch` are one
  ordered entry, stacked and gated together; without it each ref is its own entry. Tags are declared with `--tag`,
  never inferred from a name.
- **States.** queued, held, gating, landing, waiting-for-ci, landed, failed, remote-red. Today only queued and held
  are reached (by enqueue, hold and resume); the rest are the states `hs landing run` will move entries through.
  The transitions each state allows are in `landing-queue.ts` (`NEXT`).
- **The log.** `<git common dir>/haystack/landing-queue.ndjson`, appended, never rewritten, so the main checkout and
  every linked worktree see one queue. An entry's state is what replaying its transitions (`at`, `by`, `from`, `to`,
  `reason`) gives. A line that is cut short or edited by hand, or a transition that does not follow from the state
  before it, is reported as a fault by `hs landing queue` (exit 1), `--json`, the MCP tool and `hs stats`; it is
  never dropped quietly, and a transition that does not follow is not applied.
- **Order** is enqueue order. `--reason` records why an entry sits where it does.
- **Read only where it should be.** `queue` reads. `enqueue`, `hold` and `resume` are dry runs unless `--apply`, and
  `hs steward`'s read grant reaches only the reads. The MCP server has a `landing_queue` read tool and no way to
  enqueue. `hs stats` adds one line (`landing  2 queued · 1 held`) only when something waits. Enqueueing, running
  and landing are separate grants.

## What landed (NS-416)

```sh
hs landing history                  # the last 7 days, newest first
hs landing history --days 1         # what landed today
hs landing history --since v0.4 --json
```

Read from the landing receipts, `<git common dir>/haystack/landings/*.json`, which `hs land` writes for every
landing, landed or not. Each entry gives when, the status (landed, gate-failed, dry-run, ...), the lanes or branches it
stacked, the register items it closed (or, when it did not land, proposed), the gate's name and verdict, and the head SHA. `--days N` and `--since REF` (the
committer time of a branch, tag or SHA) set the start; `--json` gives the same fields. The time is the landing's own
(`at`); the receipt does not record how long the gate took. A receipt that cannot be read is skipped. Nothing is written.

## What closes (NS-419)

`hs land` closes the register item of each landed lane, and every open item that a landed commit's subject *leads
with*: a leading list (`NS-411, NS-412 and NS-413: ...`) or a clause after `; ` (`NS-388: ...; NS-389: ...`), in the
register's own id prefixes. An id mentioned mid-sentence is never closed; an id the register lacks is ignored and
reported as a `warning:` line. The landing commit, the receipt's `closed` list and the `closed:` line name them all.

**The gate judges what is published (NS-397).** The closures are staged as a commit on the candidate *before* the
gate runs, so the landing gate sees the register as it will be on trunk, and trunk moves to exactly that judged head.
Every bisect trial stages only its own subset's closures. The receipt's `judged` is the revision the gate ran on and
equals `head`; `hs land` aborts rather than publish a head that differs.

**Proposed is not closed (NS-422).** The receipt keeps `proposed` (the closures staged in the candidate) apart from
`closed` (applied to trunk), which is set only after trunk actually moved, so it is empty unless the status is
`landed`. `hs landing history` and `hs register history` show a closure on a landing that did not land as
`proposed`, never `closed`; an older receipt with a `closed` list and another status is read the same way. Before
publishing, `hs land` also refuses when an untracked file in the main worktree is one the candidate would write (it
would otherwise end as `ff-failed`).

## What is coming

- **NS-363, `hs landing run`:** takes a lease, checks trunk status before each entry, lets a `mend`-tagged entry
  proceed against a red trunk, hands each entry to the repository's declared landing capability, moves it through
  gating, landing, waiting-for-ci, landed, failed or remote-red, and resumes after a stop.
- **NS-364:** a fixture with a fake remote CI, so the whole journey is tested without a network.
- **NS-380:** batch suggestions, later.

## The landing gate includes parity (NS-420)

`[gate.land]` requires `repo:parity` (`scripts/parity-gate.ts`): it builds hsr and runs the kernel suite and the porcelain comparison against it, the same two CI's `hsr` job runs, so a change that makes hs and hsr answer differently fails in the lane, not on main. It always runs (a gate has no per-path conditions; cargo's incremental build keeps it cheap when nothing changed). Without cargo the result is exit 3, unknown, never a pass.
