# The commands that serve needle, pals and agent-driving leave hs's catalogue

**Date:** 2026-12-16. **Status:** decided. This answers the catalogue question that
[haystack alone](2026-12-09-haystack-alone.md) left open, for NS-549 (shipped code back under 27,701 lines).

## Decision

These commands leave `hs`: `listen`, `wake`, `steward`, `work`, `agent`, `agents`, `warden`, `evolve`,
`cold` and `serve` (the runner protocol). Their modules (actor, work, steward, evolve, listen, pointers, genes, serve, and cold's run side) move into
`apps/needle/src/from-hs`, beside the frozen tools they serve. `bun apps/needle/src/from-hs/cli.ts COMMAND` runs them.
`nominations` stays, because `hs sprint nominations` runs it. Postbox's lobby and cron stay in postbox, because pals
imports them too and moving them would create a pals-to-needle cycle.

- **Kept, not deleted**, as the freeze requires: the code still typechecks under `bun check`, and its tests run with
  `bun run test:frozen`. Thawing needle brings them back with it.
- **Not removed:** `publish` and `intake` stay in hs. Both serve people as well as pals.
- `hs help` stops listing them. Calling one prints that it moved with needle and where its code is, and exits 2.
  Nothing else changes.

## Why

- hs's catalogue should be what an adopter uses: the register, checks, landing and adoption. Each of these commands
  either drives agents (held since 2026-12-09) or talks to needle or pals (frozen). None is used by Kyrie or the
  adoption guide.
- Measured on 2026-12-16, together they hold about 2,160 shipped lines that nothing else in hs needs. That is the
  largest single step toward NS-549's budget (31,416 lines then, against 27,701).
- Every line hs ships is loaded, tested and typechecked in every landing. Code nobody is changing should not cost
  the inner loop.

## What it costs

Anyone running these commands from hs today loses them until needle thaws. They are held work, so no adopter is
affected. Moving them is a large diff. It lands alone, with the whole suite and `bun run test:frozen` green.

## Addendum, same day: what hs sends to the frozen products leaves too

At the S-13 close the code measured 29,625 lines, against a release bound of 29,200 and a target of 27,701. The bound had been raised at every close. What hs still does only for pals and needle moves out to apps/needle/src/from-hs, as the agent commands did:
- `hs publish`, which writes reports to the postbox shelf for pals and widgets;
- `hs nominations`, together with the part of intake that reads pals' nominations;
- the telemetry that posts receipts to Space Needle.

`hs tutor` stays, because it teaches adopters. The release bound comes back down to what the cut reaches, and it is not raised again without the owner (NS-549).

## Addendum, 2026-12-17: what only the frozen products import leaves packages/postbox

During S-14 the code measured 29,555 lines against the bound of 29,100. A search for dead code cut 59 lines and found
no more without changing behaviour. hs imports one file of `packages/postbox`, `names.ts` (mission names). The rest,
`lobby.ts`, `cron.ts` and `postbox.ts` (about 460 lines), is imported only by needle and pals. So it never ships in
hs, yet the measure counted it. Those three files move into `apps/pals`, next to the only code that uses them, and
`names.ts` stays. Needle already depends on pals, so the move adds needle-to-pals boundary edges and no cycle. The
owner approved accepting new edges when NS-549 moves code. The bound stays at 29,100. This is not a reformat or
renaming to make the number fit: the code moves to the product that runs it.
