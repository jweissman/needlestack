# Project FAQ and explanations

> **History.** Written for needle, which is retired ([decision](decisions/2026-12-17-retire-needle.md)); kept as it was. What is so now: [docs/haystack](haystack/README.md) and [the ontology](ontology.md).

_Status: living rationale and seed FAQ._

This page begins the path from recurring `why` questions to durable project
documentation.

## Why are Haystack and Space Needle separate?

Repository execution benefits from a stable local capability surface.
Coordination benefits from a durable view across providers, runners, changes,
and time. The split keeps `hs` useful offline and lets Space Needle route work
without reimplementing repository procedure.

## Why is the cloud optional?

A developer machine and active runner are already a useful execution
environment. Requiring cloud would make ordinary support, testing, and local
agent harnesses slower and less testable. Cloud adds reach and shared
continuity, not the basic control loop.

## Why aren't remote Haystack commands arbitrary shell commands?

Named capabilities declare authority, dependencies, inputs, and outputs and can
be explained before execution. They may perform powerful repository work
internally without turning the runner into an ambient remote shell.

## Why distinguish pilot from runner?

The pilot reasons about what to do; the runner executes declared operations.
That permits a local model, frontier model, human, or external agent to direct
the same harness and Haystack capabilities.

## Why not save every agent answer directly as documentation?

Most answers are situational or inferred from transient state. An explanation
retains its question, evidence, scope, and freshness. Repeated or intentionally
promoted explanations can become authored FAQ, runbook, architecture, or
executable support documentation after review.

## Explanation lifecycle

```text
needle why "why is PR 184 held?"
    → answer with evidence, inference, scope, and freshness
    → save useful explanation
    → recognize recurring questions
    → propose consolidated documentation
    → review
    → FAQ, runbook, architecture note, or executable docs
```

Original explanations remain traceable after consolidation. Documentation is
not an append-only chat transcript, and a model does not silently rewrite
project truth.
