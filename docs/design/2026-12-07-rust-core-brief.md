# Brief: a minimal Haystack core in Rust

> Superseded in part by docs/design/2026-12-08-hsr-parity-brief.md; how far hsr grows is set by docs/design/2026-12-09-where-rust-saves-time.md.

_Corrected by [the parity brief](2026-12-08-hsr-parity-brief.md) (2026-12-08): register cells decode `\|`, and declared commands run through `sh -c` as written._

_For a builder starting cold: an engineer or a coding agent. It is a spike, not a rewrite. The
TypeScript hs in this repository stays the reference, and the spike is judged by matching it._

## The job in one paragraph

Build `hsr`, a single static binary that does the read-and-verify core of Haystack fast enough to
feel like a system tool (git, ripgrep). Given a repository with a `.haystack` file, it reads the
register, the atlas and any declared providers into one snapshot. From that snapshot it answers
`stats`, `register`, `atlas`, `lint` and `verify --pure`, in JSON that matches what the TypeScript `hs`
prints for the same repository. The puzzle it must solve is Kyrie's: a mature repository whose
claims live in its own files and formats, read through a provider command, with nothing dropped and
everything failing closed.

## Why Rust, and what that does not change

- **Startup and parsing.** Every TypeScript hs command pays about 60 ms before doing any work.
  At 10k register items, `stats` takes about 750 ms. A Rust binary should start in about 5 ms and parse 10k rows in a few ms.
- **hs never runs JavaScript itself.** Pins are checked in two ways. *Statically*, by reading test
  names out of test files as text. *Dynamically*, by running the repository's own declared command
  (`bun test`, `pytest`, a script). Ratchets and measures run declared commands and read a number.
  Providers are declared commands that print JSON. So the core is **parsers plus a process
  spawner**, and Rust is a good fit. JavaScript, Python and Go appear only as text to scan for test
  names, or as programs to spawn.

## What it parses

| Input | Shape | Notes |
| --- | --- | --- |
| `.haystack` | TOML | `[register] sources, states, kinds, columns`; `[atlas] source, aliases`; `[pin.N]`, `[ratchet.N]`, `[measure.N]`, `[support.N]` (`command`, `inputs`, `baseline`, `compare`); `[provider.N]` (`command`, `inputs`, `timeout`); `[gate.N] requires` |
| Register | Markdown tables, one or more per file, under `#`/`##` sections | Columns are found by header aliases (`id`/`ID`, `status`/`state`…). A status cell may be narrative: `open (2026-11-20): acceptance: …` or `**fixed**: proved by …` is read by its leading word when punctuation bounds it. Repository words map onto four states (`fixed` → closed). `needs` holds space-separated ids, `initiative` an id, hashtags come from the text. Cells keep `\|` escapes. Sources may be globs, or `provider:NAME` |
| Atlas | Markdown headings `##`–`######` | Labels (`I`, `A`, `1`, `a`, generated when absent and never repeating), optional `` `key` `` at the end of a heading, capability lines ``- `cap.id` title``, and pin lines under them: ``- pin[ `id`]: CLAIM → FILE › TEST[; FILE › TEST…][ (ITEM)]`` (`->` accepted) |
| Test files | text | JS/TS: `test`/`it`/`describe` calls (with `.each`, `.skip`, nested describes joined by ` > `). pytest: `def test_`, `class Test… > method`, skip marks. Go: `func TestX`. RSpec: `describe`/`context`/`it` by indentation. A pin holds *statically* when its named test is declared and not disabled |
| Provider manifest | JSON on stdout, `"schema": 1` | `revision`, `pins[{id, claim, proofs, capability, holds}]`, `items[…]`, `capabilities` (a tree), `summary` with counts and set digests; a census file of ids |
| Ratchet baselines | JSON (`{"value": n}`), plus set baselines (lists of edges or ids) | Compare `nonincreasing` / `nondecreasing`; a set may only shrink |
| Sprint files | Markdown | ids under `## stream` headings |
| git | `rev-parse`, `log --name-only`, `cat-file --batch` for blobs | history drives flow and age |

## What it must do (in order)

1. **Read facts**: config, register (including provider items), atlas (including provided
   capabilities and pins), into one immutable snapshot at a revision.
2. **`hsr register [--json]`, `hsr register show ID`, `hsr lint`, `hsr atlas --json`, `hsr stats --json`.**
3. **Providers, failing closed**: run each declared provider once (argv, timeout, no shell). Any of
   these fails the gate, and a missing id is decided by identity, never by a count:
   - a nonzero exit, a timeout, or malformed JSON;
   - a wrong schema or a stale revision;
   - a duplicate id, or a summary or digest that doesn't match;
   - an id the census holds that the manifest no longer gives.
4. **`hsr verify --pure`**: lint, static pins (intrinsic and provided), ratchets (run the command,
   compare with the baseline), set baselines. It reads no local state and writes none. Exit 0 or 1,
   with every verdict as `holds | fails | unknown`. A check that could not run is `unknown`, never
   `false`.
5. **Local state** under `<git-dir>/haystack` (resolved by `git rev-parse --git-dir`, so linked
   worktrees work): a cache of provider results keyed by the digest of their declared inputs.

## Out of scope

- needle, pals, agents, lanes, landing, sprint planning, health scores, the TUI, MCP and any model.
- Writing the register (patches come later, behind the same parity rule).
- Running dynamic pin proofs (`validate`), which is spawning the repository's test runner and can come second.

## The rules that carry over

- **No "run any command" path.** Every process is a declared, named check or provider, run as argv.
- **Fail closed.** Never pass by dropping a claim, flattening a taxonomy, or rewriting a person's words.
- **Bronze stays whole.** Cells are read and never normalised in place.
- **Tests never use the network.**

## The interface to match

Match the kernel contract, [docs/haystack/kernel.md](../haystack/kernel.md): `hsr kernel` speaks the
same NDJSON protocol (hello, summary, items, item, atlas, pins, providers, verify), with bounded
answers and items sent once. [scripts/parity.ts](../../scripts/parity.ts) runs the same requests
against both kernels and names every difference by its JSON path. The porcelain's own `--json`
output (`register --json`, `atlas --json`) is **not** the target: it copies items into every atlas
node, which made a 10k atlas 3.1 MB compact.

## How it is judged

1. **Parity.** A harness runs `hs` (TypeScript) and `hsr` on the same repositories and diffs their
   JSON (`register --json`, `atlas --json`, `stats --json` minus timings, `verify --pure --json`
   verdicts):
   - `examples/magpie`: Kyrie's shapes, with narrative status cells, a provider, shared claims and families;
   - `examples/widget-repo`, `examples/kestrel`, `examples/orchard`;
   - the synthetic registers from `scripts/scale.ts` at 100, 1k and 10k items;
   - this repository itself.

   Every difference is either a bug or a written decision.
2. **Speed**, measured with `scripts/scale.ts`'s repositories: at 10k items, `register`, `lint`,
   `atlas` and `verify --pure` (no ratchet commands) each under 30 ms, and `stats` under 100 ms.
   Growth stays linear.
3. **Kyrie**: on a clone with a provider over Kyrie's own readers (about 2,850 items, 322
   capabilities, 1,078 claims), `hsr verify --pure` gives the same verdicts as `hs`, and fails closed
   when the provider's output is truncated or stale.

## Suggested shape

- One crate with no async: `std::process` for spawning, `toml`, `serde_json`, `regex`, `globset`.
  A Markdown table and heading reader written by hand, line by line, keeping line numbers (no
  general Markdown parser is needed).
- Modules: `config`, `register`, `atlas`, `pins` (the syntax and the test-name readers), `providers`,
  `checks`, `snapshot`, `state`, `cli`.
- JSON output types mirror the TypeScript ones field for field, so the parity diff is mechanical.

## Deliverables

- `crates/hsr/`, built with `cargo build --release`.
- The parity harness (`scripts/parity.ts`, or a Rust test that shells out to both).
- A short report:
  - the parity diffs left and what each one means;
  - the timings next to the TypeScript ones;
  - what turned out hard, and whether a Rust core behind the TypeScript porcelain (spawned as plumbing) looks
    worth it.
