# Space Needle

> **History.** Written for needle, which is retired ([decision](decisions/2026-12-17-retire-needle.md)); kept as it was. What is so now: [docs/haystack](haystack/README.md) and [the ontology](ontology.md).

_Status: product and component sketch._

Space Needle is the durable coordination service. It watches projects, builds a
traffic picture, routes jobs to runners and pilots, and accumulates repository
intelligence. `needle` is its CLI whether the coordinator is local or hosted.

## Traffic control first

The first dashboard is not a second GitHub. It answers:

- which branches, pull requests, stacks, batches, jobs, and sessions are in
  flight;
- which runner or provider owns each activity;
- what is ready, held, waiting, stale, conflicting, or landing;
- what local and cloud agents are changing concurrently;
- which checks, decisions, or dependencies prevent movement;
- what changed since the last orientation.

Provider information includes source and observation time. Space Needle can
cache GitHub to reduce repeated calls, but consequential actions refresh or ask
GitHub to enforce their preconditions.

## Durable jobs and agent providers

A Space Needle job survives any one Copilot, Claude Code, Codex, local-model, or
human session. It records goal, policy, attempts, messages, runs, changes,
verification, and disposition.

The coordinator can route work to an existing local runner, organization host,
ephemeral cloud runner, or external agent provider. It should redirect or stop
work that has become obsolete rather than merely launch more sessions.

## Shared project room

Agents and people need a common area for relevant messages, findings,
objections, and handoffs. Messages attach to jobs, changes, runs, observations,
or explanations. The room aids collaboration but is not the state machine:
provider facts and Haystack receipts remain structured objects.

## Recurring project watch

An optional scheduled pilot periodically reviews recent changes, operation
results, stale work, open questions, and repository intelligence. It has an
explicit brief, cadence, model policy, budget, and permitted outputs.

The watch should be quiet by default. Useful outputs include:

- an obstruction in the landing flow;
- a repeated failure worth investigating;
- a ticket whose unresolved decision can now be named;
- newly robot-safe work;
- stale or contradicted repository knowledge;
- a repeatedly rediscovered procedure worth turning into a capability.

## Project boards and robot-safe work

Cold ticket analysis looks for objective acceptance, known affected areas,
precedent, reversibility, verification, bounded authority, and unresolved human
decisions. “Robot-safe” means low human-decision count, not merely a small diff.

The system should show why it assigned that classification and stop when an
apparently mechanical task reveals a product, architectural, migration, or
compatibility choice.

## Views

Potential views include:

- current traffic and landing queue;
- jobs and agent sessions;
- runners and availability;
- project-board readiness;
- pins, ratchets, and gates as executable documentation;
- recurring explanations and documentation proposals;
- codebase topology, activity, hotspots, trends, and confidence;
- metrics and charts derived from sourced observations.

Views are projections over shared project state, not independent dashboards
with private models.
