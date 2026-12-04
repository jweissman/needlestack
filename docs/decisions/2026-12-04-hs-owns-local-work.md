# 2026-12-04: hs owns local work; needle is for more than one machine

_Status: decision, by the owner, answering NS-309. It sharpens [each tool
alone](2026-12-03-each-tool-alone.md): Haystack knows, needle acts, pals
talk._

## Decided

**hs is standalone.** On one machine, everything about working an item belongs
to Haystack:
- choosing the next item (the plan);
- the brief, including the item's pointers and the reasons people rejected
  earlier patches;
- the ladder of agents, in a lane;
- the gates;
- landing, or stopping at a patch;
- reviewing that patch: show it, apply it, or reject it with a reason that
  reaches the next attempt.

A repository needs no needle to get any of this.

**needle is for bouncing work beyond one machine:**
- a queue that other machines and the cloud can claim from;
- a fleet view across repositories;
- coordination between runners.

It must still work on one machine, as a thin layer that hands everything
local to hs. It never re-implements a rule hs already has.

## Why

- **The review's point stands.** When both tools own part of the agent
  lifecycle, policy repeats and drifts. Today needle composes briefs, remembers
  rejections and holds patches for review, while hs runs the ladder, the lanes
  and the gates.
- **It matches the adoption ladder.** A repository adopts hs alone and gets
  value; delegation across machines is a later, optional step.
- **It shrinks the biggest boundary debt.** Needle imports Haystack in 15
  places (`[boundary.architecture]`), most of them to reuse local work logic.

## What follows

- **NS-314:** the local loop moves into hs: picking, the brief with rejections,
  the ladder, gates, landing, and patch review (`hs work` already stops at a
  patch for review). `needle patch`, `apply` and `reject` become thin calls to
  hs, or go. Needle's crossings into Haystack fall toward the few needle
  genuinely needs (fleet and health, read-only), with the
  `[boundary.architecture]` baseline falling to match.
- **The vision's needle section** now says "beyond one machine".
- **Under the freeze,** this adds no new nouns. It moves existing verbs to
  where they belong.
