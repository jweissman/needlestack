# Pins: your feature list checks itself

**The experience.** You write what the product does as plain claims, under the
capability they belong to, and point each claim at the test that proves it:

```markdown
### B. Prices
- `price` What a basket costs
  - pin: a dozen is a tenth off → test/basket.test.ts › a dozen of one fruit is a tenth off
```

From then on the claim can't quietly stop being true:
- rename or delete that test, mark it `skip`, `todo` or `failing`, or let its last run fail: `hs verify` says which claim no longer holds;
- `hs check NS-12` runs the proofs one item claims (or a capability, an
  aspect, `all`), and records the results for the next `hs verify`: is it
  still true? A Python proof (`FILE.py`) runs through `python3 -m pytest`, or through unittest where there is no pytest.
  A method is named `OrderTest > test_zero`, or as unittest prints it, `OrderTest.test_zero`. unittest runs no `test_` function outside a class, and
  pytest does: `hs verify` starts neither and takes such a function for a test; `hs check` runs it, and says so where it is none;
- `hs pins --run` runs every proof;
- the atlas page shows each capability with its claims and their state.

**Why it matters alone.** A feature list in a README goes stale the day it is
written. Pins turn it into **executable documentation**. In the gists' words:
"every claimed proof still names a real, runnable test with its intended
semantic address."

The quasi-static check costs milliseconds, so it runs first in CI. When a person
asks "is this still true?", the answer is a command, not an archaeology dig.

**Try it** (examples/orchard):

```sh
hs atlas --items                     # the map, with each capability's pins and open items
hs verify                            # rename a pinned test in test/receipt.test.ts and watch it fail
hs pins --run                        # run every pin's proof and record the results
```

**How it composes:**
- pins are what makes a capability ready in `hs readiness` (delivered, and held);
- `hs stats proof` (NS-212; NS-522 renamed it from `evidence`, which still runs; the summary line says "N of M claims checked here") reads the atlas, pins, register and receipts, runs nothing, and counts where proof is thin, each count with its rows: tests or files that prove 3+ pins (fragile), pins whose test is gone or renamed, open items whose capability has no pin, open P0-P2 items with no owner (counted on the summary's work line), and the age of the last kept verify evidence with the pins that have no recorded result. Five rows per part; `--full` shows all; `--json` carries it as `evidence`;
- the tutor's "atlas and pins" lesson;
- `hs ci`'s PR comment: which pins a change touches.

**Where proofs live.** Any `test`, `it` or `describe` in a spec file, with
describe blocks joined by ` > `. A literal `it.each` table is one test per row,
named as the runner names it: `at 1280 by 800 it holds`. A spec listed in
`test/quarantine.json` (or `[pins] quarantine`) is held out on purpose: its
proofs don't hold, and say so.

**Rules.**
- One claim per line: `- pin: CLAIM → FILE › TEST`.
- Several proofs are separated by `;`.
- A test name in backticks is taken literally, so it may contain `;` or `›`. NS-201 will make the backticks unnecessary.
- A pin's id is its capability and its claim (`price/a-dozen-is-a-tenth-off`). Give it a name only when you need one: `- pin \`shard-2\`: CLAIM → …`. Then the same claim can appear twice (sharded proofs), and rewording the claim keeps its recorded runs. When two pins collide, `hs verify` suggests this.

**What a pin asks** (NS-210) is read from the words of its claim, so there is nothing to write beside it: a *limit* (never, only, refuses), an *agreement*
(the same, exactly), a *budget* (within, at most), a *condition* (when, if, fails), or only *presence*: something is there, or works. A capability
whose pins all ask only presence is held up by its good days. `hs stats proof` names those under "no limit", and `hs facts report pins-ask` counts every capability's.

**Owed** (from the gists):
- **Human acceptance** as its own state, where "not read" is honest (NS-250).

**Removing one.** `hs pins remove NAME` is `pin add` in reverse: a dry run that shows the edit to `.haystack`, applied with
`--apply`. It refuses while a gate requires the pin by name (`pin:NAME`) and says which gate.
