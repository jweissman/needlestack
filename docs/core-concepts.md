# Core concepts

> **History.** Written for needle, which is retired ([decision](decisions/2026-12-17-retire-needle.md)); kept as it was. What is so now: [docs/haystack](haystack/README.md) and [the ontology](ontology.md).

_Status: shared vocabulary and intended invariant._

Needlestack should remain understandable with a small vocabulary shared by
local, cloud, human, and agent workflows.

## Project

A durable identity for one repository or a deliberately related collection of
repositories. It may be operated locally, through a cloud Space Needle, or both.

## Capability

A named operation Haystack can perform. Intrinsics such as `land`, `pins`, and
`stack` are built in. Extensions such as `repo:test` declare their inputs,
dependencies, authority, and outputs. Capabilities are the effect boundary:
agents and coordinators request them; Haystack resolves and executes them.

## Runner

An execution environment containing Haystack and access to a project workspace.
It may be a developer machine, organization host, or ephemeral environment. It
advertises capabilities and constraints rather than an ambient remote shell.

## Pilot

The reasoner directing bounded work: a local model, frontier model, external
coding agent, or human. A pilot chooses operations; a runner executes them.
Keeping them separate lets the same harness use a cheap local test pilot or a
frontier model without changing repository procedure.

## Job

A durable unit of intent such as investigating a failure, preparing a ticket,
landing a change, or watching a project. It owns attempts, messages, runs,
results, and disposition, and survives any one pilot session or runner.

## Run and receipt

A run invokes one capability on one runner with explicit inputs and a revision
or workspace identity. Its receipt records the selected capability and version,
inputs, runner, revision, timing, result, artifacts, and relevant environment.

## Observation

A sourced, time-bounded fact from GitHub, git, a runner, a receipt, or a plugin.
It records when it was made and which system remains authoritative. Cached
GitHub data is an observation, not GitHub itself.

## Explanation

An answer to a project `why` question connecting observations, receipts,
authored knowledge, and marked inference. It has scope and freshness and may
stop being true.

## Message

Communication about a project, job, change, run, or observation. Messages carry
context but do not replace jobs, receipts, or provider state.

## Module

An extension contributing observations, capabilities, views, queries, or
pilots. Modules compose through the shared concepts instead of inventing private
execution models.

## Central loop

```text
observe → orient or explain → create job → pilot directs work
        → runner invokes capabilities → receipts update project state
```

This loop can run entirely on one machine. Cloud coordination adds reach and
durability, not a different meaning for the work.
