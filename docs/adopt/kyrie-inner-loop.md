# Kyrie's inner loop, faster: a draft for its owner

> **30 December: patch 1's `--due` is withdrawn, and patches 2 and 3 are pull request 106.** Asked of real failures, `--due` would have caught almost nothing more than their push does. [Each file read once](#30-december-each-file-read-once)
> shortens the lane on a Mac and not on Linux, so it is not sent. [What came of it](#what-came-of-it) has the whole list.

Three patches against Kyrie's `main` at `f3d23fe03` (28 December 2026). Each applies alone. They are a draft: nothing of them was sent or merged. Times are from a Mac; an audit of 21 December found the builder's machine about five times slower.

## Where the time goes

| What is run | Time | |
| --- | ---: | --- |
| `test:small` | 15 s, 52 s of CPU | 854 specs, before every push |
| `ratchets.ts update` | 8.7 s | on every rebase |
| `check:fast` | 5.4 s | the types and the ultrafast specs are most of it |
| a rebase of 53 commits, with the merge drivers | 7.4 s | the drivers 1.4 s |
| the register's and the gadgets' readers, theirs and hs's | mostly 0.1 to 0.5 s | |

46% of the 3,449 commits since 14 December touch a register, and 16% touch documents alone.

## The patches

1. **[The everyday loop](kyrie-inner-loop/1-everyday-loop.patch).** It needs the release that carries NS-962, 963, 965 and 966; Kyrie's shadow workflow pins hs 0.3.20.
   - `bun run test:small --due` runs first the specs the change can reach, by what each read when it last ran (`hs proofs due`). Without the flag nothing changes. Of 39 real commits taken back one at a time the median made 41 of the 854 specs due, 3.5 s of 70 s by their kept times; a quarter made 368 or more due. The others run after them until hs has been right ten times in that clone, and are then left out. Every spec is recorded once first: 70 s here.
   - Where several helpers work at once, `[machine] slots = 3` in `.haystack` lets as many of hs's heavy runs go side by side; the default is one.
   - `bun run test:for --lately=60` adds what CI found red lately, and `hs ci watch` ends at the first failed job.
   - `check:fast` starts the register's check without the engine's preload: 0.44 s to 0.24 s.
2. **[The ratchets' reads](kyrie-inner-loop/2-ratchet-reads.patch).** It needs no hs. `ratchets.ts update` read files 42,922 times, 33,199 of them again, since each census reads the tree for itself. Kept once for that run: 8.7 s to 6.3 s. From a ledger loosened on purpose, both wrote the same file, byte for byte.
3. **[A scenario's second proof](kyrie-inner-loop/3-second-proof.patch).** It needs no hs. A scenario with two `Spec:` blocks joined both `In:` chains, so OR-12951 and OR-12963 named tests that are not there. `hs check` found them.

## What was tried

In a clone with all three applied: eslint over the changed scripts and `tsgo` over the repository pass, and so do the 118 tests of the 30 small specs that import a changed script. `test:small --due` was run whole once, with all 854 specs passing. Not run: Kyrie's full suite, its landing scripts, and anything on the builder's machine.

## Why `test:small` takes 15 seconds, and what does not help

Measured on 29 December at `2ee4139b3`, 874 specs: 14.4 to 16.3 s. It takes that because it is given it: the lane spends a budget of 50 s of the ledger's time, the cheapest
specs first, over three processes. Specs made faster let more of them in. So only the choice of specs shortens it, which is what `--due` does.

Tried on their machine-independent parts, and of no use:
- More processes: 14.6 s with three, 14.7 with four, 14.8 with six. Side by side they slow each other: the same 72 specs take 2.7 s alone, 3.4 s each by three, 5.0 s each by six. The cause was not found. A plain loop does not slow so, and the parse store takes no lock.
- `smol` off, the player's caches, engine hosts kept: within 3% of 10.8 s for one process.
- One or two garbage-collection threads, or no concurrent collection: 14.8 to 14.9 s, against 14.4 and 14.6 s without.

## What CI's red runs say

On the runs of 26 to 28 December:

- **Lately red:** a pick of 60 seconds held a spec that failed in 57% of 91 red runs, against 31% by nearness alone. This is unfair to `test:for`: what it caught never reached CI.
- **The first failure:** in 40 red runs the first job had failed at a median 4 minutes, and the run ended at 22.
- **Shared failures:** of 1,036 failed tests in 130 red runs, 321 were red on another branch that held some of the same unlanded commits. An earlier run contradicted that for 4, and 97 passed elsewhere already.

## Which commit broke a joined branch: running says, nearness does not

29 December 2026 (NS-964). Kyrie lands by stacking lanes on one branch, 10 to 82 commits at a time. Of the 25 such branches in its last 1,000 CI runs (28 December,
19:41, to 29 December, 23:16 UTC), 14 had a red run. Could hs name the commit whose change stands nearest to a failed test?

**How it was measured.** Each failed test that CI's log names and that needs no browser was run at the tip of its stack, at the commit main was at before it, and, where the
first was red and the second green, at the commits between them by halves. That gives the commit that turned it. Then the stack was ranked by how few imports
lie between the spec and a file the commit changed, the later commit first where two are as near.

| | |
| --- | --- |
| failures run | 49: 42 have a commit that turned them, 5 were red before the stack too, 1 passed here and 1 could not be told |
| different pairs of spec and commit | 34 |
| the nearest commit is the right one | 7 of 34 |
| it is among the nearest three | 21 of 34 |
| only one commit changed the spec or a file it imports itself | 14 times, right in 5 |

So nothing is built on nearness: four names of five would send somebody to the wrong lane. At the median 11 commits of a stack reach
the spec that failed, and 5 times the one that turned it did not reach it at all.

**Running is sure, and it is not dear.** Failures share their cause: one commit turned all 9 on one branch, another 10 of 13. A culprit takes about 6 runs of one test by halves, and
asking the one already found first saves 3 runs in 10 (243 for 345). All 49 took 16 minutes, four at a time. It also finds the failures that are not the stack's. That is NS-1013.

**What was built from it, and a correction** (NS-1013, the same day). `hs proofs blame` was run on four of these branches, of 15, 18, 25 and 78 commits, and names 30 failures. 29 are laid
where the measurement above has them. The last, `thread-census-wide.test.ts`, was counted above as red before the stack, and that was wrong: run by hand it passes there, and 231c5b493
turned it. So at least 43 have a commit, and at most 4 were red before. A branch took 5 to 9 minutes, longer than above, since setup is made afresh at each commit and what is named is run twice.

Two things misled earlier versions of it. A slow test was red once at the base while other suites ran, which had cleared the whole stack: the base is now asked twice. And worktrees
side by side wrote over each other's `node_modules/.cache`, where Kyrie keeps its adventures' heads, so tests failed by chance: each worktree now has a cache of its own (NS-1019). The
measurement above was made with that cache shared, and only these 30 of its 49 were looked at again.

This is one day of one repository, and imports were read from the source, with the data files it names, and not from what a spec was seen to read.


## 30 December: a red that a time budget let through, and whether hs would have

`test/small/engine-word-reads.test.ts` stood red on their main overnight. An edit of `src/frame/place-rest.ts` broke it, and the push's budget of 50 s, cheapest first over all of
`test/small`, had left it out. They now name three such specs by hand to run each time (47ed7449e5).

Asked of hs on a clone where 529 specs have a record of what they read, with that file edited: the spec is due, for that very file; it is the 8th cheapest of the 71 due, and
`--within 10` on three workers already runs it. hs chooses among the specs the change reaches, and their push among all. So nothing was built for it. Their other two were not on record there, so nothing is said of them.

That a spec lists whole folders (`src/frame/**.ts`) is on record too: 17 of the 360 of `test/small` with a record do, 6 s of the budget together. How many files a spec reads tells nothing, since each starts the engine, which reads 800 or more.

## 30 December: what would have warned of CI's reds

NS-1049. Kyrie's last 101 failed runs, from 29 December 17:06 to 30 December 20:52 UTC. Read by their own reader (`scripts/health/reds.ts`), 58 have a small spec red: 46 specs, 157 failures counted
run by run, 98 of them the first of that spec on that branch. (A reader of my own said 65 specs and 248 failures: bun says every failure again at its end, and it laid those on the last file named.)

**Choosing by what a change reaches: no.** Each branch's change was undone, as far as it still fitted (84 % of it at the median), in a clone where all 1,580 small specs had a record, and hs was asked
what must run.

| Of 97 failures on branches | would have run |
| --- | ---: |
| their push as it is now, 50 s and the three specs they name | 67 |
| the specs hs calls due, cheapest first in 50 s | 56 |
| both together | 70 |

Most of these changes make nearly every spec due, and the cheapest of those are the cheapest of all. The earlier figure, 41 of 854 specs due, was of single commits. So `test:small --due` is not offered.

**111 of the 157 are repeats**: 59 red before on the same branch, 21 on another that shared unlanded commits, 31 on another that shared none. 127 are of specs that their push picks today. Whether it was
run and passed, or was not run, the logs do not say.

**What would have warned, besides the push:**

| | specs | their kept time | failures, of 98 | red runs, of 48 |
| --- | ---: | ---: | ---: | ---: |
| those red on other branches in the 24 hours before, told by the logs, 5 s | 26 | 3.9 s | 33 | 27 |
| those that list the tree or read 50 of its files, none over 400 ms, told by hs's record | 121 | 11.3 s | 61 | 33 |
| those that list files themselves or by a script they import, none over 400 ms, told by their source | 148 | 11.0 s | 65 | 34 |

They count something over the whole tree, so any change may break them. The bound of 400 ms was chosen with the failures in view; at 800 ms the second line holds 66.

## 30 December: each file read once

The 121 specs above take 13 to 17 s on this Mac, by one process or by three. They read the same files again and again, and here the opening of files is what more processes wait for. That is also why more
processes did not help `test:small` on 29 December, which was left unexplained.

With a preload that keeps a source file's text for as long as its inode, size and two times are the same, and never one changed in the last two seconds:

| Three processes, two runs each | as it is | read once |
| --- | ---: | ---: |
| `test:small`, 890 specs | 15.8, 15.6 s | 11.1, 11.2 s |
| the 121 specs that read the tree (one run) | 13.3 s | 5.8 s |

No test failed either way. The largest process grew from 1.3 to 1.7 GB, which matters where three share 5 GB.

**On Linux it saves nothing.** Built with tests on a branch and run once by Kyrie's own CI (run 52851224499, all jobs green), the `test:small` step took 41 s; the last eight green runs of `main` took 32 to
46 s. Opening a file is cheap there. On the Mac the finished change took 13.2 and 12.1 s, against 17.4 and 17.1 for `main`, run in turn.

So it is not worth a pull request of its own: their builders work on Linux. The patch is kept in [kyrie-read-once.patch](kyrie-read-once.patch) for whoever pushes from a Mac.

## What came of it

| Tried for their push | Outcome |
| --- | --- |
| choosing specs by what the change reaches (`--due`) | refuted: 3 more of 97 first failures |
| running the specs lately red on any branch, 5 s | warns of 27 of 48 red runs; not built: their own `check:fast` is near its memory limit |
| each source file read once | a quarter to 30 % on a Mac, nothing on Linux; kept, not sent |
| saying that a failure is not new | in hs: `hs ci watch` now reads failed tests from CI's logs, where `ci.yml` publishes no report (NS-1050). 111 of the 157 failures were repeats |
