# Roadmap and open decisions

_Status: history. The plan of November 2026; needle's parts were retired on 2026-12-17 ([decision](decisions/2026-12-17-retire-needle.md)). What is planned now is in the [mission](missions.md) and the sprint files._

_Status: implementation sequence, not a commitment to every later phase._

The project should grow by completing vertical loops rather than building each
subsystem horizontally.

## Initiatives (2026-11-30)

The order of work now lives in the register as initiatives (`kind = initiative`),
with each item's `initiative`, `needs` and `owner`. `needle plan` shows progress
and what is ready or blocked; `needle next` ranks ready items and explains why;
a `steer` schedule dispatches the next agent-owned item while respecting review
backpressure. The register is the authority. This section only explains the order.

| Initiative | Why it comes here |
| --- | --- |
| I-0 Ground | Git, sandboxed agents, scoped agent access: prerequisites for unattended work |
| I-1 Haystack alone | Adoption without needle: `hs init`, feature pins, `hs ci`, pins page |
| I-2 Landing | The hero use case: land many agent PRs as a proven batch, bisect failures |
| I-3 Traffic view | Needle as air-traffic control: landing queue and agents at work, "why held" |
| I-4 Repair loop | Failed landings return to their agents; a person sees only real decisions |
| I-5 Long-horizon context | Initiatives, next best, steering: needle keeps the plan, not just the jobs |
| I-6 Hosted | Cloud Space Needle and remote runners, once the local loop is right |

The phases below remain as history and rationale.

## Phase 0: vocabulary and executable examples

Current work:

- monorepo boundaries for Haystack, Space Needle, and the shared protocol;
- example `.haystack` and `Needlefile` formats;
- local configuration readers and inspection commands;
- product, architecture, and protocol sketches;
- tests that require no network or cloud service.

Exit: the selected next slice can be described using the core concepts without
inventing a second job or execution model.

## Phase 1: local capability loop

_Status: implemented 2026-11-30 — see [the decision record](decisions/2026-11-30-local-outer-loop.md)._

Target flow:

```text
needle task "run the repository tests"
  → local durable job
  → deterministic pilot selects repo:test
  → local runner executes through Haystack
  → streamed events and revision-bound receipt
  → needle shows the completed project activity
```

Build:

- capability manifests and namespace resolution;
- dependency preparation sufficient for one fixture task;
- local coordinator and embedded store;
- in-process runner adapter before networking;
- job, run, event, and receipt types;
- deterministic test pilot;
- `needle` orientation over actual local activity.

Do not require GitHub, cloud, or a real model.

## Phase 2: runner protocol

_Status: stdio transport, advertisement, run, events, receipts, cancel, authority
checks and a local-model pilot are implemented with end-to-end tests. Socket
transport, reconnect/resume and heartbeat remain._

- `hs serve` over stdio or a local socket;
- advertisement, run, events, receipt, cancellation, and reconnect;
- authority checks and structured failure;
- local-model pilot behind the same pilot interface;
- end-to-end tests with a fixture repository.

Exit: local cruise control can run detached work without becoming a remote
shell.

## Phase 3: orderly landing

- git and GitHub observations with explicit freshness;
- branches, changes, stacks, batches, and landing jobs;
- one repository-specific landing procedure;
- pins and one comparative ratchet;
- traffic view showing ready, held, active, and landed work;
- the [vertical slice](vertical-slice.md) passing end to end.

## Phase 4: optional cloud coordination

- hosted coordinator implementing the same logical interfaces;
- authenticated local-runner phone-home connection;
- shared project state and messages;
- cloud or external-agent runner adapter;
- hybrid reconciliation and partition tests;
- no regression in local-only capability.

## Phase 5: project watch and intelligence

- scheduled project job with explicit brief and budget;
- explanations and `needle why`;
- project-board cold analysis and visible decision count;
- incremental repository reconnaissance;
- documentation and support-task proposals;
- metrics and charts grounded in sourced observations.

## Decisions to make through implementation

### Capability definition

- Is TOML sufficient for commands, inputs, dependencies, and outputs?
- When does a task need a small DAG rather than one command?
- How are task packages installed and isolated?
- How is namespace ownership established?

### Local persistence

- SQLite, append log plus projection, or another embedded store?
- Which artifacts remain files and which enter the database?
- How are identifiers generated so local and cloud events reconcile?

### Runner security

- Poll, persistent connection, or both?
- How does a runner prove project and capability identity?
- Where do credentials live and how are provider connections referenced?
- Which capabilities always require interactive approval?

### Project state and language

- Which minimal event model supports traffic without mirroring all of GitHub?
- Should the first read-only query language resemble CEL, a relational
  language, or structured CLI filters?
- Which conditions can be deterministic policy and which require a pilot?

### Documentation accumulation

- When is an explanation stale?
- What recurrence threshold merits a consolidation proposal?
- Where do generated FAQ and runbook changes live?
- How does authored disagreement remain visible?

## Explicit deferrals

- full CI/CD replacement;
- arbitrary remote commands;
- general multi-agent social simulation;
- a universal workflow or agent language;
- autonomous organization-wide backlog burn-down;
- sophisticated dashboard customization before the traffic view works.
