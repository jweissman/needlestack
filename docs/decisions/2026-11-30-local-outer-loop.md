# 2026-11-30: the local outer loop

_Status: decision record. Governs over older command examples where they differ._

## What exists

```text
needle task "run the tests"
  → durable job in .needle/needle.db (SQLite)
  → pilot (deterministic, or any OpenAI-compatible tool-calling model)
  → coordinator checks the capability against the job's granted authority
  → hs serve --stdio executes it, streaming events
  → receipt bound to capability version, inputs, runner and git revision
  → `needle` orientation recomputed from jobs, receipts and schedules
```

Haystack also works alone. Direct `hs` runs append receipts to
`.needle/spool.ndjson` when a local Space Needle exists, or POST them to
`HAYSTACK_TELEMETRY`; `needle` ingests either idempotently by run id.

## Decisions

**The register comes from the Kyrie haystack.** Markdown tables are the
database; Haystack parses them (bronze), normalizes them with structural faults
(silver), and judges them in `verify` (gold) without writing derived values
back. Any table with an `id` column in a configured source is register. Column
names are matched loosely so repositories keep their own words. Mutations are
dry runs without `--apply`. The Kyrie-specific parts (feature files, proof
census, aspects) are not carried over; they should return as a repository's
own capabilities rather than kernel concepts.

**Capabilities declare their inputs, and Haystack refuses others.** The first
local-model run passed `kind=P1` to `register`, got an empty list, and reported
no P1 defects. Declaring inputs, with value sets where they exist, and
refusing anything undeclared fixed it. A wrong call now returns a `refused`
receipt the pilot can read.

**Authority is enforced by the coordinator, per job.** Every job has
`repository:read`. More must be granted with `--allow` for that job. `ask`,
scheduled jobs and jobs started over HTTP are read-only, since nobody is present to
approve. A pilot requesting an ungranted capability stops the job in
`needs-decision`; it cannot argue past the check.

**Schedules are declared in the Needlefile.** The store keeps only when each
last ran. Missed occurrences coalesce into one run. `needle tick` runs what is
due; `needle serve` ticks every 30 seconds.

**Every orientation fact carries source and time.** The register is shown as
"observed by verify N minutes ago", never as live state; it is unknown until a
`verify` receipt exists.

**Exit codes are part of the agent interface.** 0 done, 1 failed, 2 usage,
3 needs a decision. Every read command takes `--json`.

## Deliberately deferred

- Job ids are local integers. Reconciliation with a hosted coordinator will need
  globally unique ids; run ids are already UUIDv7-derived.
- Only `local` runners over stdio. No socket transport, reconnect or heartbeat.
- Capability resolution consults only the repository-local definition.
- No GitHub observer; revisions come from local git.
- The project page is a read view plus ask/message boxes, not a dashboard
  framework.
- The pilot sees capability descriptions, receipts and room messages, not
  repository source. Code-reading agents are a runner concern for later.
