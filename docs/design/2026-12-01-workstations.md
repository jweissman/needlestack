# Workstations: a small open plan instead of a copy per job

> Current for working copies. Agent-driving work (`hs work`, `hs agent run`) is held (docs/decisions/2026-12-09-haystack-alone.md).

_Status: accepted direction, 2026-12-01. Simplifies NS-96 (lanes), NS-97
(`hs agent run`) and NS-133 (`hs work`). Fixes NS-101._

## The process today, step by step

| # | Step | Who | What it leaves on disk |
| --- | --- | --- | --- |
| 1 | `needle steer` or `dispatch` queues a job | needle | a row in `.needle/needle.db` |
| 2 | `hs listen` claims it | worker | nothing |
| 3a | **No lane:** `prepareWorkspace` copies the whole working tree to `$TMPDIR/needle-job-N-*`, runs `git init` and commits a baseline | actor | **a full copy, never deleted**, plus `needle-job-N-*.mcp.json` holding a job token that has since expired |
| 3b | **Lane** (`hs agent run --lane`, `hs work`): `hs lane new` clones into `.git/haystack/lanes/<id>` | actor | a clone. It is removed after `hs work` lands it, and kept when work escalates |
| 4 | The agent runs, and its notes are lifted out | agent | edits in the copy or lane |
| 5 | The gates run in the copy or lane | worker | test temp directories (see below) |
| 6 | The receipt goes to needle; the patch is stored in its database | worker | nothing; **the copy is no longer needed** |
| 7 | A person runs `needle apply`, or `hs land` | person / hs | `hs land` makes an integration worktree and removes it in `finally` |

**Measured on 2026-12-01.** `$TMPDIR` held:

| What | Where it came from | How much |
| --- | --- | --- |
| `needle-job-*` copies | about 900 of 939 from the e2e suite (jobs numbered 1 and 3), the rest from real jobs | 939 copies, 265 MB |
| `needle-job-*.mcp.json` files | | 1,068 |
| Leftover unit-test repositories | nine test files never remove theirs | `hs-lanes` 276, `pins` / `pins-run` 175, `hs-land` 76, `hs-ci` 59 |

## What is wrong with it

1. **Two ways to give an agent a place to work** (3a and 3b), with
   different cleanup rules.
2. **Copies are made per job and never reclaimed.** Disk grows with the number
   of jobs, not with how much work runs at once.
3. **Nothing bounds concurrency at the place where it costs something.**
   needle's backpressure (one job in flight) is a policy, not a property of
   the machine.
4. **Tests leak.** No check would notice.

## The open plan

A repository has a small, fixed number of **workstations** (cubicles). Builders
lease one for one piece of work, and give it back when the work is checked in.

```toml
[work]
stations = 2            # how many builders can work at once in this repository
lease_minutes = 60      # a lease that stops heart-beating for this long is reclaimed
```

- **A workstation** is a persistent working copy at
  `$TMPDIR/haystack-lanes/<repo>-<hash>/station-<n>` (never under `.git`, where agents' tools refuse to write; never inside the working tree).
  - Under 10 MB it is a clone with no remote; above that, a worktree (the
    NS-24 rule).
  - It is created once, with dependencies linked once.
  - It is **reset, not recreated**, for each lease: fetch the trunk, put the
    item's branch on it, and run `git clean -fdx` while keeping
    `node_modules`.
  - Disk use is `stations × repository size`, no matter how many jobs run.
- **A lease** records the station, the item, the **builder**, when it started,
  its heartbeat and when it expires.
  - The builder is the agent session that does the work. It wears a pals face
    (🦋 earnest-butterfly). The lease goes to the builder, not to a pal:
    pals still only talk.
  - Leases live in `.git/haystack/leases.json`, and each one shows in the lobby
    as "🦋 earnest-butterfly at station 2: NS-145".
- **Checked in means given back.** Leases end in only three ways:
  - **Landed:** `hs land` succeeded. The branch is deleted, because trunk has
    the commits.
  - **Returned:** rejected, failed or escalated. The branch is kept for a
    person (`lane/<item>`). The station is reset either way.
  - **Reclaimed:** the heartbeat stopped. The sweep treats it as returned.
- **A free station is what "a free worker" means.** `hs work` and
  `needle point` look for a free station; with none free, work waits. Limiting
  work and finding a free worker become the same check.

## Never trash the disk

- **`hs sweep`** removes:
  - expired leases;
  - stations above the configured count;
  - legacy `needle-job-*` copies and their `.mcp.json` files;
  - Haystack's stray temporary directories.

  It prints what it reclaimed. needle's daily support schedule runs it.
- **A measure and a ratchet:**
  - `workspace_bytes` measures stations, leftover lanes and temporary copies.
    A gate can bound it, for example `measure:workspace_bytes <= 500000000`.
  - `temp_leaks` is a ratchet at zero: after `bun test`, no test may leave a
    temporary directory behind. It is an existence test, so a new leaking
    test fails the gate.
- **MCP configs** live inside the station's private folder and are deleted
  when the lease ends. Their tokens are already dead by then.

## Is this over-complicated?

No. It is fewer concepts than today:

| Today | The open plan |
| --- | --- |
| job copy, lane, integration worktree | a station (plus the integration worktree, which is already cleaned) |
| per-job temp directories | a fixed number of stations |
| backpressure settings in needle | the number of stations |
| cleanup rules per path | a lease ends in three ways |

## Slices

1. **`hs sweep` and the one-time cleanup (NS-146).** It reclaims what has already
   leaked, and the daily schedule runs it.
2. **Test hygiene (NS-147).** The nine leaking test files clean up after
   themselves, and the `temp_leaks` ratchet holds them to it.
3. **Stations and leases (NS-145).**
   - `hs station list|reset` and the lease file.
   - `hs agent run` and `hs work` lease a station instead of making a lane.
   - The actor's `prepareWorkspace` copy is retired.
4. **needle reads stations** for "is there a free worker?". This folds into
   NS-124 and NS-125.
