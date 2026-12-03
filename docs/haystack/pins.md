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
- `hs pins --run` runs the proofs;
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
- pins feed the **features** facet of `hs health` (delivered, and proven);
- the tutor's "atlas and pins" lesson;
- the burnzone: an item in a pinned capability is checkable;
- `hs ci`'s PR comment: which pins a change touches.

**Rules.**
- One claim per line: `- pin: CLAIM → FILE › TEST`.
- Several proofs are separated by `;`.
- A test name in backticks is taken literally, so it may contain `;` or `›`. NS-201 will make the backticks unnecessary.

**Owed** (from the gists):
- **`hs validate ITEM|capability`:** run one claim's proofs (NS-208).
- **Kinds of pin:** presence, absence, causality, contrast, continuity, parity,
  invariants, budgets, editorial acceptance (NS-210). The atlas could then say
  which capabilities have only shallow presence pins.
- **Human acceptance** as its own state, where "not read" is honest (NS-250).
