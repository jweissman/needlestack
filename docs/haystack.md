# Haystack

_The constructs, one page each, are in [docs/haystack/](haystack/README.md): register, pins, ratchets, boundaries, maps, measures and gates, and work (streams, sprints, the burnzone, the warden). This page is the command model underneath them._

_Status: component contract under design._

Haystack is the local execution appliance. It makes repository procedure
addressable in the same way to a person, agent, local coordinator, or cloud
Space Needle.

## Command model

Unqualified commands are reserved for Haystack intrinsics:

```text
hs pins
hs ratchets
hs land feature/parser
hs land lane-a lane-b
```

Extension capabilities are always namespaced:

```text
hs repo:test
hs acme:refresh-fixtures
hs ruby:upgrade-dependencies
```

At the terminal, a repository's own support task may also be called by its own
name when no intrinsic has that name: `hs test` runs `repo:test`, and
`hs land feature-x` lands through `[land] support`. Words after the name reach
the command as `"$@"`, which is data to the shell. Scripts and agents should
use the namespaced form, which never changes meaning when an intrinsic is
added. Adopting an existing repository is described in [adopt.md](adopt.md).

The namespace identifies the provider of a capability. Installation scope is a
different concern: providers may be available locally, from project config,
from an organization support repository, or globally.

## Capability resolution

Before running an extension, Haystack should be able to report:

- canonical capability name and version;
- selected definition and why it won;
- source repository or package;
- required runtime and dependencies;
- accepted inputs and produced outputs;
- required filesystem, network, provider, and credential authority;
- applicability to the current repository and profile.

```text
hs support list
hs explain acme:refresh-fixtures
hs plan acme:refresh-fixtures
```

The tentative resolution order is repository-local definition, selected
profile, organization support repository, then installed default. Hidden
precedence is unacceptable; `explain` must make the outcome inspectable.

## Dependency preparation

`hs` installs or prepares dependencies declared by the selected capability.
Preparation should be cached by definition identity and isolated enough not to
silently mutate the application's dependency graph. Open implementation choices
include managed tool directories, containers, and provider-specific runtimes.

## Register

The register is the repository's file-backed issue list: Markdown tables are
the database and git is their history. `hs register` reads and filters it;
`hs register add|set` returns a patch that is applied only with `--apply`.
Haystack derives in three layers, from the Kyrie haystack: bronze rows keep their
source line, silver items are normalized with structural faults, and the gold
`verify` verdict cites both and writes nothing back. Open P0/P1 items appear in
`verify` receipts so Space Needle can show them without parsing Markdown.

## Pins

A pin holds an approved value or state: runtime version, generated-output
digest, dependency version, schema fixture, or benchmark reference. A result
states the expected value, observed value, revision, and procedure used.

## Ratchets

A ratchet compares a candidate against a base and permits movement only in the
configured direction: errors may not increase, coverage may not decrease, or a
budget may not regress beyond tolerance. A ratchet must expose its base,
measurement, comparison rule, and uncertainty.

## Landing and traffic operations

Landing is an intrinsic because it is a universal coordination concept even
though its implementation is repository-specific. `hs land` resolves the
applicable support procedure, prepares an integration revision, runs configured
checks, invokes the provider landing mechanism, and returns a receipt.

Stacking and batching are related but distinct:

- a **stack** records ordered dependency among changes;
- a **batch** constructs and verifies a speculative combined revision;
- a **landing** moves cleared work toward its authoritative destination.

A landed lane is done, not deleted. A lane's branch keeps its own commits
(`rebase-ff` cherry-picks them, `squash` and `merge` make new ones), so after a
successful landing `hs land` records on the lane which landing took it, the
trunk commit, and the branch tip that landed. `hs lane list` then shows the
lane as `+0 landed`, and `hs warden` does not propose landing it again. Only
lanes that were stacked into a landing that moved trunk are marked: a culprit,
a conflict, a deferred lane, a dry run and a failed gate leave the lane as it
was. Commits added after the landing count as ahead again, and the next landing
takes only those. The working copy and branch are kept; remove them with
`hs lane remove`.

`hs lane remove ID --delete-branch` refuses a branch that holds commits trunk lacks
and no landed receipt covers (its last landing was refused by config, failed its
gate, or never happened; a commit made after a landing is not covered). The
message names the receipt's status. Land it, or pass `--discard` to throw the
work away. `--force` is a different thing (remove the working copy even with
uncommitted changes) and does not override the refusal; after a successful
landing `hs lane remove ID --delete-branch --force` works as before.

New lanes live in a steady folder, not `$TMPDIR` (macOS cleans that while an
agent works). By default that is `<repo>.lanes/<id>` beside the repository; it is
not under `.git` (agents' tools refuse to write there) and not inside the working
tree. `[lanes] root = "PATH"` (relative to the repository root, or absolute;
`~` expanded) puts them elsewhere. Lanes made under an older root keep working:
each lane records its path.

Haystack does not decide project priority. It executes the requested operation
and reports interference, unmet preconditions, and results.

## Runner mode

`serve` (moved with needle: `bun apps/needle/src/from-hs/cli.ts serve --stdio`) exposes advertised capabilities through the runner protocol. A
runner reports its project, revision/workspace, capabilities, constraints, and
current occupancy. It can accept authenticated jobs or poll a coordinator.

Runner mode is quiescent by default. General chat may be supplied as job
context, but informal messages do not become commands without coordination.

## Notices and telemetry

Haystack can report:

- availability and heartbeats;
- run lifecycle and progress;
- local branches and worktrees in use;
- pin, ratchet, gate, stack, batch, and landing results;
- associated agent or job identity;
- interference detected with other active work.

Telemetry is useful locally and may be forwarded to Space Needle. Reporting is
not a prerequisite for direct local operation.
