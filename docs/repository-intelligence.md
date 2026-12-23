# Repository intelligence

> **History.** Written for needle, which is retired ([decision](decisions/2026-12-17-retire-needle.md)); kept as it was. What is so now: [docs/haystack](haystack/README.md) and [the ontology](ontology.md).

_Status: research direction; initial implementation should collect evidence
before attempting broad inference._

Space Needle should gradually build a deeper portrait of how a repository
functions. The portrait is not one generated summary. It is a collection of
sourced observations, authored knowledge, explanations, learned relationships,
and confidence that changes as work succeeds or fails.

## Inputs

- repository tree, languages, manifests, and dependency structure;
- symbols, imports, ownership, and generated-code relationships;
- git history, co-change patterns, reversions, and hotspots;
- pull requests, reviews, checks, discussions, and merge outcomes;
- Haystack capabilities, pins, ratchets, gates, runs, and receipts;
- project-board tickets, decisions, and landed work;
- agent findings, handoffs, rejected claims, and failed attempts;
- authored architecture, runbooks, profiles, and explanations.

## Knowledge classes

The system must preserve distinctions among:

- **Observed facts:** a test failed, files changed together, or a provider
  reported a review state.
- **Authored knowledge:** maintainers declare an invariant, owner, procedure, or
  architecture boundary.
- **Inferred relationships:** a test likely covers an area, changes may
  interfere, or a module appears risky.
- **Learned operational knowledge:** a gate flakes under a particular condition
  or a provider routinely needs additional verification.

Confidence alone is insufficient; users need source, time, scope, and contrary
evidence.

## Reconnaissance

Recon can run incrementally and on demand:

- establish repository topology and ordinary verification commands;
- find change hotspots and weakly understood areas;
- relate tests and support procedures to code areas;
- identify active work and likely semantic interference;
- compare stated architecture with observed structure;
- locate repeated manual procedures that could become capabilities;
- retire beliefs contradicted by newer evidence.

Expensive model analysis should be scheduled or pulled by real questions rather
than continuously re-summarizing unchanged code.

## Explanations and documentation

`needle why` produces an explanation with question, answer, evidence,
inference, scope, freshness, and invalidation conditions. Explanations can be
saved without immediately editing project documentation.

The documentation gardener looks for repeated or overlapping explanations and
proposes consolidation into:

- FAQ entries;
- runbooks;
- architecture notes;
- repository profiles;
- executable support-task documentation;
- pins, ratchets, or gates.

Promotion is reviewable and traceable to its source explanations. Documentation
should become calmer and more authoritative, not an append-only agent diary.

## Metrics, graphs, and charts

Useful visualizations may include:

- work in flight by state, runner, provider, and age;
- landing latency and causes of holds;
- gate reliability, duration, and predictive value;
- concurrent change overlap and interference;
- robot-safe ticket flow and revealed human decisions;
- code areas by activity, ownership confidence, and verification strength;
- recurring questions and documentation coverage;
- support capability use, success, and rediscovery avoided.

Every metric needs a definition, source window, and freshness. Metrics should
help coordinate or investigate work rather than become scorekeeping by default.

## Software commons

Repeatedly useful support tasks can be generalized into shared modules with a
qualified address, declared inputs and permissions, applicability predicates,
structured outputs, examples, tests, provenance, and version identity.

Space Needle may draft or recommend such a module. Publishing it for an
organization or broader commons is an explicit reviewed action. Generated code
does not silently become shared operational policy.
