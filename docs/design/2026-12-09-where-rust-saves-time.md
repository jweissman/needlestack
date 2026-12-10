# Where Rust saves time, measured

**Status:** measurement and recommendation, 9 December 2026 (NS-383). Read with [a fast hs by default](2026-12-08-fast-hs-by-default.md),
[the Rust core brief](2026-12-07-rust-core-brief.md) and [the kernel](../haystack/kernel.md).

The owner's question: if 95% of operations are unchanged, hsr is probably not worth it; but would compiling silver,
generating reports or answering gold fact-dimension queries be genuinely better in Rust?

## BLUF

**Keep hsr. Grow it only in two narrow places. Do not make it the place where new work goes. Revisit by a tripwire.**

- **The owner's suspicion is mostly right about time.** What makes work slow in this repository is not hs reading the
  register. A landing takes about 2.5 minutes: `bun test` is 78 s of wall time, run twice, and `hs verify --pure` on this
  repository is about 74 s because it runs the declared checks. Both run TypeScript's tests and the repository's own commands. A
  Rust core changes neither. The reads hsr speeds up save 25 to 45 ms per command at real sizes (Rust 3 to 9 ms, Bun
  29 to 51 ms). Even 500 of them a day is about 20 seconds: less than one landing.
- **By command count, hsr answers little today.** Three exact argument lists out of 62 commands (`register --json`,
  `atlas --json`, `lint --json`). Receipts cannot say how often; no log records read commands (see
  [the share](#the-share-of-real-invocations)). My estimate is under 10% of real invocations now, and 30 to 45% after stats and
  `verify --pure` join the native list.
- **Where Rust is genuinely better is scale and cold start, not any kind of task.** It is 3 to 9 times faster at silver
  compilation (parse register and atlas into facts) at everyday size, and still 2 to 4 times at 100k items. It is
  3 to 9 times faster at the stats report, and `verify --pure` bookkeeping at 10k drops from 190 ms to 24 ms. For gold
  queries, the **warm kernel**, not the language, gives the big win: a warm request takes 0.1 ms in either
  implementation up to 10k items.
- **Grow:** (1) `verify --pure` on the native list (NS-350). **`stats` is no longer an hsr command (NS-460):** it re-parsed
  register history on every run (about 0.74 s on a 1 MB register with 200 commits, against 0.31 s for a warm hs) and had not
  followed hs's history model (NS-428), so `hsr stats` now says it is not native and `hs stats`, with its history cache, answers; (2) make a warm `kernel` session the default way agents ask gold queries.
  The language matters there only for the first load (17 ms against 60 to 120 ms at 10k items; 104 ms against 672 ms at 100k).
- **Do not grow** into report rendering, landing, dispatch, agents or anything that runs declared commands. They gain
  nothing and each one adds to the parity bill.
- **Drop if** the native list stops growing for a release, a parity break reaches a user, or the 5-target release matrix
  costs a release. Dropping is cheap: the TypeScript hs is the reference and the fallback.

## What was measured, and how

- Machine: this Mac, shared with other lanes. Load average was 6 to 11 throughout, so treat every figure as about plus or minus 15%.
  Ratios are steadier than absolute times.
- `hs` is `bun bin/hs` (Bun 1.4.4). `hsr` is `cargo build --release` of this lane, called directly with `--root`. "Front door"
  is the same binary named `hs` with `HS_FALLBACK` set, as installed.
- Median of 11 runs after 2 warm-up runs (7 at 100k, 5 for some kernel rows). No `hyperfine`: a small Bun script
  (`Bun.spawnSync`, wall time including process start). Telemetry was off.
- Repositories: `examples/orchard` (the example registers; `ledger` and `kestrel` have no `.haystack`, so `orchard`
  and `widget-repo` stand in), this repository read-only through `--root` (about 420 rows, no providers), and synthetic registers of 10k and
  100k items from `scripts/scale.ts` (3 commits of history).
- "Cold" is a new process per question, so the whole path is paid. "Warm" is one `kernel` session answering the same
  question 20 times after the first.
- Raw data: `bench-cli.ndjson`, `bench-hsr-direct.ndjson`, `bench-kernel.json`, `bench-startup.json` and the scripts in the
  session scratch directory (`/private/tmp/claude-501/-Users-joe-Work-research-needlestack/060cb491-e233-400f-b206-086c9afb4595/scratchpad/perf`).
  It is not kept in the repository.

## Measurements

### Process startup (milliseconds, in `examples/orchard`)

| What | ms |
| --- | --- |
| `git rev-parse HEAD` | 5.6 |
| `hsr --help` | 3.0 |
| `bun -e 0` (the runtime alone) | 18.1 |
| `bun bin/hs --version` | 46.6 |
| front door `hs --version`, handed over to Bun hs | 55.1 |

A Bun hs command pays about 18 ms for the runtime and another 10 to 30 ms loading and running hs's own code before it
does any work. hsr pays about 3 ms. **Handing a command over costs about 8 to 10 ms on top of the Bun hs.** That is the whole price
of the front door for every non-native command.

### Commands, hs (Bun) against hsr (milliseconds, median)

Saving is hs minus hsr. The `hsr` column for stats and `verify --pure` is hsr called directly: **the front door does not
answer them natively yet**, so an installed `hs stats` costs what the hs column says plus about 8 ms.

| Command | Scale | hs ms | hsr ms | Saving | Native in front door today |
| --- | --- | ---: | ---: | ---: | --- |
| register --json | orchard | 29 | 3.4 | 26 (8.6x) | yes |
| register --json | this repo | 38 | 5.8 | 33 (6.6x) | yes |
| register --json | 10k | 63 | 19 | 44 (3.3x) | yes |
| register --json | 100k | 366 | 202 | 164 (1.8x) | yes |
| atlas --json | orchard | 36 | 5.3 | 31 (6.9x) | yes |
| atlas --json | this repo | 51 | 9.3 | 42 (5.5x) | yes |
| atlas --json | 10k | 100 | 38 | 63 (2.7x) | yes |
| atlas --json | 100k | 941 | 391 | 550 (2.4x) | yes |
| lint --json | orchard | 31 | 5.3 | 26 (5.9x) | yes |
| lint --json | this repo | 40 | 8.2 | 32 (4.9x) | yes |
| lint --json | 10k | 79 | 21 | 58 (3.8x) | yes |
| lint --json | 100k | 747 | 193 | 554 (3.9x) | yes |
| stats | orchard | 96 | 73 | 23 (1.3x) | no |
| stats | this repo | 179 | 192 | -13 (0.9x) | no |
| stats | 10k | 274 | 99 | 175 (2.8x) | no |
| stats | 100k | 5,840 | 676 | 5,164 (8.6x) | no |
| verify --pure | orchard | 176 | 107 | 69 (1.6x) | no |
| verify --pure | widget-repo | 120 | 59 | 61 (2.0x) | no |
| verify --pure | 10k | 190 | 24 | 166 (7.9x) | no |
| verify --pure | 100k | 1,564 | 219 | 1,345 (7.1x) | no |
| verify --pure | this repo | about 74,000 | not measured | none expected | no |

Notes on the table:

- `verify --pure` on the examples and synthetic registers runs only a few cheap declared checks. On this repository it runs
  the repository's own checks (tests and types), and it took 74 s once under `HS_PHASES=all`. Nothing but those commands matters there.
- `stats` on this repository is not faster in hsr (192 ms against 179 ms). Roughly 150 ms of hsr's time is neither process start nor
  register parsing. I did not find out where it goes (candidates: the 200-commit history walk, git subprocesses, readings). It must be
  profiled before NS-350 is counted as a saving.
- Front-door timings equal the hsr column for the three native commands (within 1 ms) and the hs column plus about 8 ms for the others.
  An earlier run of mine measured hsr with `HS_FALLBACK` set, which turns hsr into the front door and hands stats and
  verify over. Those rows were discarded.

### Phases (derived: hsr has no phase output, and `HS_PHASES=all` shows only hs's steps)

| Phase | hs (Bun) | hsr |
| --- | --- | --- |
| process start | about 18 ms runtime plus 10 to 30 ms of code load | about 3 ms |
| config, register parse, atlas, lint (this repo, about 420 rows) | about 15 to 25 ms | 2 to 6 ms |
| the same at 10k items, parse plus compute plus render | about 45 to 80 ms | 16 to 35 ms |
| the same at 100k items | 350 to 930 ms | 200 to 390 ms |
| `stats` render at 10k | `HS_PHASES=all`: history 0.0 s, health 0.1 s, the rest is compute and render | not exposed |
| providers | not measured: repositories with providers are always handed over | not measured |

So **startup is where Rust wins most (about 7 times)**. Parsing and compute win about 2 to 3 times. At 100k items the output
(serialising 100k rows as JSON) is a growing share of both and the ratio falls to about 2.

### Kernel queries: cold and warm (milliseconds)

Cold is a process per question. First request is the first answer in a session, which loads the snapshot.
Warm is the median of the next 20 identical requests.

| Scale | Question | hs cold | hsr cold | hs warm | hsr warm |
| --- | --- | ---: | ---: | ---: | ---: |
| orchard | summary | 58 | 18.5 | 0.1 | 0.1 |
| orchard | items (50) | 57 | 17 | 0.1 | 0.1 |
| orchard | atlas | 56 | 17 | 0.0 | 0.1 |
| orchard | verify | 175 | 117 | not run | not run |
| this repo | summary | 61 | 19 | 0.1 | 0.1 |
| this repo | items (50) | 65 | 19 | 0.1 | 0.1 |
| this repo | atlas | 66 | 20 | 0.0 | 0.1 |
| 10k | summary | 101 | 18.5 | 0.6 | 0.3 |
| 10k | items (50) | 98 | 17 | 0.1 | 0.1 |
| 10k | atlas | 109 | 17 | 0.3 | 0.2 |
| 10k | verify | 199 | 41 | not run | not run |
| 100k | summary | 653 | 114 | 9.0 | 6.4 |
| 100k | items (50) | 633 | 110 | 0.7 | 0.1 |
| 100k | atlas | 766 | 124 | 3.1 | 2.0 |
| 100k | verify | 2,082 | 242 | not run | not run |

A kernel session's first request costs the same as a cold request. After that, **both kernels answer in well under a
millisecond up to 10k items**, and in single-digit milliseconds at 100k. The language buys nothing once a process is warm.
It buys a lot for the first answer: 5 to 6 times faster at 10k and 100k.

## The share of real invocations

**The data to measure this does not exist.** hs does not log commands. The files under the owner's `.git/haystack` are:

| File | What it records | Rows |
| --- | --- | ---: |
| `receipts.ndjson` | gate, verify, publish, agent and capability runs, 2 to 8 December | 517 |
| `readings.ndjson` | pin and ratchet readings | 1,921 |
| `landings/` | landings | 14 |

Of the 517 receipts, 142 are `direct` (a person or agent ran a command) and 375 are `requested` (needle asked). Of the
direct ones, `verify` is 110, `gate` 17, `publish` 7 and `pins` 5, `ratchets` 2. **Read commands (`register`, `atlas`, `lint`, `stats`, `punchlist`) leave
no receipt**, so the commands hsr answers are exactly the ones that are invisible here. I did not read agent session transcripts: that was
not permitted in this lane.

What can be said from the catalogue and the code:

1. The front door answers exactly three argument lists. `hs register show S-7`, `hs atlas --items`, `hs lint` (text),
   `hs register` (text) and every other form are handed over. Repositories with providers are always handed over.
2. The catalogue has 62 commands; 26 read nothing beyond the kernel ([kernel.md](../haystack/kernel.md)). Three are
   native: **5% by catalogue**.
3. The commands the repository tells people to run first are `hs stats` and `hs verify`, then `hs register`, `hs atlas --items`,
   `hs ratchets`. Of those only `register --json` and `atlas --json` match a native list entry.
   `verify` is by far the most visible direct run (110 of 142 direct receipts) and is not native.

**Estimate:** hsr answers under 10% of real invocations today. If NS-350 puts `stats` and `verify --pure` on the list it
would be roughly 30 to 45% by count, because those two are the most common human and agent entry points. This is a guess from the
catalogue and receipts, and I flag it as one. **By time it is much smaller**, because `verify` is dominated by checks hsr
does not make faster.

Cheap way to get the real number: have the front door append one line (command words, native or handed over, milliseconds)
to a local file under `.git/haystack`, as readings are. A week of that would settle it.

## Analysis

### Where the time goes in the slow paths

| Path | Time | What it is | Can Rust change it? |
| --- | ---: | --- | --- |
| a landing | about 150 s | `bun test` twice, `repo:check`, lint, pins | no |
| `bun test` (512 tests, 110 files) | 78 s wall (user 23 s, sys 33 s) | TypeScript tests; over half the CPU is kernel time, mostly spawning `hs`, `git` and `bun` | not the tests; see below |
| `bun check` | 0.1 s as reported | no type errors in 271 files, cached | no |
| `hs verify --pure` here | about 74 s | runs the declared checks | no |
| `hs stats` here | 180 ms | history, git, health | maybe: profile first |
| a native-eligible read here | 38 to 51 ms (Bun) | startup plus parse | yes, to 6 to 9 ms |

The suite has about 200 `hs(` call sites and 88 `Bun.spawn` calls in tests. Each Bun hs spawn costs 30 to 50 ms. If those commands
were answered by hsr the suite would save time, but they are overwhelmingly write and landing commands (the code under test), which
must stay TypeScript, and a test that checks the TypeScript hs must run the TypeScript hs. Rust could trim only the test spawns of read
commands. I did not count how many are, and I expect a small share of the 78 s. The honest answer to "can Rust shorten a landing" is no, not
meaningfully. Running the suite once instead of twice (or sharding it, as [pals clusters](2026-12-03-pals-clusters.md) propose) is
the lever, and it needs no new language.

### Silver compilation (parse register, atlas, providers into facts)

This is where hsr is best: 3 to 9 times faster at everyday sizes, 2 to 4 times at 100k. For a 400-row register that is
25 to 45 ms a command. It matters when something runs many commands in a row (the test suite, a landing's gate, an agent
looping `hs`). It does not matter once per human command. Providers are not measured and not native: a repository with providers
(Kyrie) is always handed over, so for the adopter who most needs silver compilation hsr gives nothing yet.
NS-350's provider support is where this question gets a real answer.

### Reports

`stats` is the one report measured. Rust is 2.8 times faster at 10k and 8.6 times at 100k, but not at this repository's size (no gain). Reports are
dominated by git and by walking history, not by parsing; hsr is spawning the same git commands. The gain appears only
where hs's algorithms are quadratic-ish (100k), which is where TypeScript can still be fixed (NS-330 took stats from 456 to 146 ms
without changing language). I would not move report generation to Rust for speed.

### Gold queries (kernel questions)

This is the strongest case, but the winner is **warm**, not **native**. A kernel session answers in 0.1 to 0.6 ms in both
languages at 10k items against 17 to 109 ms cold. The best move for an agent or a model that asks many questions is to hold one
`hs kernel` session open. That is available in the TypeScript hs today and is nearly as fast as Rust warm. Rust's remaining
advantage is the first load (60 to 120 ms against 17 ms at 10k, 650 against 110 at 100k) and memory. A long-lived process
also removes the need for the front door's 8 to 10 ms handover on the commands that stay TypeScript, if porcelain called a
warm kernel; but the [fast-hs brief](2026-12-08-fast-hs-by-default.md) already found that porcelain calling a *cold* kernel is slower, not faster.

### Cost side

| Cost | Size |
| --- | --- |
| Two implementations | `crates/hsr` is 6.7k lines of Rust against 18.4k of TypeScript under `apps/haystack/src` (about a third, doing a third of the commands' read paths) |
| Parity | `scripts/parity.ts` (225 lines): 150 kernel requests, plus porcelain bytes and exit codes for each native command, on every repository shape. A command joins `NATIVE` only when it passes. CI runs it in the `hsr` job |
| Release matrix | 5 native targets (linux x64 and arm64 musl, darwin x64 and arm64, windows x64), beside the Bun builds. A release failed on a tag-name bug on 8 December (see `711010e`) |
| Behaviour drift | every behaviour change in TypeScript is a change in Rust. The conformance suite as the shared spec (NS-384) is the way to keep this affordable |
| What it protects | every non-native command still works if hsr is absent; the cost of being wrong is slower, not broken |

The cost is not large and is already largely paid. It scales with the *number* of native commands, which is why the
recommendation is to keep the list short and bought by measurement.

## Recommendation, restated

1. **Keep** hsr as the native front door for the three commands it answers. It is correct (parity-proven) and saves 25 to 45 ms where it applies,
   up to 550 ms at 100k.
2. **Grow narrowly**, each step conditional on a measured saving at the sizes people actually have:
   - NS-350 (stats, `verify --pure`) only after hsr's `stats` is profiled on this repository (192 ms against 179 ms). The saving is real at 10k+
     (175 ms; 166 ms) and absent at about 400 rows.
   - Prefer a warm `hs kernel` session for agents and models. It needs no new Rust.
   - Add the one-line local log to the front door, so the next decision uses real counts.
3. **Do not grow** into reports, landing, dispatch, anything that executes declared commands, or anything the TypeScript hs
   must remain the reference for.
4. **Tripwire to drop:** the native list does not grow in one release; a parity break reaches a user; or hsr's release matrix blocks a release more than once.
   Then retire the front door and keep the kernel only if a consumer still wants it.
5. **Real wins are elsewhere:** stop running the suite twice per landing, shard it, and cut process spawns in tests.
   That is where the 2.5 minutes are.

## Not measured

- Provider-backed repositories (always handed over; no example with providers was reachable here).
- Per-phase hsr timings (no phase output; derived by subtraction).
- `verify --pure` on this repository for hsr (it would run the same declared checks).
- hsr's `stats` slow path on this repository (unexplained 150 ms).
- Real command counts (no log; transcripts not read).
- Installed release builds (LTO, stripped) and Linux, where process spawning is cheaper than on macOS.

## What hsr answers and what it leaves to hs (NS-460)

hsr answers what it can prove equal to hs: the kernel, `register`, `atlas`, `lint` and `verify --pure`. It does not answer
anything derived from register history: `hsr stats` exits 1 with "not native", and the front door hands `stats` to the
TypeScript hs, which keeps the history cache (`<git dir>/haystack/history.json`) and the one history model of NS-428. hsr
does not read that cache (its key includes hs's own parser source, which hsr cannot compute) and never writes it. A history
command comes back to hsr only with a parity case against hs's model. Measured on a synthetic 10k-item register (1 MB, 200
commits): old `hsr stats` 0.74 s, warm `hs stats` 0.31 s, `hsr stats` now refuses in 5 ms.
