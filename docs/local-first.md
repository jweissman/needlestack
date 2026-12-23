# Local operation

> **History.** Written for needle, which is retired ([decision](decisions/2026-12-17-retire-needle.md)); kept as it was. What is so now: [docs/haystack](haystack/README.md) and [the ontology](ontology.md).

_Status: product and architecture invariant._

Needlestack must be useful and testable without a cloud Space Needle.

## Local cruise control

Beside an active Haystack runner, `needle` can embed the minimum coordinator:

- retain jobs, observations, messages, explanations, and receipts locally;
- inspect repository and runner state;
- invoke named Haystack capabilities;
- schedule work while a local daemon is running;
- use a local model or deterministic fake as a pilot;
- render project orientation and traffic state.

```text
needle CLI
    ├── local project store
    ├── local coordinator
    ├── local or test pilot
    └── Haystack runner ── repository
```

Tests use the same interfaces with an in-memory store, fake provider observers,
deterministic pilots, and a fixture runner.

## What cloud coordination adds

- operation while a developer machine is absent;
- shared visibility across people and runners;
- durable schedules and repository watches;
- hosted provider connections and rate management;
- routing across local, organization, and ephemeral runners;
- frontier-model pilots and external agent providers;
- organization-level repository intelligence.

Cloud is not required for configuration, support tasks, pins, local jobs, local
pilots, local traffic, or tests.

## Hybrid operation

Local and cloud coordinators exchange jobs, events, and receipts. A local runner
may phone home for assigned jobs and report activity. The cloud may request a
named capability; it does not silently gain a general shell.

During a partition:

- locally authorized operations can continue;
- uncertain assignments are not duplicated merely because cloud is absent;
- consequential provider actions revalidate authoritative state;
- queued telemetry retains its observation time;
- reconciliation preserves conflicts instead of inventing one chronology.

The first implementation should remain local. A later cloud adapter should
implement the same coordinator and store interfaces rather than replacing them.
