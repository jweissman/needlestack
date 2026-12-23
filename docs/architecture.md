# Architecture

> **History.** Written for needle, which is retired ([decision](decisions/2026-12-17-retire-needle.md)); kept as it was. What is so now: [docs/haystack](haystack/README.md) and [the ontology](ontology.md).

_Status: intended boundaries; storage and transport choices remain sketches._

## Planes

Needlestack separates three concerns.

```text
                         coordination plane
                  local coordinator or Space Needle
          jobs · traffic · messages · observations · schedules
                                │
                    named jobs and run events
                                │
                         execution plane
                     one or more hs runners
              capabilities · worktrees · gates · landing
                                │
                         provider plane
                    git · GitHub · CI · agents
```

`needle` is the front door to the coordination plane. `hs` is the direct front
door to the local execution plane. Neither relationship requires a cloud
service.

## Local topology

```text
needle CLI
    ├── embedded or local coordinator
    ├── local project store
    ├── provider observers
    ├── local/test pilot
    └── hs runner ── worktrees ── repository
```

This is the first implementation target. Interfaces must be testable with an
in-memory store, deterministic pilot, fake provider, and fixture runner.

## Cloud and hybrid topology

```text
                           Space Needle
          ┌────────────────────┼────────────────────┐
          │                    │                    │
    local hs runner      organization runner   ephemeral runner
          │                    │                    │
     local pilot          frontier pilot       external agent
```

A local runner can phone home for jobs and publish events. A cloud coordinator
can also create an ephemeral environment. Both satisfy the same runner
protocol; provider-specific session identities remain attached to the durable
Needlestack job.

## Data flow

1. Observers collect sourced facts from git, GitHub, CI, runners, and plugins.
2. The coordinator builds a current project projection with freshness.
3. A human, schedule, or pilot creates a durable job.
4. The pilot chooses bounded operations or requests a human decision.
5. The coordinator routes a run to a compatible runner.
6. Haystack resolves and executes the capability, streaming events.
7. A receipt binds the result to capability, inputs, revision, and environment.
8. The project projection, traffic view, explanations, and next actions update.

## Stores

The initial local store can be SQLite or another transactional embedded store.
It should retain:

- project identity and configuration revisions;
- jobs, attempts, runs, events, and receipts;
- observations with source and observation time;
- messages and explanations;
- artifact references rather than every large artifact inline;
- derived project projections that can be rebuilt.

Cloud storage should implement the same logical interface. Event exchange in
hybrid mode must preserve identifiers and competing observations rather than
assuming a perfect global clock.

## Authority boundaries

- A **pilot** proposes or selects work.
- A **coordinator** records intent, routes work, and enforces project policy.
- A **runner** accepts a job only within its advertised authority.
- A **capability** defines the concrete effect boundary.
- A **provider** remains authoritative for provider state such as whether a PR
  is currently mergeable.
- A **person** supplies decisions where policy requires human judgment.

Chat messages and model claims do not bypass these boundaries.
