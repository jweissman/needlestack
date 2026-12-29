# Reads show the newest whole run, accepted or not

2026-12-29. NS-1004. Changes one consequence of NS-584 and NS-698; what "accepted" means stays as NS-394 has it.

## Decision

A read shows a provider's newest run when that run has no fault, also where `hs verify` was refused for something else, and says under the answer that
verify has not passed on it. What verify last accepted is shown when no such run is newer.

Unchanged: only a passing `hs verify` accepts, a read never starts a provider or promotes a result, a run with a fault (a lost identity, a truncated
list) is never shown, and gates judge a snapshot of their own, not a kept one. A result accepted at the commit that is checked out stays before a newer
run of another commit.

## Why

On a clone of Kyrie at 2ee4139b3, where hs verify was refused, every page showed the register as of the last pass. (Corrected the same day: the pins that
failed there were test runs recorded on that clone. In their CI, on a fresh checkout, hs passes. Whoever has run a failing test is in that clone's place.) An item filed since was
"no item" to `hs register show`, `hs info` and `hs context`, while the tables of `hs db query` had it. One red pin anywhere hid all new work until the
whole repository was green again.

NS-584 was that a refused run *read as accepted*. The mend for that was to keep the two apart and to say which was read. Holding back the newer one was
the cautious way to do it when nothing said on what basis an answer stood. Since NS-698 and NS-997 every answer does. Before a first pass, reads
have shown the unaccepted run since NS-692, for the same reason.

The acceptance test of NS-584 (`e2e/staleness.acceptance.test.ts`) changes with this: the accepted file must still be untouched after a refused verify and
the reads after it, but the new item is found, and marked.
