# Architectural review of Haystack’s evidence and operational kernel

_For the Haystack lead · 22 December 2026 · reviewed at `3d332667` · proposed design_

## Decision requested

Adopt a small behavioral specification for the path from a provider attempt to a register read, a gate verdict, and an accepted snapshot. Start with one provider, one register, and the rule `no open P0`. This slice exercises the decisions that matter to an adopter. Can a builder see useful rows when a browser pin is red? Can CI explain why the absence of an open defect was established? Can two commands agree on what verify accepted after an interruption?

The most immediate change is to carry register coverage into the gate envelope. A successful register rule currently cites zero observations. The highest integrity risk is publishing accepted rows and their descriptive metadata in two steps. I would address both before extending the formalism to more commands. The December 9 review supplies the entity model. The December 21 and 22 decisions supply the newer rules for historical facts, questions, and provisional reads. [Formal model](2026-12-09-a-formal-model-of-haystack.md) · [Warehouse decision](../decisions/2026-12-21-a-warehouse-of-facts.md) · [Questions and commands](../decisions/2026-12-22-questions-and-commands.md) · [Reads and red pins](../decisions/2026-12-22-reads-and-red-pins.md)

## What the medallions describe

| Layer | Meaning | Example |
| --- | --- | --- |
| Bronze | Authored inputs and observations with their origins | A configured provider, its manifest from one attempt, a runner’s result |
| Silver | Relations derived from specified inputs and observations | The register items supplied by a particular provider result |
| Gold | An answer to a particular question over those relations and observations | “No open P0 holds over this register read” |

The colors tell us how an answer was derived. They leave three choices to the kernel. **Select** determines which observation a reader sees. **Judge** determines what that observation licenses for a particular requirement. **Accept** publishes the result of a passing verify for subsequent reads. Acceptance gives a result authority for a defined purpose. A later edit can make that same result stale. Materializing a silver relation in SQLite changes its access cost without changing its authority.

## 1. Specify provider selection at the first acceptance boundary

**Finding, demonstrated by an existing test.** On a fresh repository, a whole provider attempt with a red pin makes two rows visible. A subsequent malformed attempt makes both disappear. After verify has accepted those two rows, a newer whole attempt containing three rows and a red pin leaves the original two visible. “Use the last run without a fault” admits a different reading in which the first two rows survive the malformed attempt. The implementation keeps the latest attempt and examines its faults. The test explicitly expects the rows to disappear. [NS-692 decision](../decisions/2026-12-22-reads-and-red-pins.md) · [Selection implementation](../../apps/haystack/src/providers.ts) · [NS-692 regression test](../../apps/haystack/src/facts.test.ts)

**Recommendation.** Preserve the tested policy and make one provider selection return a result with its basis. Apply the following cases in order to an ordinary read.

| Condition | Selected result |
| --- | --- |
| The accepted manifest identifies a readable result for this provider | Accepted result, even when a newer attempt exists |
| The manifest exists but cannot be interpreted, or its named result is unreadable | Unavailable, with the read fault |
| There is no acceptance for this provider and its latest attempt is whole | Provisional result, including a legitimate result with zero items |
| Otherwise | Unavailable, identifying a missing or faulty attempt |

Keep the latest attempt’s diagnostics accessible when an older acceptance is selected. Carry the selection basis through register and atlas reads so callers can distinguish an empty relation from an unavailable source. A lead who wants the last whole result to survive later faults is choosing a different retention policy. That change needs a decision and a different NS-692 test.

**Acceptance criterion.** Run the four-event sequence above, then add a whole empty provider and an unreadable accepted result. Assert the selection basis, row IDs, and fault for each read. Count provider invocations to show that reading each result leaves the count unchanged.

## 2. Make a register verdict cite the scope it judged

**Finding, reproduced.** A temporary repository with one readable register and one closed P2 item produced this envelope excerpt for a gate requiring `register: no open P0`.

```json
{"verdict":{"rule":"register: no open P0","outcome":"holds","evidence":[],"explanation":[]},"observations":[]}
```

The evaluator already checks partial sources and parse faults. Its register branch returns the verdict without the observations used to support it. Once the receipt leaves the repository, the consumer cannot identify the source set over which the absence claim held. [Register evaluator and envelope assembly](../../apps/haystack/src/gate.ts) · [Observation and verdict types](../../apps/haystack/src/evidence.ts)

**Recommendation.** Emit one register-read observation per hydrated register in the envelope. Include configured sources, their coverage and faults, and the selected provider result identities where applicable. All requirements judging that register can cite the same observation. Attach witness item IDs to a failing requirement. This keeps the receipt small while identifying the evidence behind each conclusion.

| For “no item satisfies P” | Outcome | Required support |
| --- | --- | --- |
| A read item satisfies P, including when another source is missing | Fails | Witness ID and the observation supplying it |
| All required sources were read and no item satisfies P | Holds | Observation establishing complete coverage |
| No witness was found and a required source is incomplete | Unknown | Observation identifying missing coverage |

**Acceptance criterion.** Exercise all three rows, plus a complete empty register. Assert that every cited ID resolves in the envelope and that the whole-empty and unavailable cases give different verdicts. Preserve the existing outcome and exit-code mapping. Older receipts with empty evidence remain readable with their original evidence limits. [Whole-set tests](../../apps/haystack/src/wholeset.test.ts)

## 3. Publish accepted rows and acceptance metadata in one operation

**Finding, established by write order.** Provider files are written to an immutable generation and exposed by renaming a manifest. The caller then writes and renames a separate `snapshot.json`. Stats uses the second file for the revision and accepted counts. An interruption between renames can expose the new rows with the old counts, or expose rows with no acceptance summary on first publication. The process interruption itself was not exercised in this review. [Provider publication](../../apps/haystack/src/providers.ts) · [Acceptance writes](../../apps/haystack/src/facts.ts) · [Stats summary](../../apps/haystack/src/stats.ts)

**Recommendation.** Store acceptance metadata alongside the immutable provider data and make the existing manifest rename the publication point for both. A logical read opens one manifest and resolves every accepted row and count through it. The metadata should identify the configuration and provider inputs used for the judgment. In particular, the current acceptance routine rereads `.haystack` at publication time. Capture that identity when the command captures its configuration so a mid-run edit cannot relabel the accepted result. Preserve reads of existing on-disk snapshots during migration and use a new-format publication on the next successful verify.

**Acceptance criterion.** Start with two accepted rows, prepare a generation containing three, and interrupt before and after the manifest rename. A fresh reader must observe either two rows and a count of two or three rows and a count of three. Repeat with overlapping readers and writers, a first publication, and a configuration edit during verify. A failed or unknown verify must leave the previously published identity intact.

## 4. Evaluate freshness and proof strength separately from acceptance

**Finding, established by inspection.** A provisional provider result receives a “verify has not passed” diagnostic and then bypasses the input-key comparison. That diagnostic remains true both immediately after collection and after an input edit. A related distinction is already implemented for pins. A declared test can satisfy reference coverage while `pins:ran` reports unknown until execution evidence exists. [Provider freshness](../../apps/haystack/src/staleness.ts) · [Pin proof tests](../../apps/haystack/src/wholeset.test.ts)

**Recommendation.** For each selected provider result, report its basis (accepted or provisional) and its input comparison (match, changed, or unknown). Evaluate sufficiency against the named requirement. For example, provisional rows can answer “what did the provider enumerate?” while the same observation supplies no certificate that verify passed. Keep each diagnostic attached to the provider and read that produced it, so a multi-provider answer can identify which result changed. Use the existing input key where one is available.

**Acceptance criterion.** Collect a provisional result, read it, edit one declared input without changing HEAD, and read again. Its basis and rows remain the same. Its comparison changes from match to changed. With no comparable input identity, report unknown. In the pin fixture, hold the evidence fixed and ask both the reference and execution questions. Preserve their distinct verdicts.

## 5. Specify the execution trace of a fail-fast gate

**Finding, derived from the scheduler and outcome rules.** Haystack may execute tasks in an order informed by prior durations, then report requirements in declaration order. Suppose one task would return unknown and another would fail. Whichever runs first blocks the other in fail-fast mode. Both orders refuse passage, but one establishes a failure and the other establishes only uncertainty. Replaying the declaration alone cannot explain which conclusion was warranted. [Scheduler and gate runner](../../apps/haystack/src/gate.ts) · [Outcome aggregation](../../apps/haystack/src/evidence.ts)

**Recommendation.** Define three operations in the specification. Planning chooses the next requirement from the configuration, scheduling inputs, and results so far. Observation supplies its result. Judgment computes verdicts and blockers from the trace. Keep declaration order for display and record execution order by requirement position so repeated names remain distinguishable. A deterministic test can inject the order and observations without sleeping or manufacturing machine load.

**Acceptance criterion.** Run the two-task example in both orders. Expect unknown with a blocked second task in the first trace, and failure with a blocked second task in the reverse trace. Assert the blocker, the executed position, and the aggregate. Replaying either recorded trace must reproduce its verdicts without running commands.

## Delivery order and verification

1. **Settle the read contract.** Confirm the pre-acceptance policy in recommendation 1. Put the example traces in a shared, implementation-independent fixture. Use it to drive the register evidence and freshness changes in recommendations 2 and 4.
2. **Make acceptance coherent.** Implement recommendation 3 with an explicit compatibility reader. Exercise interruption and overlapping readers against a temporary repository before switching stats or other consumers to the new manifest.
3. **Specify gate replay.** Add the two fail-fast traces from recommendation 5. Compare TypeScript and Rust answers where each implementation owns the operation. A Rust call that delegates to TypeScript demonstrates wire compatibility only. [Kernel contract](../haystack/kernel.md)

The review ran `bun test apps/haystack/src/facts.test.ts apps/haystack/src/wholeset.test.ts` (21 passed) and separately inspected the successful register envelope shown above. Publication interruption, provisional freshness after an edit, and both fail-fast orderings are proposed conformance cases. The first milestone is complete when a reader can follow one fixture from provider attempt to selected rows to justified verdict to published generation, and identify the exact event that changed each answer.
