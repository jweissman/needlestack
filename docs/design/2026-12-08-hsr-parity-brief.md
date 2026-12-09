# Brief: hsr, from fast to a drop-in kernel

> Scope narrowed by docs/design/2026-12-09-where-rust-saves-time.md: keep hsr, grow it narrowly, do not grow into reports or landing.

_For the builder of `hsr` (../hsr), continuing from where the spike is now. It follows
[the first brief](2026-12-07-rust-core-brief.md), which this one corrects in two places._

## Where hsr stands (measured 2026-12-08)

Speed is done. At 10k items, loading the register, a deep atlas and all 10,100 rows takes 19 ms,
against 128 ms for hs. Loading alone takes about 11 ms. Keep it there.

Correctness on real repositories is not done. Run the bar:

```sh
bun scripts/parity.ts --suite --b "../hsr/target/release/hsr kernel"
```

The suite sends the 25 requests in `scripts/parity.ts` to hs's kernel and to hsr's. It runs them on
six repositories:

- a synthetic 1k register;
- the four examples (`magpie`, `kestrel`, `orchard`, `widget-repo`), each copied into its own git
  repository and adopted the way a user would: `hs init --apply` where there is no `.haystack`, and
  magpie with its spec provider, which is Kyrie's shape;
- this repository.

Today hsr matches 16 of 25 on four of them, 13 on this repository and 11 on magpie. hs matches
itself on all 150.

## The goal

hsr can replace hs's kernel and nobody notices, except that it is faster. The suite matches 150 of
150 with every speed figure held. Nothing else is in scope: no porcelain, no new commands.

## What to change, in order

1. **Five operations hsr does not have yet:** `config`, `sprint`, `notes`, `readings`,
   `nominations`. They are specified in [docs/haystack/kernel.md](../haystack/kernel.md). With them,
   `hello`'s list of ops and the `unknown_op` message match too. That is 9 of the missing answers on
   every repository.
2. **Escaped pipes are decoded.** In a register cell, `\|` is how Markdown writes a literal `|`, so
   the text is `a|b`. The first brief said cells keep `\|`; that was wrong. Reading the escape is
   reading the cell, not rewriting it. This is 2 answers on this repository.
3. **Declared commands run as written, through `sh -c`.** A ratchet, measure, pin or support command
   is written in `.haystack` by the repository's owner, with pipes and `||` if they like. hs runs it
   with `sh -c COMMAND`, in its own process group, with a timeout that kills the group. The first
   brief said "argv, no shell"; that was wrong for declared commands. The rule against a "run any
   command" path is about workers and pals taking commands at runtime, and it still holds. Provider
   commands are declared too, and run the same way. Today hsr's `verify` on this repository is
   `unknown`: it refuses three ratchets for their syntax, and `tests_haystack` times out.
4. **Proof names split as hs splits them.** A pin's proofs are separated by `;` only where another
   proof (`FILE ›` or `FILE >`) follows. Any other `;` belongs to the test name. The rule is in
   `apps/haystack/src/pin-syntax.ts` (`splitProofs`, NS-201). On this repository hsr says 10 pins do not hold that do:
   - with a `;` inside the test name: `steward/the-steward-runs-only-what-it-is-granted`,
     `steward/the-steward-answers-where-it-was-asked-once-and-speaks-for-the-household`,
     `evolve/variants-are-the-parent-and-its-mutations-scored-by-judge-gates-a-test-and-a-small-diff`,
     `pals/pal-code-starts-no-process-outside-its-declared-outlets`, `pals/a-pal-voice-is-offered-no-tools`;
   - inside `describe("journeys", …)` in `e2e/journey.e2e.test.ts`:
     `journeys/the-gates-catch-a-count-an-existence-test-and-a-boundary-regressing`,
     `journeys/a-pin-is-an-executable-claim`, `journeys/a-sprint-goes-from-plan-to-cycle`,
     `journeys/one-selector-picks-items-and-defines-streams`,
     `journeys/the-fire-warden-lands-in-priority-order-and-keeps-a-lane-per-stream-from-the-burnzone`.
     The cause is not known yet. Find it, and add the case to your tests.
5. **Never answer for another repository.** `--root PATH` is the repository. When it has no
   `.haystack`, refusing (`failed`, saying `hs init` proposes one) is acceptable. Walking up to a
   parent's `.haystack` is not: in `examples/magpie` hsr answered with this repository's register.
   Stop at the repository's own top (where `.git` is).

## Decided, and on hs's side

- **Reads never start a provider.** This is rule 4 of the contract, and hsr already follows it. hs's
  kernel does not yet: it runs providers on the first read. NS-343 changes hs, and fixes in the
  contract two things both kernels must share:
  - where accepted results are kept;
  - the fault a read reports when there are none.

  Until then, on magpie the `summary`, `atlas` and `providers` answers differ by this alone. Do not
  change hsr to match hs's current behaviour.

## How it is judged

1. `bun scripts/parity.ts --suite --b "hsr kernel"` matches 150 of 150. The only exception is
   magpie's provider answers until NS-343 lands.
2. The speed figures hold. At 10k items, load plus atlas plus all items stays under 25 ms, and a
   single `item` under 20 ms, process start included.
3. A short report: anything you decided differently, with the reason. Every difference is either a
   bug or a written decision.

## The rules that carry over

- Fail closed: a check that could not run is `unknown`, never a pass.
- Bronze stays whole: cells are read as written, escapes decoded, nothing rewritten.
- Tests never use the network.
