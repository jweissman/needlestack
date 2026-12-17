# A stricter identity census counts only when it is declared

2026-12-17. Answers Kyrie's retest of v0.3.7 on [issue #11](https://github.com/jweissman/needlestack/issues/11#issuecomment-7793038783) (third question).

## What we learned

Kyrie retested PR #94 at `718f11a` with the published v0.3.7 binary. `hs adopt mutations check` found the pin's
authoritative declaration (`doc/features/VI-platform/testing.feature:12`, `@OR-1151`). Removing it made the provider
drop the pin and `hs verify` fail. Kyrie's native gate stayed green, because it checks feature proofs and does not
count the set of authored scenario ids. The check reported `counts: no`, since it counts a case only when both gates
fail. Parity, though, has called that same outcome `stricter` since NS-508 and counted it as run. So the two commands
disagreed, and neither one asked the adopter about it.

The same applies to items. Kyrie's native oracle does not count every closed historical row, so deleting `AB-01` may
rightly leave the native gate green.

## Decision

1. A mutation that removes the identity, fails `hs verify` and leaves the native gate green is **hs-stricter**. That
   means hs now holds a responsibility the native gate never held: the census of that kind's identities.
2. A stricter case counts toward establishment only when the repository says so, with a reason, in
   `[adopt.mutations.missing_KIND] stricter = "why"`. Without that line it is reported as `stricter, not counted`,
   along with the line to add. This holds in both `hs adopt mutations check` and `hs adopt parity`, which then agree.
3. A declared stricter kind is listed in the readiness report under provider and census integrity, so promotion
   says plainly which census hs took over.
4. We do not require adopters to add a native identity census first. That stays open to them, and when they add one
   both gates fail and the declaration is no longer needed. hs reports a `stricter` line that no case needs any more.

## Why not the alternatives

- **Count stricter silently (today's parity):** an adopter would hand over a responsibility without ever deciding
  to. Kyrie asked for a reviewed declaration.
- **Require both gates to fail:** that makes parity impossible to establish through configuration alone whenever the
  native gate never counted identities. That is Kyrie's case for both pins and items.

## Items

NS-625 (this decision), with NS-626 to NS-628 for discovery on Kyrie's tree.
