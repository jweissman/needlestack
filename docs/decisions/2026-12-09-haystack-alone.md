# Haystack alone: needle and pals are frozen

**Decided** 2026-12-09 by the owner. **Status:** in force until hs integrates with an outside repository (Kyrie)
and the owner lifts it.

## Decision

hs (the repository appliance) is the product until it integrates. needle (the project front door, its server,
jobs and agents) and pals (companions, rooms, the postbox's people) are **frozen** in this repository:

- **No new work.** Their open register items are held with the reason "frozen with needle and pals". Agent-driving
  work inside hs (`hs work`, the ladder, local models, agent profiles) is held too: hs's core comes first.
- **Out of the inner loop.** `bun test` skips them (bunfig.toml `pathIgnorePatterns`); no ratchet or gate counts
  them. `bun run test:frozen` runs their tests by path, and the live tests stay opt-in as before.
- **Kept, not deleted.** Their code stays runnable and still typechecks (`bun check` covers the whole repository and
  costs under a second). hs keeps its own uses of `packages/postbox` (publish, intake, the steward), whose tests
  hs's ratchet now counts.

## Why

- **Integrators keep finding the gaps.** Kyrie's integrator filed six issues in a day (#5–#10). Readiness means
  most of hs's backlog considered, and attention spent on needle and pals is attention not spent there.
- **The inner loop pays for them.** needle's and pals' tests were 21 s of a 71 s `bun test`, and a landing runs the
  suite twice. Every agent lane and every landing was paying for code nobody is changing.
- **Each tool alone.** The product already says hs is useful without needle (2026-12-03-each-tool-alone). Freezing
  makes the repository say it too.

## What it does not decide

- Whether needle or pals move to their own repositories, or are retired. Revisit when hs integrates.
- hs commands that serve them (`listen`, `steward`, `publish`, `intake`, `nominations`, `wake`) stay as they are;
  whether they leave hs's catalogue is a question for the command catalogue (NS-382, NS-327).

## Workstreams while frozen

The streams in `.haystack` (`hs streams`) are now hs's workstreams: architecture, adoption, trust, landing,
commands, evidence and planning.
