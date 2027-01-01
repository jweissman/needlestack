# Adopting hs: the details

`hs` reads the planning and procedure your repository already has, and replaces none of it. **To try it, follow [Getting started](getting-started.md)**, ten minutes in a repository you have. This page
is for the questions that come after: what `hs init` looks for, how your words are read, what may run what, how it lives beside a landing script or a control plane of your own, what changed
in each version, and how to leave.

Seen on a large repository: [a real landing day replayed](adopt/kyrie-landing-replay.md), [CI's early word](adopt/kyrie-inner-loop.md), and
[a builder's day with hs and without](adopt/kyrie-a-builders-day.md), with where hs is no use.

## Try landing with your existing check

In a Git repository, create or extend `.haystack`:

```toml
[support.check]
command = "test -s README.md"

[gate.land]
requires = ["repo:check"]
```

This example checks for a nonempty README. Replace the command with your own check and commit the configuration on
trunk. Run `hs land BRANCH --dry-run` with a local branch that has changes. Haystack shows the candidate and
runs the gate in a temporary integration worktree. Add a register, atlas, or ratchets when you want their checks in the gate.

## What hs init looks for, and what it writes

```sh
hs init            # a proposal; nothing is written
hs init --apply    # writes .haystack (never over one), and wires hs into what you already run
```

The wiring is the integration in one step:
- **package.json** gains `"haystack": "hs verify"`. Your own fast check (the
  first of `check:fast`, `check`, `verify`, `ci`, `test:ci`, `precommit`,
  `test`) is left as you wrote it: `hs init` prints the `hs verify && …` line it
  proposes, and `hs init --apply --wire-test` writes it if you want it;
- **a Makefile or justfile**, where there is no `package.json` to wire, is left
  as it is too: the change (a `haystack` target that runs `hs verify`, first in
  your check target) is proposed, and `--wire-test` writes it. Where `hs` is not
  installed, a target that needs it would not run;
- **CI** gets `.github/workflows/haystack.yml`, unless a workflow already runs
  `hs verify`. On each pull request, and each push to your trunk (by the name
  your repository gives it), it installs hs
  (`bun install --global github:jweissman/needlestack`) and runs `hs verify`; on
  a pull request it also comments the touched pins, ratchet deltas and items.

Nothing that is already there is added again.

Where there is no map and no list you read names an area, `--apply` also writes `docs/atlas.md`, the page a
promise is tied to its test on, and declares it; with `--register PATH` as without.

`hs init` proposes only what is already there:

| It finds | It proposes |
| --- | --- |
| Markdown tables with an `id` column and a status column (or any id table in a file named like a register: bugs, backlog, issues, todo…) | `[register] sources` |
| A list named like one (backlog, bugs, todo…) with a status column and its ids under `Key`, `Ref`, `Ticket`, `No.` or `#` | nothing: a `not read` line says to rename that column to `ID`, and `--register` refuses the file with the same words |
| The words your register uses for states | `states = { closed = ["fixed", "wontfix"] }`; it lists unknown words for you to place |
| Where each kind is filed (a defect in `bugs.md`, the rest in the register) | `homes = { defect = "doc/architecture/bugs.md" }`; each home is one of `sources` (NS-573) |
| A support wrapper (`script/support`, `bin/dev`, …) and the commands in its `case` | `[support.NAME] command = "script/support NAME \"$@\""`, for the shortlist below |
| A `land`, `ship` or `merge` command in that wrapper | `[land] support = "land"` |
| `package.json` scripts that don't just call the wrapper, Makefile, just and rake targets, task scripts | `[support.NAME]`, for the shortlist below |
| Python tests (`test_*.py`, `*_test.py`) and no other test command | `[support.test]`: `python3 -m pytest` where the repository says it uses pytest (`pytest.ini`, `conftest.py`, a setting or requirement that names it, a test that imports it), else `python3 -m unittest discover` as it finds the files that use unittest |
| Test files and no command known to run them | a `tests` line that says nothing will run them, and to write `[support.test]` |
| `*baseline*.json`, `*ratchet*.json`, `*census*.json`, and `ratchets/` or `baselines/` folders | a note; `hs ratchets --baselines` shows every held number and whether a ratchet gates it |
| CI `run:` steps | a note on any step that nothing above covers |

`hs init` proposes a short list of support tasks, not every script and wrapper arm
(a large repository has dozens, and each proposed task is one more thing to read,
grant and keep true). It takes the best one per role, at most five, each with a
`# why proposed:` line above it: the **test** command (`test`, then `test:ci`,
`test:unit`, `tests`, `spec`, else the shortest name starting `test`); the type or static
**check** (`typecheck`, `type-check`, `check:types`, `types`, `tsc`, `check`,
`check:fast`); the repository's own **verify** (`verify`, `ci`, `precommit`,
`check:all`); the **lint** (`lint`, `lint:check`, `eslint`, `rubocop`, `clippy`);
and your **landing** procedure (`land`, `ship`, `merge`, `finish`, `queue-add`,
`queue`), which `[land]` runs. A name that watches, serves, formats, fixes, updates,
benchmarks or runs only end-to-end (`test:watch`, `lint:fix`, `dev`, `format`,
`test:e2e`) is never the pick for a role. Everything else is listed once, as names
only, under `# Also found, not proposed`, and in `hs init --json`
(`support.found_not_proposed`, beside `support.proposed` with each why); none of it is
written into `.haystack`. To keep one, add `[support.NAME] command = "…"` by hand;
`hs init --all-support` proposes every task found, as `hs init` once did. A
repository with no `.haystack` yet is still read with every task, so `hs NAME` works
the day it arrives. The rules below apply to whatever is proposed, unchanged.

Permissions are never guessed down. A task named like a check (`test`, `lint`,
`check`, `typecheck`) whose text, where hs can read it, runs a known check command
and has no write, network, history or redirection construct in it is proposed as
`repository:read`, and says so as inferred. A command named land, merge, release or
push is `repository:write`. Every other task is `permissions = ["unknown"]`, and so
is a check whose text holds `git push`, `rebase`, `cherry-pick`, `>>`, `rm`, `gh`,
`curl` or the like: those words only raise the authority a task needs, never
lower it. `unknown` is reached by no agent or MCP grant, even one
named `--allow unknown`; a person runs it from the terminal, or reads the task
and declares its permissions in `.haystack`. Each proposed task carries
`permissions_inferred` and `permissions_why`; once you change `permissions`, hs
treats them as authored. `hs support explain NAME` shows `basis:` authored,
inferred, unknown or absent, and why. Existing permissions you wrote mean what they meant.

A task with no `permissions` key at all is `absent`, and absent means unknown: no agent or
MCP grant reaches it. A person still
runs it from the terminal (`hs NAME`, `hs run NAME`, `hs support NAME`). `hs lint`
warns once per such task, "support task NAME declares no permissions"; to migrate, read
the task and add `permissions = ["repository:read"]` (or what it truly needs) under its
`[support.NAME]`. Nothing is rewritten for you.

`hs init` also proposes `effects` (`repo:read`, `worktree:write`, `history:write`,
`remote:read`, `remote:write`, `external:write`, `delegate`) for a task, but only when its
text proves them: `git push` is `remote:write` and `history:write`, `rm` or `>` is
`worktree:write`. A task that reaches out through `gh`, `curl`, `$(…)` or anything init
cannot read gets no `effects`, which means undeclared. Effects are additional to
permissions and a grant must cover each one; see docs/configuration.md.

## Your words, as written

`hs` thinks in four states: open, active, held and closed. Your register keeps
its own words, and common ones are understood without configuration:

| State | Words understood |
| --- | --- |
| closed | fixed, done, resolved, shipped, merged, wontfix, duplicate, obsolete… |
| active | in progress, doing, wip, review… |
| held | blocked, on hold, parked, deferred, later… |
| open | new, todo, triage, backlog, ready… |

For anything else, say what it means in `.haystack`. The first word listed for
a state is the one `hs` writes:

```toml
[register]
sources = ["doc/bugs.md"]
states = { closed = ["fixed", "wontfix"], held = ["icebox"] }
```

```sh
hs register --state closed                       # KS-102 fixed, KS-202 wontfix
hs register set KS-101 --state closed --apply    # writes "fixed (2026-12-02)": your word, with a date if your cells carry one
```

Columns that `hs` doesn't read (`Source`, `Notes`, `Links`) are yours and are
left alone. `hs lint` only speaks up about a near miss, such as `stauts` or
`impcat`. An `Owner` can be anyone.

## The gate in CI, alone

`hs init --apply` writes the workflow. To write or refresh it by itself:

```sh
hs ci --workflow            # a GitHub Action: verify, then a PR comment with touched pins, ratchet deltas and items
hs ci --workflow --apply
```

Or call `hs verify` from your own door, for example `check) hs verify && bun test ;;` in `script/support`.

## What to add next

None of it is needed on day one, and `hs tutor` says which your repository uses and gives the next one as a snippet made from it. How each is done is in [the manual](manual.md); what each means
is in [docs/haystack](haystack/README.md).

## What it costs, and how to leave

Haystack is something else to maintain. `hs upkeep` says how much, from the
history already there:
- **haystack-only edits:** commits that changed nothing but `.haystack`, its
  baselines, its workflow or the atlas's pin lines;
- **pin churn:** pins removed or rewritten while no source changed but tests
  and docs, which is re-pointing, not proving;
- **false gate failures:** a verify that failed, then passed at the same clean
  revision.

If it costs more than it saves, leave. `hs adopt offboard` lists what exists only for
hs; `hs adopt offboard --apply` removes it from the working tree (you commit):
`.haystack`, the baselines, the haystack workflow, this clone's local state,
and the hs step in each package.json script (a script init chained hs onto gets
its own command back). Lines elsewhere that call hs, such as a Makefile, are
listed for you to edit. What remains is the register and the atlas as plain
Markdown, and your tests, which run as they did.

## When the repository already has a control plane

Some repositories have no Markdown table to adopt: their authority is their own
program (a `haystack` package script, a `scripts/haystack.ts`, a planning tool
with a `verify` mode). `hs init` says "Existing control plane detected", names
the evidence, proposes no table, and writes nothing with `--apply`.

### What you get on day one, with nothing replaced

Your gate stays your gate and your landing queue stays your landing queue. Declare
your control plane as a provider (step 1 below), and hs is a fast, honest
place to ask questions of the tools you already have. Measured on a large
adopter's tree (3,466 register rows, 322 capabilities, a 1.9 MB manifest, 7,297
input files), with the release binary:

| Ask | Command | Time |
| --- | --- | --- |
| one row, and where it lands (stream, board, atlas, pins) | `hs register show ID` | 0.2 s |
| open P1 rows, or any filter | `hs register --state open --pri P1` | 0.13 s |
| is this a duplicate? (also a warning on `add`) | `hs register similar "TEXT"` | 0.14 s |
| where a row came from, what changed it, who cites it | `hs register history ID` | ~1 s |
| what to do next, from **your** plan | `hs next` | 0.15 s |
| does the configured verify gate pass | `hs verify` | 0.26 s (their own gate: 0.26 s) |

CLI reports use the last provider result accepted by verify. When declared inputs change, the report flags the result
as stale and points to `hs verify` to judge the current inputs. Declare the files your provider reads so Haystack can
detect changes.

**`hs next` reads your plan.** Declare a command that prints your slice and your
work queues (`[plan]`, [work.md](haystack/work.md)), and next ranks from them:

```console
$ hs next
  plan    hs register show OR-23      in the slice The supported first hour: 15 live P0/P1 defects; P1 first: Setting out is a loading screen …
  decide  hs decide                   383 questions need a ruling: …
  learn   hs register show OR-8545    the next piece of work: …
```

A full queue says "queue blockers is full (10/10): finish one before adding".
[`examples/plan/kyrie-plan.ts`](../examples/plan/kyrie-plan.ts) maps one real
planning file in about sixty lines.

**`hs landing` shows your queue.** Declare a command that prints your queue
(`[landing.external]`, [landing.md](haystack/landing.md)), and `hs landing`
leads with what needs a person: a failed entry nobody requeued or retired, a
watcher that died with locks held, a lock whose holder is gone (safe to clear),
a red nightly behind a green push lane, a red main. hs never writes to your
queue. [`examples/landing-external/kyrie-queue.ts`](../examples/landing-external/kyrie-queue.ts)
reads a plain-text queue of `<tag> <worktree> <sha>` lines.

Promotion (step 7) is optional. Running beside your own gate, as a shadow
that reports, is a fine place to stay.

### If you already have a landing script

This maps one real adopter's landing and machine scripts (Kyrie: `scripts/landing/`, 15 files, and
`scripts/machine/`, 3 files, 748 lines) to hs, read from the code and `hs <cmd> --help`. "Covered" means the
script could be deleted; "partly" means hs does the main job and the named part stays yours; "not covered" has no
hs counterpart today. Kyrie's own pieces that hs would still call (a `trunk_status` task that reads CI, a
wrapper such as `systemd-run`) are small and are not counted as lines to keep.

| Script | Lines | What it does | What in hs does it | What you could delete |
| --- | --- | --- | --- | --- |
| `queue.sh` | 52 | Runs a queue file in order; stops on a red main unless the tag starts `mend`; a failed gate is marked and the queue goes on; a landing that leaves main red stops it; a batch line | `hs landing enqueue REF[,REF] --batch --tag mend`, `hs landing run --apply --watch`, `[land] trunk_status` | All of it. Write the `trunk_status` task (exit 0 green, 1 red) in a few lines of `gh run list`. Exit codes 3, 4 and 5 become `hs landing run --json` |
| `gate.sh` | 44 | Throwaway worktree at a sha, rebase, reverts guard, `check:fast` and `test:small` under the lock (retried once), cache seed, then `land.sh` | `hs land` (integration worktree, gate once), `[gate.land]` requirements, `heavy = true` | The worktree, rebase, gate and lock steps. Kept: the reverts guard, the install and cache seed, the retry-once |
| `land.sh` | 88 | One landing at a time; waits for main's CI to be idle; rebases and re-gates if main moved; lint; pushes; watches that run by sha; fast-forwards the owner's checkout only to a green main; lists rows citing a changed spec | `hs landing run` (lease, one runner), `[land] publish = "push"`, a `[gate.land]` lint requirement, `trunk_status` read after the landing | The lock and the push. Kept: waiting for CI to be idle, watching the run (hs reads trunk status once after the landing; it never waits on CI itself), holding the owner's checkout back on red (hs fast-forwards trunk before it publishes). The "READ AGAIN" list is `read again:` in the landing (NS-564) |
| `full.sh` | 22 | Pushes a commit to a check branch, dispatches the full CI there, lands only if it is green | `hs landing enqueue --needs-ci` (NS-556): the entry gates only on a green CI run at its own sha, read through `[land] ci_status` | The wait and the decision. Kept: the check-branch push and dispatch, as the script behind `ci_status` |
| `finish.sh` | 25 | Readies a rebased branch: check:fast, test:small, push, dispatch CI, cancel the push run | `hs land --dry-run` in the lane runs the landing gate's exact checks | The gate runs. Kept: push, dispatch, cancel |
| `fold.sh` | 30 | Cherry-picks a branch onto the checked-out one; resolves the mechanical conflicts (generated files dropped, rows unioned) | `hs land LANE` stacks by cherry-pick; `hs register merge` unions register rows | The cherry-pick loop and the register-row case. The rules for kept traces are `[land.merge]` lines (NS-561), and so is making generated files again: `make: COMMAND` (NS-681) |
| `stack.sh` | 35 | Cherry-picks a batch in a worktree of its own, never the owner's checkout; register conflicts resolved; bundle rebuilt | `hs land A B C` or `hs landing enqueue A,B,C --batch` (scratch worktree under `.git/haystack`, trunk's checkout never touched) | The stacking and the refusal. The non-register conflict rules are `[land.merge]` lines (NS-561), and the rebuild is one: `make: COMMAND` (NS-681) |
| `rebase-register.sh` | 63 | Rebases a worktree on main; resolves register-file conflicts; measures ratchets again; checks for duplicate ids | `hs land` (rebase-ff by cherry-pick, `hs register merge` for the register sources), `hs lint` (duplicate ids), the gate's ratchets | The register-table conflicts, the duplicate check and the ratchet re-measure. Kept: `.feature` files, `register-kinds.json`, `timings.json` and the other generated files |
| `resolve-register.py` | 75 | Three-way merge by row id of the register's files: tables, `.feature` scenarios, JSON pairs | `hs register merge BASE OURS THEIRS` (markdown tables only; a row both sides changed is a conflict) | The table half. Kept: `.feature`, `features.json` pairs, `register-kinds.json`, `timings.json` |
| `resolve-rows.py` | 25 | Resolves conflicted register and `features.json` rows by id | `hs register merge` | The table rows. Kept: the `features.json` pairs |
| `set-status.py` | 34 | Sets a row's status, priority or appended text by id | `hs register set ID --state S --pri P --append TEXT --reason WHY --apply` | All of it, when the register is an hs source (`--what` replaces the text) |
| `reverts-guard.sh` | 11 | Refuses a landing that deletes a file main touched in the last three days, unless `REVERTS_OK=1` | `hs land` reverts guard (NS-559): exit 5, `[land] reverts_days`, `--allow-reverts WHY` in place of `REVERTS_OK=1` | The whole script |
| `features-merge.ts` | 52 | Git merge driver: `features.json` merged key by key, ours on a clash | `hs register merge --json` (NS-560): by key or id, ours on no clash, a conflict on a clash (docs/haystack/register.md) | Nothing. Kept: the ours-wins rule on a clash, if wanted |
| `feature-map-merge.py` | 56 | Merges the feature map's JSON tree, taking the union of each capability's pins and words | `hs register merge --json` merges a JSON tree by key and id; a union of each capability's pins and words is not done (a clash is a conflict) | The union rule |
| `planning-merge.py` | 32 | Three-way merge of the planning JSON by id: what theirs added or removed since the base | `hs register merge --json` (arrays and objects by id, three-way) | Nothing |
| `cache-seed.sh` | 40 | Seeds `tsc`, parse and ESLint caches into a new worktree | Nothing. `[adopt] link` and `setup` are read by `hs adopt` and `hs provider check`, not by `hs land` | Nothing |
| `heavy.sh` | 23 | Takes one of three locks and runs the command under a 5 GB ceiling; no lock where there is no lock directory | `[machine] slots = 3` and `heavy = true` on the task (`hs support slots` shows holders); no slot under `CI=true`; a nested heavy task is not blocked | The lock. Keep the memory ceiling as a prefix in the task command (`systemd-run ...`): hs never kills anything |
| `worktree.sh` | 41 | A worktree without `assets/` (sparse), merge drivers set per worktree, install, bootstrap, seed | `hs lane add ID --from origin/main` makes the worktree (or a clone); `hs land` sets the register driver itself | The worktree add, the sparse checkout (`[lanes] without = ["assets"]`, NS-563) and the register driver setting. Kept: install, bootstrap, seed |

Kyrie's ratchets file is a special case. Its merge driver (`scripts/ratchets.ts`, not among these files) keeps
the stricter value and throws on a weakened one. hs keeps each ratchet's baseline in its own file, so two lanes
moving different ratchets do not meet. Two lanes moving the same one meet as an ordinary git conflict, which a
person resolves; and `hs land` refuses a batch that loosens a baseline unless `--accept-config` approves it
(`baselineLoosening` in `apps/haystack/src/land.ts`). For a file shaped like Kyrie's, `hs register merge --ratchet lower`
(NS-560) is the merge driver: the stricter number wins and a weakened one is refused.

Of 748 lines, 109 are covered (`queue.sh`, `set-status.py`, `heavy.sh`), 426 are partly covered and 213 have no hs
counterpart, so about 640 lines stay until the gaps close.

### Adopting it as a provider, step by step

Each step leaves the native gate in charge until the evidence says otherwise
(the fixture is `examples/ledger`):

1. **Plan.** `hs adopt provider --command "bun scripts/haystack.ts provide"
   --oracle "bun scripts/haystack.ts verify --json"` lists every file it would
   write (`.haystack`, `test/haystack-adoption.test.ts`, a non-blocking
   `.github/workflows/haystack-shadow.yml`, and `scripts/haystack-provider.ts`
   when you give no command) and why. `--apply` writes them and never
   overwrites. The skeleton is self-contained (it imports nothing from needlestack, so
   it runs in your repository after `bun install --global`); it inlines the schema-1
   helpers (`packages/provider` is their source), so keep the digest, the order and
   the summary as it writes them.
2. **Check.** `hs provider check --name native` runs it twice and from a
   linked worktree, and keeps nothing. The worktree is prepared as `[adopt]
   link` and `setup` say (step 4).
3. **Census.** `hs verify`, then `hs ratchets --update` writes the provider's
   census (`ratchets/haystack-census.json`). Adoption never writes it.
3a. **Identity census (optional).** When some of your claims carry no authored
   id (Kyrie: 1,359 met scenarios, 200 with an id), the provider lists the rest
   in an optional manifest field, `unidentified: [{ kind: "pin" | "item" |
   "capability", file, line, text, under? }]`, and `hs adopt ids [--name P]
   [--json] [--patch FILE]` runs the provider and reports: how many claims of
   each kind have authored ids and how many do not, by file and by capability,
   then a **suggested** id for every gap, with the file and line to add it at.
   A suggestion follows the pattern your own ids use (prefix and number width,
   learned from the ids in that file, else under that capability, else of that
   kind), takes the next free number, and never reuses an id the census holds
   that the provider no longer gives. Where there is no numbered pattern to
   follow, the id is left for you to choose. `--patch FILE` writes the list
   (Markdown, or JSON for a `.json` name) for you to edit and apply with your
   own tools. **Suggestions are not identities until a person writes them into
   the source.** hs does not derive identity from prose, test names, paths or
   line numbers; it edits no source and writes no census. See `examples/ids`.
4. **Parity.** `hs adopt parity` runs hs verify and the native gate over the
   same mutations in a throwaway worktree: unchanged, cold, warm, a missing
   item, pin and capability, a failed, malformed and truncated provider, a
   changed input, a linked worktree and recovery. Each case is `agree`,
   `disagree` or `not run`, with why. hs removes an identity at the line where
   the provider says it is **declared**: a pin, item or capability may carry
   `declared: { "file": …, "line": … }` (1-based), apart from the proofs that
   vouch for it (a pin declared by a feature scenario and proved by a test
   elsewhere). Without `declared`, hs falls back to the item's `file` and `line`
   or the pin's first proof line; anything else is a command you declare:

   ```toml
   [adopt.mutations]
   missing_capability = "bun -e '…remove one capability from doc/feature-map.json…'"
   ```

   or, as a place rather than a command (NS-580), a file with a 1-based `line` or a
   `locator`, the first line of that file holding the text:

   ```toml
   [adopt.mutations.missing_pin]
   declared = { file = "doc/features/travel.feature", locator = "@PIN-2" }
   ```

   A JSON id field goes with its whole enclosing object (comma handled, so the file
   still parses; the receipt names the span): `declared = { file = "doc/feature-map.json",
   locator = '"id": "trade"', json = true }`. A mutation that fails hs verify while the
   native gate passes is `stricter` (hs holds a census it never did); it counts only
   with `stricter = "why"` in that table (check and parity agree), else it is
   "stricter, not counted" and parity stays incomplete. Text inputs over 1,000,000
   bytes are searched, and declarations by form (JSON or YAML id value, table first
   cell, bare `@tag`) rank before prose.

   `hs adopt mutations check` finds these for you, in a throwaway worktree: it
   tries the lines of the provider's `inputs` that name a sample identity (at
   most 6 per kind, never a file that only proves a pin), confirms the provider
   stops emitting it and that hs verify and the native gate both fail, and
   prints the tables to keep. A mutation that leaves the identity in place is
   `ineffective: removed X, provider still emits Y; the declaration appears to
   be Z`, in the check and in parity, and counts as not run.

   **Agreement is not completeness.** The JSON report carries
   `completeness: { required, run, not_run }` (every case above is required) and
   `agreement` (no executed case disagrees). `established` is true only when the
   baseline holds and every required case ran; a `not run` case leaves it false,
   the text output leads with "11 of 12 required cases ran; not run: …", and
   `hs adopt parity` exits 1. It exits 0 only when parity is established with no
   disagreement. `hs shadow report --gate-readiness --json` carries the latest
   run's `completeness` and names "parity incomplete: … not run" as a blocker.
   The generated `test/haystack-adoption.test.ts` asserts the same under
   `HS_ADOPTION_PARITY=1`; its focused provider-contract test never runs parity.

   **Parity judges only a working baseline.** If the unchanged case does not
   pass on both sides (hs and the native gate), no case is judged: the others
   are `not judged`, never a tick; the verdict is "parity not established";
   `hs adopt parity` exits nonzero; and the output names each failing side
   (hs, the native gate, the provider) with its first and last error lines and
   the next step. Two gates that both fail for the same unrelated reason
   would otherwise "agree" on every mutation. The usual cause is a throwaway
   worktree with none of the checkout's git-ignored files (no `node_modules`).
   Say what it needs in `.haystack`; the same preparation runs in `hs provider
   check`'s worktree:

   ```toml
   [adopt]
   link = ["node_modules"]                 # symlinked from the main checkout; no install, nothing to fail
   # setup = "bun install --frozen-lockfile"  # or a declared command, run once in each worktree after the links
   ```

   `link` takes repository-relative paths (a monorepo with a package's own
   `node_modules` lists it too). `setup` is a declared command, like a support
   task, never one from the command line. `hs adopt provider` writes `link =
   ["node_modules"]` when the repository has a `node_modules` and a lockfile,
   and a commented `setup` otherwise. When the failure reads "Cannot find
   package/module", the next step says to add one. `hs lint` checks both keys.
5. **Observe.** In CI (the shadow workflow) or by hand, `hs adopt shadow --adoption`
   records, per revision, whether hs and the native gate pass, and whether the
   provider holds.
6. **Readiness.** `hs adopt shadow report --gate-readiness` gives a disposition, not a
   score: "not ready: …" with each blocker, or "no known blocker: …". It
   needs `[adopt] revisions` (default 5) observed revisions in the window, a
   recent parity run where every case agrees, no provider failures, and no
   unexplained disagreement. The report also reads by responsibility (NS-581,
   `responsibilities` in `--json`): read-side queries, provider and census
   integrity, the required quasi-static gate, support-task execution,
   landing-queue observation and active landing orchestration are each `ready`,
   `trial-ready` or `blocked`, with reasons. The gate is never `ready` while a
   blocker remains, including an incomplete window; the exit code is the gate's.
   A disagreement you understand is explained by
   revision, and stays in the report:

   ```toml
   [adopt.explained]
   80fa073 = "the native census held LG-99, which never existed"
   ```
7. **Promote.** `hs adopt promote` is refused, with the blockers, until
   readiness holds. Then it plans `.github/workflows/haystack.yml`, removes the
   shadow workflow (`--keep-oracle` keeps it running beside), and writes
   `.haystack-adoption.json`, the receipt of the evidence. It never changes a
   census. `--apply` writes it; you commit.

`hs adopt offboard` removes what adoption wrote and the provider's census; your
control plane stays as it was.

## What hs will not do

- **It won't move your register or rename your words.** Derived views are never
  written back as a second source of truth.
- **It won't run anything you didn't declare.** Support tasks are commands your
  repository already runs, and there is no "run any command" path.
  In a clone you do not know, that is where to look: `hs`, `next`, `stats`,
  `lint`, `show`, `context`, `atlas` and `readiness` start none of the commands
  in its `.haystack`; `pins`, `verify` (with `--pure` too), `check`, `test`,
  `gate` and `land` run them with your rights, as `make` would. The effects a
  task declares are what it says of itself: nothing holds it to them.
- **It won't make edits without a dry run.** `register add` and `register set`
  show the patch, and `--apply` writes it.

## When you update

What a new version answers differently, or no longer takes. Everything else is in the [release notes](https://github.com/jweissman/needlestack/releases).

- **0.9.3**:
  - *Tests of any language.* A provider may list tests in its manifest, `tests: [{ file, name, disabled }]`, and `[provider.NAME] run` says how to run those of one file, with JUnit as the answer: a promise can then name such a test, and `hs verify` and `hs check` read and run it as they do one of their own. `hs provider check … --runner CMD` tries both before you rely on them ([how](haystack/providers.md)). What hs reads itself (TypeScript, JavaScript, Python, Rust) is not taken from a provider.
  - *Refused now.* A flag after `hs TASK` that hs does not know, as in `hs test --bail`: it was dropped without a word. What is meant for the task goes after `--` (`hs test -- --bail`). `hs TASK --last` shows the last run and does not start one.
  - *What is behind a failure* (the promise, the last commits, whether it failed before) is said of tests that pytest, unittest, vitest, jest and RSpec name as failed, and no longer only of bun's. Go and cargo do not say which file a test is in, so there it is not said.
  - *Python.* A promise may name a method as unittest prints it, `tests/test_order.py › OrderTest.test_zero`.
  - *Unknown verdicts* all carry a cause in `--json`.
- **0.9.2**:
  - *Shorter output.* `hs help all` is one line for each command; how one is typed is on its page (`hs help COMMAND`). `hs verify --json --compact` is one document, the receipt with its long lists cut, and no longer a stream; `--json` alone is as it was. A landing says what is quick only where it fails.
  - *The process that stays.* `hs stay stop` ends it. That one was started is said once to each user, on stderr, and now also where the output is not a terminal.
  - *Filing during a landing.* A row that `hs bug` adds while the gate runs no longer stops the landing at its last step: it is kept, uncommitted, over the register that lands.
  - *Priorities in words.* `Critical`, `High`, `Medium` and `Low` (also `S0` to `S3`, `blocker`, `major`, `trivial`) in a Priority column, or in a Severity column where a row has no priority, are read as P0 to P3: a gate with `no open P0` now sees a critical bug. `hs set --pri P1` writes the word your column uses.
  - *Rust.* A promise can name a Rust test, `src/sums.rs › tests::adds_one` or `tests/whole.rs › adds_all`: `hs verify` reads `#[test]` functions (`#[tokio::test]`, `#[rstest]` and `#[test_case]` too), `#[ignore]` switches one off, and `hs check` runs the file's tests with `cargo test`. Where you have a command pin that runs `cargo test NAME`, name the test instead: cargo ends well when nothing has that name, so such a pin holds after a rename.
  - *Gates* say what each rule was over: `✓ held: pins (312) · repo:test (2,407 tests)`, and `(over no pin)` where there was nothing to look at. In JSON it is `over: { n, of }` on each verdict. The number of tests is read from what bun, pytest, unittest, cargo, node, jest, vitest and rspec print.
  - *`pins:ran`* with no pin at all is unknown; it held before.
  - *Refused now.* `hs set` on an id that is there twice: it changed the first and did not say so. `hs lane add help`: `hs land help` is a page.
  - *`hs info`* is no longer listed, since `hs show NAME` answers the same; it still runs. Bare `hs` and `hs next` name a list of work that hs cannot read, where they said `0 open`.
- **0.9.1**:
  - *Closes.* `Shown-by: FILE › TEST` has to name a test that is there and not switched off. Where it is not, the item stays open and the landing says why; where a close has to say what shows it (`closes_say`), nothing lands. `hs set --shown` refuses it too. Other words are taken as they are.
  - *Landings.* `hs init` writes a `[gate.land]` that runs your `check` where you have no task called `test`, and `hs land` says so when its gate runs none of the checks you declare. A dry run says that uncommitted changes on your trunk would stop the landing.
  - *Tests switched off by an option*, `test("a", { skip: true }, …)` or `{ todo: "later" }`, no longer hold a promise.
  - *Lanes* commit in the `user.name` and `user.email` that your repository sets for itself, and sign as it does.
  - *A process that stays.* The binaries of `install.sh` have one too, as an hs installed by bun has: from the second question within ten minutes it answers what only reads. `HAYSTACK_STAYS=0` turns it off, and CI has none. When it is at work for one command, the others do their own work at once and no longer wait for it.
  - *A baseline that is not JSON*, as after a merge conflict, is named, with how to restore it; and a gate that asks for `pins` alone says unknown of a promise that stands under no capability.
  - *Exit codes.* `hs land A B` and `hs landing run` exit 1 where a lane was left out, though the others landed.
  - *Kinds.* In a table with no kind column a tag says the kind (`#feature`, `#debt`), as on a line of a checklist: such a row was read as a defect, and `hs feature` writes one. An unknown kind is one line however many items use it, and `hs init` names yours.
  - *Filing.* `hs bug` and `hs feature` refuse a single word (`--new` files it): `hs defect list` had filed a defect called "list".
  - *Writers at once.* A write that takes over 30 seconds, as through a slow adapter, keeps its lock: a second writer used to break it and write at the same time.
  - *`hs context FILE`* names who imports the file, in Python and TypeScript, where no boundary covers it, and the tests that do come first.
  - *Refused landings* name the failed test and its error for unittest, pytest, node, jest, vitest, go, cargo, TAP and a script that prints `FAIL: what`; until now only for bun.
- **0.9.0**:
  - *Lists.* A line of a checklist is a feature, not a defect, unless a tag says its kind (`#defect` or `#bug`; any kind of yours is one): its items move from `hs defects` and `hs punchlist` to `hs features`. `won't do`, `not planned`, `rejected` and
    `declined` are read as closed, and as refused; `--state closed` never writes such a word, though it is the first in your `states`.
    A row that stands in no table, below a blank line or a line of text, and a merge conflict left standing now fail `hs verify` with their line: until now what stood below was read by nothing. `hs register --owner NAME` picks that person's items; it was taken and ignored.
  - *Promises.* Those in `docs/atlas.md`, `doc/atlas.md` or `atlas.md` that no `[atlas] source` declares fail `hs verify` and `hs lint`, with the line to add: until now nothing read them, and nothing said so. A pin may name a test inside `describe` by its own name.
  - *Python.* The methods of a unittest `TestCase` are read, `hs check` runs them by unittest where there is no pytest, and `hs init` proposes the command that runs your tests.
  - *`hs init`.* It changes a Makefile or justfile only with `--wire-test`, as it does your check script. Where no list names an area and there is no map it writes `docs/atlas.md`, with `--register` too. A list whose ids stand in a column by another name is named as not read.
    The workflow it writes, and `hs ci --workflow`, run on pushes to your trunk too; one you have already is not changed (`hs ci --workflow --apply` rewrites it).
  - *Landing.* One whose gate ran nothing of yours warns that no test ran. A refused one shows each failed test's error, and when it failed here before. The queue calls a trunk `master` by its name, and can push it. `hs land` says that it does not push, where `[land] publish` is set: that is the queue's.
  - *Output.* `--compact` after any report is its `--json` for an agent: one line, long lists cut and what was left out counted ([how](haystack/plumbing.md)). Bare `hs` ends with one line, `hs show NAME` opens anything hs has a name for, and `hs info` still runs but is not taught.
- **0.8.1**: an `hs` that bun installed has the process that stays without being asked to: the second question within ten minutes starts it, and `hs help stays` says what it is. `HAYSTACK_STAYS=0` turns it off. It is off in CI, in a checkout of hs, and in the binaries
  of `install.sh`. In 0.8.0, where it was asked for by `HAYSTACK_STAYS=1`, it could rank `hs next` without the repository's `[plan]` just after a commit, and go on with old code after hs was changed; both are mended.
- **0.8.0**: `hs help` is one screen of what you may want to ask or do; `hs help all` lists every command, as `hs help` did. `hs readiness` leads with whether main is red or green (what `[land] trunk_status` last said, and when) and, where `[plan]` names a slice, with that slice: its
  number is the share of *its* items that are closed, and not of every capability ever asked for. The share of capabilities is in `--json` as before; `signal` is new there. `hs` alone says the same two lines. A new working tree
  answers at once with what another tree of the clone last read, and says so. **To try**: with `HAYSTACK_STAYS=1` in the environment, `hs` starts a process of its own that answers what only reads, in a third to a half of the time on a large repository; it looks at the
  disk before each answer, writes no file but hs's own caches under `.git`, ends after half an hour without a question, and holds some 100 MB. It is off otherwise.
- **0.7.10**: settings that turned the native `hs` off no longer do (`[land] support`, which `hs init` writes, was one). A repository with a provider is answered by it once `hs verify` has passed on its inputs as they are now: `register`, `register show`, `show ID`, `sprint` and
  `atlas --json` say the same as before, sooner: `show` and `atlas --json` in about half the time or less, `register` and `sprint` in two thirds to three quarters. Only `install.sh` brings the native `hs`: `bun install --global` gives the TypeScript, which this does not make faster. `hs set S-N --goal "…"` writes a sprint's goal, which `hs sprint` and `hs show S-N` then say; `hs list sprints` lists them.
- **0.7.9**: a value in single quotes is read as SQL reads it: `--where "state = 'open'"` asks for `open`. Before, the quotes were part of the value, nothing matched, and the answer was "no rows" (or,
  with `!=`, every row). A quote that is not closed is refused, and so is a bare value that begins with an apostrophe: put that in double quotes.
- **0.7.8**: where a ratchet reads its count from a task that failed (`from = "repo:test"`), the failure says under each failed test what it expected and got, as a failed suite does. Its first
  line is then `repo:test failed` and the names follow, one to a line; the verdicts in `--json` are worded as they were.
- **0.7.7**: a flag that takes one value and is given two different ones is refused; several `--where` are all asked (`hs list`, `hs facts`, `hs set`). Before, the last one counted and the
  others were dropped without a word, so a script that gave `--where` twice may now get fewer rows, or change fewer. A `hs verify` whose provider printed nothing it can believe no longer says
  where the missing IDs are still named. On Linux a file edited in the first moment of a run is named as `changed while it ran`.
- **0.7.6**: an input that names a file under `node_modules` (`inputs = ["node_modules/.cache/tool/results.json"]`) is watched. It was passed over in silence, so a provider that reads such a file could go
  on being believed after the file had changed. Name it as `hs provider check` says, and the first `hs verify` may find what was hidden. A pattern that only reaches `node_modules`, as `**/*.json` does, still leaves it out.
- **0.7.5**: `hs list KIND` asks for the things of any kind, with the flags of `hs facts TABLE`. `hs facts refresh github` and `hs ci watch` read a failed job's log where a run published no test
  report; in the tables such a run has `reports = log`, with its failed tests and nothing of what passed. `hs provider check --name NAME` runs the command once more and says which files it
  reads that `inputs` leaves out: a `?`, which fails nothing.
- **0.7.4**: `hs show NAME` takes a file, a lane, a landing, a sprint, a decision, a capability or a word too, and answers as `hs info` does; an item prints as it did.
  `hs land LANE` takes the pass of `hs land LANE --dry-run`: run that instead of the suite in the lane. A pin that names a test by its `%s` name is every test made from it.
- **0.7.3**: `hs lint` may warn of more (`pin-test-name`): a pin that your provider vouches for, whose test its spec has only under another group, with the name to give. It is a warning and
  fails nothing. `hs check` stays red for such a pin, as it was, and says it apart from tests that failed. In `hs check --json` a claim that does not hold has `id`, and `absent` and `named` where its
  test is not there; with `--changed`, `reds` says of each whether it was there before the change. A pin may now name a test by the end of its full name, from the start of a group.
- **0.7.2**: `hs assess --json` and `hs repo at-stake --json` have one more field, `cost`: how many specs, how many of them with no time kept, seconds and workers.
- **0.7.1**: a selector (`--where`, a stream, an epic) compares like with like. A date is that whole day in UTC, so `at > 2026-12-01` begins the day after.
  `what = b` no longer picks the sentence "a/b"; a path is still found by its last word. `1e2` is a word and no number.
  In `hs facts pin`, `holds`, `held_by` and `fault` are each proof's own: a claim holds where the least of its rows does.
- **0.7.0**: ten old names of commands are gone, and each says what to type instead ([which](decisions/2026-12-29-ten-old-names-go.md)).
