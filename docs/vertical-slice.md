# First vertical slice: orderly landing

> **History.** Written for needle, which is retired ([decision](decisions/2026-12-17-retire-needle.md)); kept as it was. What is so now: [the manual](manual.md), [the specification](specification.md) and [docs/haystack](haystack/README.md).

_Status: target behavior after the local capability loop and runner protocol._

The first complete story is one incoming branch moving through the system.

1. Space Needle observes a branch or pull request and its provider checks.
2. It asks a Haystack runner to inspect the change and resolve the repository's
   landing operation.
3. Haystack creates an integration revision and executes the configured pins,
   ratchets, and gates.
4. Haystack streams structured events and returns a receipt bound to the tested
   revision.
5. Space Needle renders the change as cleared, held, or needing a decision.
6. Under policy, a person or the tower invokes the landing support operation.
7. Space Needle watches the destination branch and records the final outcome.

This slice establishes the main boundary: Space Needle coordinates; Haystack
executes repository procedure. Agent dispatch, chat, reconnaissance, metrics,
and project-board analysis should build on this path rather than precede it.

## Runner posture

A Haystack runner should be mostly quiescent. It advertises bounded operations,
accepts authenticated jobs, and may phone home for work. It is not a general
remote shell. The first runner can execute locally in an already-prepared
environment; cloud environments and external coding-agent providers can satisfy
the same job protocol later.
