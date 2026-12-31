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
hs landing retire Q-3f9a1c --reason "superseded by #42" --apply   # give an entry up for good
```

- **Entries.** Each has a stable id, the time, who enqueued it, its refs, the trunk, its tags and a reason. A ref is
  a lane id (or its register item), a branch, a tag or a SHA, resolved to the exact commit *when it is enqueued*; the
  queue shows the SHA, so a branch that moves later is not what the entry means. Several refs with `--batch` are one
  ordered entry, stacked and gated together; without it each ref is its own entry. Tags are declared with `--tag`,
  never inferred from a name.
- **States.** queued, held, gating, landing, waiting-for-ci, landed, failed, remote-red, unpublished, retired. Enqueue,
  hold, resume and retire reach queued, held and retired; `hs landing run` (below) moves entries through the rest.
  **Retire (NS-593)** gives an entry up for good: `hs landing retire ID [ID …] --reason R [--apply]` moves a queued,
  held, failed, remote-red or unpublished entry to `retired`, which is terminal and refused for gating, landing,
  waiting-for-ci and landed ones. A retired entry is hidden like a landed one (`--all` shows it) and no longer counts as
  waiting or blocked. It is never a delete: the transition is appended with its reason and the entry stays in the log.
  A failed entry is over too once a later one took its place (NS-958): its lane was enqueued again, or the same commits landed or
  are queued. A failed batch is over only when every lane in it was. `--all` shows it with `over: Q-… took its place`, `--json` as `replacedBy`.
  The transitions each state allows are in `landing-queue.ts` (`NEXT`).
- **The log.** `<git common dir>/haystack/landing-queue.ndjson`, appended, never rewritten, so the main checkout and
  every linked worktree see one queue. An entry's state is what replaying its transitions (`at`, `by`, `from`, `to`,
  `reason`) gives. A line that is cut short or edited by hand, or a transition that does not follow from the state
  before it, is reported as a fault by `hs landing queue` (exit 1), `--json`, the MCP tool and `hs stats`; it is
  never dropped quietly, and a transition that does not follow is not applied.
- **Order** is enqueue order. `--reason` records why an entry sits where it does.
- **Read only where it should be.** `queue` reads. `enqueue`, `hold`, `resume` and `retire` are dry runs unless `--apply`, and
  a read grant (`hs mcp --grant read`) reaches only the reads. The MCP server has a `landing_queue` read tool and no way to
  enqueue. `hs stats` adds one line (`landing  2 queued · 1 held`) only when something waits. Enqueueing, running
  and landing are separate grants.

## Where the time goes (NS-612)

Landing throughput is measured by phase before anything is optimized. Each entry `hs landing run` works records, in
milliseconds, on the transitions that end each phase: the machine **slot wait**, the **candidate** preparation (stacking
and the worktree's setup, up to the first gate attempt), each **gate attempt** (a stalled-machine retry and a bisect
trial are attempts of their own), the **publish** push, and the **CI** waits. `hs landing queue` shows them under each
entry it lists (`time: slot 0.0s · prepare 12s · gate 1m38s · publish 2.1s`) and, after the list, the median of each phase
over the last 20 timed entries (`--all` lists landed ones; the median counts them either way; `--json` carries `phases` per
entry). An entry's phases are the merge of its transitions'; older entries have none.

**Concurrent writers.** A transition's validation and its append happen under a lock on the log
(`landing-queue.ndjson.lock`, held for one read and one append, broken when its process is gone or after 10 s), so a hold
and a runner's update cannot both act on one prior state: the second finds the state the first left and is refused.

## What landed (NS-416)

```sh
hs landing history                  # the last 7 days, newest first
hs landing history --days 1         # what landed today
hs landing history --since v0.4 --json
```

History is local to this checkout (NS-429): receipts live under `.git`, so a fresh clone has none. The output says so, and
lists the closures it can recover from git (`Land ID: close its register item` commits with no receipt here) as
`recovered from git`; in `--json` those rows carry `source: "git"` (receipted ones `source: "local"`). Only closures are
recovered, not gates or stacked lanes.

Read from the landing receipts, `<git common dir>/haystack/landings/*.json`, which `hs land` writes for every
landing that was attempted (a dry run, `hs land --dry-run`, writes none: see "Predicting a landing"). Each entry gives when, the status (landed, gate-failed, dry-run, ...), the lanes or branches it
stacked, the register items it closed (or, when it did not land, proposed), the gate's name and verdict, and the head SHA. `--days N` and `--since REF` (the
committer time of a branch, tag or SHA) set the start; `--json` gives the same fields. The time is the landing's own
(`at`); the receipt's `timing` (NS-612) records the slot wait, the candidate preparation and each gate attempt, in milliseconds. A receipt that cannot be read is skipped. Nothing is written.
A receipt keeps what the gate saw once, in `gate.evidence.observations`, which its verdicts cite by id (NS-1107):
`gate.requirements` says how each ended. Receipts written before still carry the observations there too.

## The same gate in CI (NS-27)

The workflow `hs ci --workflow` writes runs `hs gate land --pure` where a landing gate is declared (`[gate.land]`, or the one `[land] gate`
names), and `hs verify --pure` where none is, so a pull request is not green in CI and then refused by `hs land` for a requirement CI never
ran. It is the same requirements, not a landing: nothing is stacked on a newer trunk, no register item is closed, `[land] setup` and
`offload` are not run, and a test that fails once fails (no flake retry).

This repository's workflow is hand-kept beyond that. `repo:parity` needs a Rust build, which the `hsr` job has, so that job runs
`scripts/parity-gate.ts` and the gate's job says `HS_PARITY_JOB=hsr` and does not build a second time. Both jobs must be required for a merge.

## Bounds only the release holds (NS-762)

After its gate passes, in a dry run too, `hs land` warns of each `measure:` bound of `[gate.release]` that the batch does not hold:

```text
  warning: the release would refuse this: source_lines is 37104 lines, and [gate.release] requires measure:source_lines <= 37000
```

It never refuses. It looks only where looking is cheap: a reading already taken at that revision, or a measure whose command took little
when it last ran here (`hs measure`, or the release gate, records that), within a second in all. A measure that is dear, or was never run
in this clone, is not looked at and not mentioned.

## Predicting a landing (NS-451)

Before asking to land, a lane runs the landing gate's exact checks:

```sh
hs land --dry-run          # in the lane: this lane, stacked on trunk, through the land gate
hs land NS-9 --dry-run     # from anywhere: the named lane (or lanes, as a batch)
hs land --dry-run --no-gate   # about a second: only what would be refused before the gate
```

It is the real landing minus the last step: the same integration worktree, strategy, batch, register closures and
gate, so a failure names the same requirement (`gate: ...`) a landing would. It moves no trunk, closes no item, changes
no lane and writes no receipt, so `hs landing history` and `hs stats` never count it. A refusal says under each failed
test its error, and whether it failed here before: the tests that failed in a landing or a dry run are kept, the
newest only, in `<git common dir>/haystack/landing-failures.ndjson` (NS-1106). Uncommitted changes in the
lane are named in the output (`warning: lane X has uncommitted changes (...)`), because they do not land and the
verdict does not include them. With `--no-gate` it stops where the gate would start (NS-873): it lists what a landing would
refuse for certain (an item outside the sprint, a loosened gate, lost identities, deleted files), or says that nothing
does and that the gate was not run. Ask it before you run a suite on a stack of lanes. With no name, outside a lane, it is an error. `hs lane add` prints the reminder (just before the path, which stays the last line).

**The integration worktree is prepared (NS-557).** A fresh worktree has none of the checkout's git-ignored files
(`node_modules` above all). `hs land` and `hs landing run` prepare it from the repository's own config, once per landing,
after the batch is stacked and before the gate's first requirement:

```toml
[land]
setup = "bun install --frozen-lockfile"  # a declared command, run once in the worktree: the safe default
# or, faster, when nothing in setup writes there:
# link = ["node_modules"]               # dependency directories, symlinked from the main checkout
```

`link` and `setup` mean what they mean under `[adopt]`. If `[land]` sets neither, `[adopt]`'s are used, so a repository
that configured `hs adopt` gets the same preparation at landing; if `[land]` sets either, `[adopt]`'s are not mixed in.
Bisect trials only reset tracked files in the same worktree, so setup does not run again for them. Progress prints
`prepare: linked node_modules, setup 4.1s` and the receipt keeps it (`prepare`). A failing setup fails the landing as
`setup-failed` ("setup failed" with the tail of its output), gates nothing, and is not blamed on a lane.

`link` is for dependency directories only. A workspace package that `node_modules` links to a path in the checkout
(`node_modules/kyr-lang -> ../packages/kyr-lang`) is taken from the worktree itself, so the gate runs the batch's own
source and never the main checkout's (NS-810); the progress line names it: `prepare: linked node_modules, with
packages/kyr-lang from the worktree itself`. `hs lane add` links `node_modules` the same way. The top level, the
`@scope` directories and `.bin` are looked at. A batch that adds a workspace package or changes the lockfile still
needs `setup` (an install in the worktree), because the main checkout's `node_modules` does not know of it.
Don't link a directory that `setup` writes to: a link is the main checkout's own directory, so an install in the
worktree would rewrite the main checkout's `node_modules` with the batch's lockfile.

## Where lanes are kept

New lanes live in a steady folder, not `$TMPDIR` (macOS cleans that while an
agent works). By default that is `<repo>.lanes/<id>` beside the repository; it is
not under `.git` (agents' tools refuse to write there) and not inside the working
tree. `[lanes] root = "PATH"` (relative to the repository root, or absolute;
`~` expanded) puts them elsewhere. Lanes made under an older root keep working:
each lane records its path.

## A lane without the big directories (NS-563)

```toml
[lanes]
without = ["assets"]
```

`hs lane add` then makes each working copy without those paths: a sparse checkout for that copy alone, so no other checkout changes, and git does not
take the files for deleted. `--without PATH` names others for one lane, and `--full` leaves nothing out. A check that needs those files must run elsewhere: the landing gate's
own worktree has them all.

## A lane moves to a new base (NS-931)

`hs lane onto REF LANE` moves a lane's own commits onto `REF`, and every lane stacked on it after it. In a lane's working copy, `LANE` may be left out. It is a dry
run until `--apply`.

- **Its own commits** are those after the commit it was cut from. Where the lane under it was amended, that is what that lane held before (its
  reflog); where it landed, it is the tip that landed, also when the landing squashed it. So nothing is applied twice.
- **What does not apply** is put back as it was, with the commit and its files named, and so is each lane that stands on it (exit 1). Rows of the register merge by
  id, as in a landing.
- **Refused:** a lane that stands on one which has not landed (move that one, and both go). **Left where it is, and named:** a lane that is queued to land, has
  uncommitted changes or holds a merge.

Each line gives the tip a lane had, to take it back with `git reset --hard`.

## The scenarios a landing is tested on (NS-100)

Each is real git in a temporary repository. Files are in `apps/haystack/src`; a name is cut where it says enough.

| Scenario | Held by (file › test) | Trunk | Lanes | Said |
| --- | --- | --- | --- | --- |
| Clean batch | `land.test.ts` › a clean batch of lanes is stacked, gated once... | both, rebased on the moved trunk, no merge commit; gated once | stacked | landed, no LEFT OUT; receipt |
| | `landed-lanes.test.ts` › two lanes landed with rebase-ff show +0 landed | | marked landed, +0 | `lane list` says landed |
| Culprit lane in a batch | `land.test.ts` › a failing gate is bisected to the culprit...; bisect finds every culprit... | the others only, exactly the set last gated | culprit, with the gate | `culprit bad` |
| | `land.test.ts` › the landing commit closes the landed lanes' register items, not the culprit's | the culprit's item stays open | | `closed:` names the others |
| | `landed-lanes.test.ts` › a culprit, ... a deferred lane stay un-landed | | still ahead, unmarked | |
| Register rows, different | `register-merge.test.ts` › hs land stacks two lanes that each touch a different register row | both rows | both stacked | |
| Register rows, one row changed twice | `register-merge.test.ts` › ...changed one row differently... | the first one's row, no markers | second left out, still ahead, untouched | names the register |
| Lockfile, no rule | `land-merge.test.ts` › a lockfile both sides changed conflicts and is named... | the first one's | second left out, branch untouched | names the lockfile; LEFT OUT |
| Lockfile, `make:` rule | `land-merge.test.ts` › ...made again, without the lane the gate throws out | made from what lands, clean tree | culprit out, others stacked | |
| | `land-merge.test.ts` › a commit that only rewrote a file the batch makes... | the lane's other commits | stacked | |
| True conflict | `land-merge.test.ts` › any other file still conflicts... | nothing of the lane left out | conflict | names the file |
| | `landed-lanes.test.ts` › a lane that truly conflicts with trunk... | unmoved, item open | still ahead, clean | nothing to land, the file |
| | `landing-partial.accept.test.ts` (three tests) | the lanes that stacked | left out, queued again as its own entry | PARTLY landed, LEFT OUT, why, in the run, queue and history |
| | `land-moved.test.ts` › a real conflict stops | keeps the moved commit | branch kept | not landed |
| Culprit and conflict | `land.test.ts` › a failing gate is bisected...; a conflicting lane is set aside | the good lanes | one culprit, one conflict | both |
| Culprit and register clash | `land.test.ts` › NS-100: a culprit and a register-row clash... | good rows and closures only; the left-out lane then lands as it is | untouched | that it applies without the culprit: land it again |

## Two lanes that changed the same file

Register rows merge by id. Any other file that two lanes changed in the same place leaves the second lane out, and the landing names the
file: `does not apply on the batch with rebase-ff: test/traces.test.ts`. Where the answer is always the same, say it once, by path:

```toml
[land.merge]
"doc/**/*.feature" = "union"            # both sides' lines
"test/fixtures/**" = "lane"             # the file of the lane being landed
"feature-map.md" = "trunk"              # what trunk and the lanes before it have
"ratchets.json" = "hs register merge --ratchet lower --bar main:ratchets.json %O %A %B"   # a command: base, batch, lane; the result goes in %A
"web/bundle.js" = "make: bun scripts/build-web.ts"                      # a generated file, and what writes it
```

Patterns are those of `.gitattributes`, and the last that matches wins. A command that exits other than 0 leaves the lane out. A
file one side deleted always does.

A file with a `make:` rule never clashes: while the lanes are stacked it takes any side, and then the command runs once on the whole batch, in the
integration worktree after `link` and `setup`, however many files it writes. What changed is committed (`Make web/bundle.js again`) before the gate,
so the gate judges the files that land, and so it does in each bisect trial. `hs assess` reads the same rules (NS-371): a change to such a file is
listed as generated, with the command that writes it, and never as code no proof covers. The commands are trunk's, not the batch's. One that fails, or changes a tracked file its rules
do not name, stops the landing as `setup-failed`.

## Rows to read again (NS-564)

A landing names the items whose words cite a test file it changed or removed: `read again: NS-12 NS-40 (open) name test/lamp-oil.test.ts`. A test rewritten
under a later ruling can leave the row it closed saying the opposite. A row cites a file by its name, or by its stem where that has two words or
more (`lamp-oil`). It is said, never refused; the receipt keeps it as `again`. `hs register set ID --append TEXT` adds a word to such a row.

## What closes (NS-419)

`hs land` closes the register item of each landed lane, and every open item that a landed commit's subject *leads
with*: a leading list (`NS-411, NS-412 and NS-413: ...`) or a clause after `; ` (`NS-388: ...; NS-389: ...`), in the
register's own id prefixes. An id mentioned mid-sentence is never closed; an id the register lacks is ignored and
reported as a `warning:` line. The landing commit, the receipt's `closed` list and the `closed:` line name them all.

**What a close says (NS-953).** The same commit's body may hold `Shown-by:` and `Left:`, which the item's state cell keeps. With
`[register] closes_say` a landing without them is refused before the gate ([register](register.md)).

**The gate judges what is published (NS-397).** The closures are staged as a commit on the candidate *before* the
gate runs, so the landing gate sees the register as it will be on trunk, and trunk moves to exactly that judged head.
Every bisect trial stages only its own subset's closures. The receipt's `judged` is the revision the gate ran on and
equals `head`; `hs land` aborts rather than publish a head that differs.

**Gate order and bisect trials (NS-525).** A gate runs its built-in requirements (lint, pins, ratchets, boundaries,
register rules) first, then its `repo:TASK` requirements shortest recorded time first; a task's time is recorded in the
clone's `haystack/durations.json` (shared by its worktrees) whenever it runs in a gate. In a collect gate times within 1 s tie and keep
declared order (a fail-fast gate treats only 40 ms as a tie, to stop early), and a task never timed ties with everything, so a first run keeps declared order. The receipt still
lists requirements as declared; fail-fast stops at the first failure in run order and the rest are "blocked by" it.
Bisect trials are always fail-fast, whatever the gate's mode (a trial needs only pass or fail; the full gate on the
whole batch keeps its own), and each says what it gates on stderr as it starts: `bisect: gating 2 of 3 lanes (ok1, bad)`.

**A gate that fails on trunk itself (NS-601).** When a batch fails its gate, hs gates trunk alone before it bisects (once per trunk sha). If trunk fails too, no branch is to blame: nothing is bisected or left out, nothing lands, the entry stays whole and `failed` with why `the gate fails on main itself, before any branch: repo:test: <last stderr lines>`, a `next:` line says to run the failing requirement on main (`hs support test`, `hs gate land`), and `hs next` offers that fix. Fix main, then `hs landing resume ID --apply`. A failed task's reason is its last stderr lines, else its stdout's (npm prints its banner on stdout and the real error on stderr).

**One lane that fails (NS-682).** When the batch holds one lane there is nothing to bisect, so trunk is asked only what the lane failed: a suite by the files that failed in it (each run by the task's `alone`, when it names one and at most ten files failed), and not the ratchets read from that suite. A file trunk does not have is the lane's own, and trunk is not asked. The run says what it asks: `asking main@… only what the lane failed: repo:test (t.test.ts)`. A batch of several lanes still gates trunk whole, because a bisect needs a trunk known to pass. Set `mode = "fail-fast"` on the landing gate to stop the first run at its first failure too; `collect`, the default, reports every failure in one run.

**Proposed is not closed (NS-422).** The receipt keeps `proposed` (the closures staged in the candidate) apart from
`closed` (applied to trunk), which is set only after trunk actually moved, so it is empty unless the status is
`landed`. `hs landing history` and `hs register history` show a closure on a landing that did not land as
`proposed`, never `closed`; an older receipt with a `closed` list and another status is read the same way. Before
publishing, `hs land` also refuses when an untracked file in the main worktree is one the candidate would write (it
would otherwise end as `ff-failed`).

## Running the queue (NS-363)

```sh
hs landing run                     # the plan: what would run, in order; writes nothing, runs no task
hs landing run --apply             # land the queue, then exit
hs landing run --apply --watch --idle 60   # keep taking new entries; exit after 60s with nothing to do
```

```toml
[land]
trunk_status  = "trunk"            # a [support.trunk] task: exit 0 green, exit 1 red, anything else unknown
queue_support = "land-one"         # a [support.land-one] task that lands one entry, given its ref names as "$@"; default: hs land
ci_status     = "ci"               # a [support.ci] task, given a sha as "$1": exit 0 CI green, 1 red, 2 still running, else unknown (NS-558)
ci_poll       = 15                 # seconds between CI checks (default 15)
ci_timeout    = 1800               # seconds a CI wait lasts before the run stops (default 1800)
reverts_days  = 3                  # the reverts guard looks back this many days (default 3; 0 turns it off) (NS-559)
publish       = "push"             # after each landing, git push to trunk's upstream (the only value; never a command)
tidy          = true               # after landing (and publishing), remove the landed lane, as hs lane remove --delete-branch
```

- **One runner per trunk.** The run holds a lease (the NS-423 lock, under the main checkout, so every worktree
  contends for the same one) for as long as it runs. A second `hs landing run --apply` is refused, naming the holder's
  pid and how long it has held it. A dead holder's lease is broken; the plan takes no lease.
- **Before each entry, trunk status.** Read from the `trunk_status` task. Red stops the queue: entries wait, nothing is
  failed, and the run says why. Only an entry tagged `mend` goes ahead on a red trunk. With no `trunk_status`
  declared, or a task that cannot answer (exit other than 0 or 1, refused, timed out), the status is *unknown*: the
  run proceeds and never reports green it has not seen. A task that cannot answer is said. An undeclared
  `trunk_status` is not (NS-618: a setting a new adopter has no reason to know yet): it is recorded in the entry's
  history, and `--verbose` says it, once.
- **A failure a later run hid (NS-690).** The task may print `failed run: …` lines, whatever its exit code: runs that
  failed since the last landing, a later pass or not. `hs land` and `hs landing run` say each before they gate (neither
  stops for it), and `hs next` offers it as a fix until the task is asked again and no longer names it. This
  repository's own is [trunk-status.ts](../../scripts/trunk-status.ts).
- **CI around a landing (NS-558).** With `ci_status` declared (a task, never a built-in call; for GitHub a script over
  `gh run list --commit "$1"`), the run reads CI for trunk's head before gating an entry. Still running: it waits and
  says so, checking every `ci_poll` seconds for up to `ci_timeout`; if trunk moves while it waits it reads the new head.
  Red stops the queue (exit 3), except for a `mend` entry. After a `publish = "push"` it watches CI for the exact pushed
  sha: green lands the entry (the lane is tidied only then), red moves it to `remote-red` and stops (exit 4), and a
  timeout leaves it `waiting-for-ci` and stops (exit 6); running `hs landing run --apply` again resumes the watch without
  landing or pushing twice. A remote that moved after the judgment is still the NS-578 rule above: `unpublished`, re-gate.
  With `publish = "push"` the remote is looked at before the gate too (NS-978): where trunk has commits it lacks, or it has some trunk lacks, the run stops,
  names the push or the pull that brings them together, and leaves the entry queued.
  An unknown answer before the gate proceeds, saying so; after the push it is polled like a running one. Exit codes of
  `hs landing run`: 0 drained or idle, 1 an entry failed, an unpublished entry, a refusal, 3 trunk red before landing,
  4 red after landing or pushing (and while an entry is `remote-red`), 6 CI still running at the timeout, 5 an entry the reverts guard refused (that entry fails; the run goes on).
- **Each entry lands once, by a named route.** `queue_support` if declared (the repository's own procedure stays the
  executor; hs governs and records), else `hs land` (stack, gate once, fast-forward, receipt). Nothing else runs: there
  is no way to hand the run a command. Before it lands, each ref is re-resolved; one that moved since it was enqueued
  fails the entry ("enqueue it again") rather than landing something nobody reviewed.
- **Failure continues; a red landing stops.** A gate or task failure moves that entry to `failed`, with the reason in
  the transition, and the run goes on to the next. After a landing the trunk status is read again: green or unknown
  lands the entry; red, where it was not red before, moves it to `remote-red` and stops the run. While any entry is
  `remote-red` no run proceeds; mend trunk, then `hs landing resume ID --apply`.
- **Resume from evidence.** For local-only runs, ancestry and landing receipts show which changes are already on trunk.
  For publishing runs, the queue records the gate receipt, judged SHA, base and upstream before pushing. It checks the
  upstream ref on restart. If the ref already names the judged SHA, the queue records publication without repeating
  the push. A publishing entry with missing evidence stops for inspection.
- **Publish and tidy (NS-490, NS-578).** `publish = "push"` pushes the saved SHA to the configured upstream branch. It is the queue's (`hs landing run`): `hs land` never pushes, and says so where this is set.
  Trunk must track one (`git push -u origin main` once, or `git branch --set-upstream-to=origin/main main`): without
  it, the run refuses each entry before gating, names that fix, and lands nothing (NS-600).
  The remote must still name the base the gate used. A changed base, unavailable upstream, or rejected push leaves
  the entry `unpublished`. After fixing a transient failure, `hs landing resume ID --apply` retries the saved SHA.
  A changed base requires a fresh judgment before publishing. A task declared through `queue_support` owns its own
  publication. `tidy = true` removes eligible landed lanes and keeps lanes with work that the batch left out.
- **An entry can need its own green CI (NS-556).** `hs landing enqueue REF --needs-ci --apply` (needs `[land] ci_status`)
  makes the run read CI for each of the entry's ref shas, through the same `ci_status` task, before gating it. Still
  running: it waits (every `ci_poll`, up to `ci_timeout`; then the run stops with exit 6 and the entry stays queued). Red:
  the entry fails with the reason. An unknown answer leaves it queued with the reason, and the run goes on to the next
  entry. A dry run reads no CI and says the entry will need it. Lanes left out of a batch keep the flag.
- **The reverts guard (NS-559).** A landing that deletes (not renames) a file trunk touched in the last `reverts_days`
  days (default 3) is refused with status `reverts-refused` and the files named; `hs land` exits 5, and in a queue run
  the entry fails with the reason and the run's exit is 5. A person names it: `hs land LANE --allow-reverts WHY`, or
  `hs landing enqueue REF --allow-reverts WHY --apply`; the receipt records the files and the reason. The check runs on
  the judged batch, so `hs land --dry-run` predicts it. A `queue_support` task lands outside it.
- **A subject that says nothing (NS-784).** A lane with a commit called `x`, `wip`, `tmp` or an unsquashed `fixup! …` is
  refused before the gate, the commit named: trunk would keep it for good, and no item closes by it. Reword it and land
  again. One real word (`lint`) is enough, and a `squash` landing writes its own subject, so it is not asked.
- **A pin that moved is said to have moved (NS-800).** A pin's name holds its capability, so filing it under another one takes a name out of the
  census. The refusal says how many moved with claim and proof unchanged, and from where to where; one whose proof changed too counts as gone.
  Both still need a person's approval.
- **A config approval travels with the entry.** `hs landing enqueue REF --accept-config --reason R --apply` records
  that a person approved the entry's `.haystack` loosening (the same approval as `hs land --accept-config`), with the
  reason (required). The run passes accept-config to `hs land` for that entry only; `hs landing queue` shows
  `config accepted: R`. An entry without it that loosens the gate is refused as before.
- **`--watch`.** After the queue drains the run keeps polling for newly enqueued entries and exits (status `idle`)
  once `--idle` seconds (default 30) pass with nothing to do. A red trunk with only non-mend entries waiting stops it.
- **Output.** Text lines as entries move, then a summary; `--json` gives `{trunk, apply, status, stopped, steps,
  notes}`. Status is drained, idle, stopped or refused; the exit is 1 when stopped, refused, or any entry failed.

## An external queue (NS-541)

A repository that keeps its own landing queue can have `hs landing` show it, without changing how it lands. hs reads;
nothing hs does writes to that queue.

```toml
[landing.external]
command = ["bun", "examples/landing-external/kyrie-queue.ts", "/var/tmp/kyrie"]   # argv, or a string; shell = true for a pipeline
timeout = 30                                                                      # seconds; default 30
```

The command prints one JSON object (a failing command, a timeout or text that is not this shape is reported as one line,
`external queue: COMMAND failed: WHY`, and `hs landing` still shows its own queue):

```json
{ "entries": [{ "tag": "…", "sha": "…", "state": "queued|gating|landed|failed", "at": "…", "worktree": "…", "note": "…" }],
  "watcher": { "alive": true, "pid": 1234, "since": "…" },
  "locks":   [{ "path": "…", "holder": "…", "alive": false }],
  "nightly": { "status": "green|red|unknown", "since": "…", "url": "…" },
  "main":    { "status": "green|red|unknown" } }
```

Only `entries` is required; `tag`, `sha` and `state` of each entry too. Entries are in queue order. `hs landing` (and
`--json`, under `external`) prints an "external queue (COMMAND)" section, led by what needs a person, in this order, each
with one next step:

- **failed, not requeued or retired**: a `failed` entry with no later entry for the same tag.
- **watcher not running** while entries are queued or gating, naming the locks listed as held.
- **a lock whose holder is not alive** (`alive: false`): safe to clear.
- **nightly red since ...; push CI green**: `nightly` red while `main` is green.
- **main red**: the queue stops; only mend lines land.

`examples/landing-external/kyrie-queue.ts DIR [--ps FILE] [--holders FILE] [--nightly FILE] [--main FILE]` is an adapter for
Kyrie's `scripts/landing/queue.sh`: it reads `DIR/queue-*.txt` (`<tag> <worktree> <sha>` lines; `# done`, `# failed` and
`# red` mark a line the runner has taken), takes the watcher to be a process running `queue.sh`, reports `land.lock` only
while a process holds it and `wt-gate` as a stale lock when the watcher is gone, and reads `gh run list --json
conclusion,status,createdAt,url` output from the files `--nightly` and `--main` name (it never calls the network; save
the output with `gh run list --workflow nightly.yml --limit 20 --json ... > nightly.json` from a cron or wrapper).

NS-553: the adapter also takes the queue file itself (`queue.sh` is given one by path; `KYRIE_QUEUE` works too), reads a batch
line (`<tag> - <sha>,<sha>`) as one entry, and reads `KYRIE_LOGS/queue.log`: when the watcher is gone and its last line is
"main is red: stopped before ..." (exit 3) or "... pushed and main is red: stopped" (exit 4), `main` is reported red (a
`--main` file, if given, wins). Fixtures in Kyrie's formats are in `examples/landing-external/fixtures/`. The one line Kyrie adds:

```toml
[landing.external]
command = ["bun", "examples/landing-external/kyrie-queue.ts", "/var/tmp/kyrie/queue.txt"]
```

and `hs landing` then shows the queue's entries and, first, what needs a person (failed not requeued, a dead watcher, a lock
whose holder is gone, main red), as below.

A worked example. Kyrie adds to `.haystack`:

```toml
[landing.external]
command = ["bun", "examples/landing-external/kyrie-queue.ts", "/var/tmp/kyrie", "--nightly", "/var/tmp/kyrie/nightly.json", "--main", "/var/tmp/kyrie/main.json"]
```

With one landed, one failed, one queued line, the watcher dead and `wt-gate` left behind, `hs landing` prints:

```text
landing queue is empty (hs landing enqueue REF --apply)

needs a person:
  ! beta failed, not requeued or retired
    next: look at why it failed, then requeue beta or retire it from the queue file
  ! watcher is not running while gamma queued; locks held: /var/tmp/kyrie/wt-gate
    next: restart the watcher; a lock listed with a dead holder is safe to clear first
  ! lock /var/tmp/kyrie/wt-gate: its holder (queue.sh (not running)) is not alive; safe to clear
    next: remove /var/tmp/kyrie/wt-gate, then restart the watcher
external queue (bun examples/landing-external/kyrie-queue.ts /var/tmp/kyrie ...)
  landed  alpha  aaa11111
  failed  beta  bbb22222
  queued  gamma  ccc33333
  watcher: not running
```

## Trunk moves during the gate (NS-604)

The gate takes minutes; trunk can move in that time. When the batch has passed and trunk is no longer where the batch
started, `hs land` (and so the queue's runner) no longer stops at the fast-forward:

- **kept.** If every path the moved commits touched is *inert*, the gated batch is rebased onto the new trunk and
  fast-forwarded without gating again. The landing says so and the receipt carries `rebased` (`how: "kept"`, the head
  the gate judged, the moved paths). What is published is the rebased head.
- **regated.** Otherwise, or when unsure, the batch is stacked on the new trunk and gated once more; the receipt says
  `how: "regated"` and `gateRuns` counts both. Trunk moving again during that second gate is a stop.
- **A stop loses nothing.** A real conflict, or a second move, leaves trunk as it is and the batch kept as
  `refs/haystack/land-*`, with the same wording as before (the fast-forward failed; finish by hand).
- **Inert is conservative.** A moved path is inert only if it is not one of the batch's files, not `.haystack`, not a
  register source, and the land gate's requirements are all `repo:` tasks that declare `cache_inputs`, none of whose
  globs match it. If any requirement is a built-in (lint, pins, ratchets) or a task without `cache_inputs`, only the
  intake notes file (`docs/notes.md`) can be inert, and only if no `cache_inputs` glob matches it. So declaring
  `cache_inputs` on the gate's tasks is what lets a docs-only commit on trunk land a batch without a second gate; a
  repository whose test task reads everything (`["**"]`) always regates.
- Publication is conditional on the trunk it expected: a trunk that moves again between the check and the
  fast-forward makes the fast-forward fail rather than be overwritten.

## What is coming

- **NS-364 (done):** `e2e/landing-queue.e2e.test.ts` walks the whole journey on a fixture with a bare file remote and a fake remote CI, without a network.
- **NS-380:** batch suggestions, later.

## The landing gate includes parity (NS-420)

`[gate.land]` requires `repo:parity` (`scripts/parity-gate.ts`): it builds hsr and runs the kernel suite and the porcelain comparison against it, the same two CI's `hsr` job runs, so a change that makes hs and hsr answer differently fails in the lane, not on main. It always runs (a gate has no per-path conditions; cargo's incremental build keeps it cheap when nothing changed). Without cargo the result is exit 3, unknown, never a pass.

## A suite run once, not twice (NS-710)

A support task that declares `cache_inputs` keeps its pass by the files it read, whoever ran it: a gate, `hs run repo:test`, or a landing.
So the suite run in a lane that is a worktree of this clone answers the landing's gate, when nothing it reads differs on the stacked
batch. A run given words or inputs of its own is not kept, since it may have run a part. A lane that is an isolated clone keeps its own
passes, and the landing runs the task again.

`hs land` first says which of its gate's tasks have no recorded pass on a lane as it stands, and the command that runs them there:

```
hs: size: repo:test has no recorded pass on the lane as it stands, so this landing is the first to run it; to know sooner, in …/size: hs run repo:test
```

It is said, never refused: the gate runs the task either way.

## Heavy tasks take a machine slot (NS-542)

Several lanes running the whole suite at once starve a landing's: on 2026-12-14 four parallel suites pushed the load to 23 and a landing's suite took 4m51s instead of 90 s. A support task declared `heavy = true` first takes one of the machine's slots, wherever it is run from (a gate, `hs run`, `hs NAME`, a landing):

```toml
[machine]
slots = 1                    # default 1; dir = "…" overrides where they live

[support.test]
command = "bun test --parallel --timeout 20000"
heavy = true
```

- A slot is an exclusive file `slot-K.lock` in `$HAYSTACK_SLOTS_DIR`, else `[machine] dir`, else `~/.cache/haystack/slots`: one directory for every checkout and lane of the user, so lanes see each other. It names its holder (pid, host, task, checkout, start).
- A run that must wait prints one line on stderr when the wait starts (`waiting for a machine slot: held by test in /…/lanes/a (pid 4242, for 2m10s)`), one when it gets the slot, and is quiet between. The slot is released when the task ends, however it ends: pass, failure, timeout.
- A landing goes first (NS-914). While its gate waits for a slot, no other run takes one that comes free, however long that run has waited, and that run says so
  (`waiting for a machine slot: the landing in /… goes first`). It overtakes only those that wait: nothing that runs is stopped.
- A landing keeps the slot from the first heavy part of its gate to the gate's end, under the name `landing`. Were it given back between the suite and the
  next heavy part, a lane's run could start there, and the landing would wait for all of it.
- A heavy task's own processes may run heavy tasks without waiting on their parent: the task's environment carries `HAYSTACK_SLOT` (the held lock file), and a run that finds it names a slot still held by a live process takes none. A long wait repeats its line at most once a minute.
- A holder whose process is gone is cleared, with a note on stderr. hs never kills anything.
- In CI (`CI=true`) and with `--pure` no slot is taken, and a task served from the cache never needs one. Without `[machine]`, only heavy tasks take a slot, and then with the defaults.
- `hs support slots [--json]` lists them: free or held, by which task in which checkout, for how long, and whether the holder is alive.
- An adopter with its own lock keeps it: wrap the command instead of declaring `heavy`, e.g. `command = "scripts/machine/heavy.sh bun test"`.

## A test that fails under load and passes alone (NS-656)

A test about time can fail in a landing's suite for nothing the batch did. The task that runs the suite may name another that runs the files it is given:

```toml
[support.test]
command = "bun test --parallel --timeout 20000"
alone = "test_file"

[support.test_file]
command = 'bun test --timeout 20000 "$@"'
shell = true
permissions = ["repository:read"]
```

When the suite fails in a landing's gate, each failed file then gets one run by itself. If they all pass, the requirement holds and every such test is recorded in the landing's receipt and printed: `flake: FILE › TEST failed in repo:test at a load of 2.4 per core and passed alone`. `hs facts report landing-flakes` counts them, with the loads they failed at, so a test that keeps doing it is seen and fixed. The error the test gave, what it expected and received, and where, is kept with it on one line (NS-723).

- The failure stands when a file fails alone, when more than three files failed, when an error happened outside any test, or when the run's output does not name every failure with its file (bun's output is what hs reads).
- **A test file the batch changed is never excused.** A new test that only passes alone is the batch's own fault.
- Only a landing does this. `hs verify`, `hs gate` and CI report the failure as it is.
- A ratchet that reads the suite's output counts an excused test as passing, and never goes past its baseline by it.
- What this can miss: a batch that makes some other file's test fail only beside the rest of the suite. It lands, with the flake in the receipt and on screen, and CI on trunk runs the whole suite without excuses.
- Adding `alone`, or changing the task it names, is a change to the landing gate, so it needs `--accept-config`.
