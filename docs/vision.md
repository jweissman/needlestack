# Platform vision

_Status: direction, level 3 in the [precedence](index.md#precedence) (below
decision records and the ontology). Where older sections below disagree, this
top section wins._

Three tools, each useful alone, better together.

## `hs` — register management

The repository's own record of what it is, what is wrong, and how to work on it.

- **Track and execute the feature map**: the atlas of capabilities, with the
  register rolled onto it, and pins that prove claims.
- **Identify and order defects**: lint, punchlist, severity × impact.
- **Manage common support tasks**: named, explainable, runnable the same way by
  people, CI and agents; pins, ratchets and metrics with history.
- **Start a simple remote agent** (`hs listen`) that talks to a needle instance
  and executes the support tasks this repository defines, and nothing else.

## `needle` — the operator

_Sharpened 2026-12-03 ([each tool alone](decisions/2026-12-03-each-tool-alone.md)):
Haystack knows, needle acts, pals talk. And 2026-12-04 ([hs owns local
work](decisions/2026-12-04-hs-owns-local-work.md)): on one machine hs does all
of it, agents included; needle is for bouncing work beyond one machine (other
runners, the cloud, a fleet), and on one machine it hands everything to hs._

- **Agents at work:** start, name, follow and manage coding agents on register
  items; review and apply what they produce.
- **Across a fleet:** `needle fleet` reads every repository through Haystack.
  `needle fleet work --focus defects|features|debt` puts agents on the most
  urgent items, only where a repository's posture is `dispatch`.
- **Drive local Haystack:** run support tasks on request or on a schedule.
- **Air-traffic control:** many changes merging and batching at once, under
  each repository's own landing procedure.
- **Long-term intelligence:** trends, reports, initiatives, the operator's MCP
  for an agent that does all of the above under grants.

## `pals` — small friends (retired)

Named characters that woke, read, and posted, and took no actions. Retired on 2026-12-17
([decision](decisions/2026-12-17-retire-pals.md)); the `pals-final` tag holds them. Names and faces survive in
`packages/postbox` for agents and missions.

## Surfaces

The command line and MCP come first. The needle dashboard is for legibility:
numbers, charts and the feature map at a glance, a button to run tests, and a
chat where a local agent is listening. It should be obvious without
explanation.

---

_Earlier direction, kept for its reasoning:_

Needlestack separates dependable repository execution from durable project
coordination.

## Haystack: the execution plane

Haystack is a local repository appliance. It knows how to perform named,
inspectable operations in an already-prepared repository environment. Humans,
local agents, and Space Needle address the same capabilities the same way.

An unqualified command is a Haystack intrinsic:

```text
hs land feature/parser
hs pins
hs ratchets
hs land lane-a lane-b
```

An extension task is always qualified:

```text
hs repo:test
hs acme:refresh-fixtures
hs ruby:upgrade-dependencies
```

The namespace identifies the task provider, not merely its installation scope.
Providers may be installed locally, by the project, by an organization, or
globally. Haystack must be able to explain which definition won, install its
declared dependencies, state its required authority, and return a structured
receipt.

Haystack may expose these operations over a small line protocol. The server is
not a general remote shell. It advertises named capabilities and accepts jobs
against those capabilities. A capability may internally run powerful commands,
including repository maintenance, worktree preparation, stacking, batching,
and landing, but its inputs, authority, and results remain declared.

Haystack reports notices and execution events to Space Needle when connected:

- runner availability and repository revision;
- operation started, progressed, completed, or failed;
- branches, worktrees, stacks, and batches currently in flight;
- pin, ratchet, and gate results;
- agent session identity and the change it is preparing;
- landing intent and final disposition.

The default posture is quiescent. A runner polls or maintains a bounded
authenticated connection, performs assigned named work, and reports results.
It does not invent maintenance or continuously consume model calls on its own.

## Space Needle: the coordination plane

Space Needle is a durable cloud service for project orientation and traffic
control. It combines provider observations, Haystack telemetry, project
intelligence, schedules, messages, and detached agent work.

Its simplest useful read model is a set of traffic lights rather than a second,
possibly stale GitHub:

- what changes and agent jobs are in flight;
- what is waiting for review, gates, a dependency, or a person;
- which local or cloud runner owns each active operation;
- what is trying to land, stack, or batch;
- what changed since the last observation;
- how fresh each fact is and which system remains authoritative.

GitHub data remains attributable to GitHub and carries observation time and
freshness. Space Needle may cache provider responses to manage rate limits, but
must not present an old cache entry as live state. Before consequential actions
it refreshes or asks the provider to enforce the relevant precondition.

Space Needle can route work to:

- an already-running local Haystack runner;
- a cloud Haystack environment;
- an external coding-agent provider;
- a person, when a decision or authority is required.

It owns the durable job even when another provider owns the session. Attempts,
messages, resulting changes, verification, and disposition remain attached to
that job.

## `needle`: the project front door

`needle` is the local client for the Space Needle project control plane. It is
not the cloud service and it does not replace `hs`. The control plane may be an
embedded local coordinator, a cloud Space Needle, or a hybrid of both. In a
project directory it answers four questions:

1. **Orient:** what is happening here?
2. **Inquire:** what does the project currently know?
3. **Direct:** what work should be started or changed?
4. **Communicate:** what do participants need to know?

Haystack executes a known repository procedure. `needle` coordinates durable
intent and may select a runner or provider that eventually invokes Haystack.

## Recurring project watch

Each project may have a scheduled frontier-model watch. It is better understood
as a recurring project job than a privileged autonomous personality. A watch
receives a bounded brief and budget, inspects changes and recent operation
results, and produces observations, questions, or proposed work.

It should ordinarily be quiet. It does not file or dispatch every possible
improvement. Its useful outputs include:

- a newly observed obstruction in the landing flow;
- a repeated support failure worth investigating;
- a ticket whose missing decision is now apparent;
- a low-decision-count task that has become robot-safe;
- repository intelligence that should be confirmed or retired;
- a support procedure that is repeatedly being rediscovered.

## Software commons

Support tasks are a plausible unit of shared engineering knowledge. A task
designed for one repository can be generalized into a provider package with:

- a stable qualified address;
- declared inputs, dependencies, and permissions;
- applicability predicates;
- structured outputs and receipts;
- examples and tests;
- provenance and version identity.

Space Needle may recommend or draft a support task, but publishing it into a
shared commons is a distinct reviewable action. Generated procedure does not
silently become organization policy.
