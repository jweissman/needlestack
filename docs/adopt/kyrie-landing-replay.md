# Kyrie's landing day, replayed with hs (NS-552)

On 15 December Kyrie described a landing day on issue #10: several branches queued; one changed the rules arithmetic,
passed the fast gate, landed and broke seven push-suite specs; main was red until a revert; a failed entry was
forgotten for a day. This page replays the shape of that day with `hs landing` on a sandbox copy of Kyrie, and keeps
what hs printed. Nothing here touched GitHub: the "remote" is a local bare repository.

## What was replayed, and what was not

- **Kyrie's history could not supply the commits.** The clone used here (branch `experiment/haystack-v031`) has one
  commit (`4eb1a6aa`), so there is no revert, no rules commit and no mid-December history to recreate. The four
  branches are made by `setup.sh`, each one commit off that commit:
  `quotient-spec` (a new spec in `test/arithmetic.test.ts`), `rules-arith` (the bad one: `Arithmetic.of` in
  `packages/kyr-lang/src/arithmetic.ts` subtracts right from left), `readme-landing` (one README line) and
  `arith-comment` (a comment in the same file as the bad change).
- **The bad branch is caught here, not missed.** Kyrie's `test:ultrafast` includes `test/arithmetic.test.ts`, so a
  break of subtraction fails the fast gate; the 15 December case (fast gate passes, push suite fails) is not
  reproduced. What is replayed is the queue behaviour: one bad branch among good ones.
- **The gate is a small one**, not Kyrie's `scripts/landing/gate.sh` (which also lints and runs `test:small`, minutes
  long). `[gate.land]` requires three support tasks (`typecheck` = `bun run typecheck:fast`, `fast` =
  `bun run test:ultrafast`, `rules` = `test/arithmetic.test.ts` and `packages/kyr-lang/test`), about 12 s on a
  quiet machine. See `kyrie-landing-replay/haystack-fragment.toml`. `[land] publish = "push"` pushes trunk to the
  local bare repository.
- Trunk is a branch `main` made in the sandbox from the experiment branch.

## Rerun

```sh
S=$(mktemp -d)     # any scratch directory
KYRIE=$S/kyrie ROOT=$S/replay-run HS="bun /path/to/needlestack/bin/hs" \
  docs/adopt/kyrie-landing-replay/run.sh
```

`KYRIE` is an existing Kyrie clone with `node_modules` installed (it is only read). `ROOT` must not exist yet.
`setup.sh` makes `ROOT/origin.git` (bare) and `ROOT/work` (the clone), prints `git remote -v` (check it shows only the
local bare repository before anything lands), adds the gate, and makes the branches. `prep.sh` runs inside each gate
worktree: it links `node_modules` and `packages/kyr-lang` and builds the git-ignored generated files once. `run.sh`
then enqueues, runs, and shows. The whole rerun took 2 min 2 s on 14 December (setup 38 s, the run 86 s).

## Transcript

Times are seconds since `hs landing run --apply` started (the run's lines were piped through a timestamper). Output
trimmed where marked.

```text
$ git remote -v
origin  .../replay-run/origin.git (fetch)
origin  .../replay-run/origin.git (push)

$ hs landing enqueue quotient-spec,rules-arith,readme-landing,arith-comment --batch --reason "four branches queued together; rules-arith changes arithmetic" --apply
queued Q-b1d5b1: quotient-spec@dc161c96 → rules-arith@f0e104cd → readme-landing@84fb78a0 → arith-comment@42e6e28d onto main

$ hs landing run          (the plan)
  Q-b1d5b1  would-land: via hs land; trunk status is read from repo:trunk before it runs; then push main to its upstream
drained

$ hs landing run --apply
[+ 11s] gate land · repo:typecheck …
[+ 19s] gate land · ✓ repo:typecheck 7.9s
[+ 19s] gate land · repo:fast …
[+ 26s] gate land · ✗ repo:fast 7.4s
[+ 26s] gate land · repo:rules …
[+ 27s] gate land · ✗ repo:rules 0.9s
[+ 27s] gate land: fails in 16.2s
[+ 29s] bisect: gating 2 of 4 lanes (quotient-spec, rules-arith)
[+ 30s] gate land · ✗ repo:rules 0.9s
[+ 30s] gate land: fails in 0.9s
[+ 31s] bisect: gating 1 of 4 lanes (quotient-spec)
[+ 42s] gate land: passes in 11.3s
[+ 44s] bisect: gating 3 of 4 lanes (quotient-spec, readme-landing, arith-comment)
[+ 55s] gate land: passes in 11.1s
[+ 59s] Q-b1d5b1  PARTLY landed: quotient-spec, readme-landing, arith-comment landed; LEFT OUT rules-arith (fails gate land: repo:rules: (fail) arithmetic > takes a product before a sum, and parentheses group [7.06ms]); Q-ad0eb8 re-queued with the left-out rules-arith; trunk green; published 2d651ff3
[+ 72s] gate land · ✗ repo:rules 5.5s
[+ 83s] gate land · ✗ repo:fast 7.4s
[+ 83s] gate land: fails in 15.9s
[+ 86s] Q-ad0eb8  failed: hs land: gate-failed; gate land: repo:fast: $ bun scripts/test-ultrafast.ts · repo:fast: 190 spec files under 0.25 s each that start no world
[+ 86s]   · Q-b1d5b1: left out rules-arith; re-queued as Q-ad0eb8
[+ 86s] drained

$ hs landing
 1. Q-ad0eb8  failed         rules-arith@f0e104cd  7s in state, 35s old
      failed: hs land: gate-failed; gate land: repo:fast: $ bun scripts/test-ultrafast.ts · repo:fast: 190 spec files under 0.25 s each that start no world · order: left out of Q-b1d5b1: rules-arith: fails gate land: repo:rules: (fail) arithmetic > takes a product before a sum, and parentheses group [7.06ms]
(1 landed hidden; --all shows them)

$ hs landing history
2026-12-14 17:28  gate-failed     land-mxnjptoo-xtu7  e77f243e
    left out: rules-arith (culprit: fails gate land: repo:fast: (fail) arithmetic > takes a product before a sum, and parentheses group [3.42ms])
2026-12-14 17:27  landed          land-mxnjola9-32zn  2d651ff3
    stacked: quotient-spec, readme-landing, arith-comment  closed: -  gate: land passed
    left out: rules-arith (culprit: fails gate land: repo:rules: (fail) arithmetic > takes a product before a sum, and parentheses group [7.06ms])

$ git log --oneline main            (and the same three on the bare "origin")
2d651ff3 Arithmetic: say which way a difference and a quotient run
e17a7701 README: one line on how a branch lands
bc9752cc Arithmetic spec: a quotient rounds down, and by nothing is nothing
d7480f5d Replay: hs landing gate (fast checks and the rules subset)
```

What this shows: three good branches landed in one run (gate 11 s each trial), the bad one was found by
bisecting a failed four-branch batch (four gate trials, 28 s), named with the failing spec, and left out; trunk ran
green throughout and was pushed; the failed entry stays in `hs landing` until someone resumes it
(`hs landing resume Q-ad0eb8 --apply`, which the dry run showed as `failed → queued`).

## Friction found

1. The failed entry gives no next step, and its headline reason is the wrong line. `Q-ad0eb8` says `repo:fast: $ bun
   scripts/test-ultrafast.ts · repo:fast: 190 spec files ...`: the command and the count, not the failing spec; the
   spec is only at the end, after `order: left out of`. `hs landing` prints no `next:` line for a failed entry
   (the external-queue section does).
2. After a partial landing the left-out branch is re-queued and the same run gates it again at once (16 s), though the
   run had just seen it fail at that SHA.
3. The run printed nothing for the first 11 s (trunk status read, worktree made): no "trunk green" line, no
   "landing Q-..." line. The first line is a gate line.
4. `hs landing history` times are UTC (`17:28`) where the progress lines are local (`12:27`).
5. The gate's worktree has no node_modules or generated files, and `[land]` has no link or setup (only `[adopt]`
   does), so the replay needs `prep.sh` in each task. A workspace package linked from `node_modules` pointed at the
   original clone's source until `prep.sh` relinked it, so a first gate ran the wrong `kyr-lang`. (Found here; NS-557
   added `[land] link` and `[land] setup`, which now cover this: the replay's `prep.sh` is what `setup` replaces, and a
   linked directory that reaches the main checkout's sources is warned about.)

## What this replaces

In Kyrie's own scripts: `scripts/landing/queue.sh` is the watcher over one queue file of `<tag> <worktree> <sha>` lines;
`gate.sh` makes the gate worktree, rebases, runs `check:fast` and `test:small` (once more on failure) and calls
`land.sh`, which waits for CI to be idle, pushes and fast-forwards the owner's checkout; `stack.sh` cherry-picks
branches in order; `finish.sh` readies a branch (check:fast, test:small, push, dispatch CI). In this replay
`hs landing enqueue --batch` is the queue line, `hs landing run` is the watcher, the stack and the gate (a gate
worktree, `[gate.land]`, bisect to find the culprit), `[land] publish = "push"` is the push, and `hs landing` is the
view of what failed and waits. Not replaced or not exercised here: the register rebase (`rebase-register.sh`), the
reverts guard, `fold.sh`, waiting on GitHub CI after the push, `full.sh`, and the warm caches (`cache-seed.sh`).
