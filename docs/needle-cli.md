# `needle` CLI sketch

> **History.** Written for needle, which is retired ([decision](decisions/2026-12-17-retire-needle.md)); kept as it was. What is so now: [docs/haystack](haystack/README.md) and [the ontology](ontology.md).

_Status: interaction sketch; command spelling is not yet a stable contract._

The golden thread is a person standing in a repository and asking `needle`
what is happening, what the project knows, and what can happen next.

All commands have a local mode. A cloud connection expands their reach but is
not required for repository inspection, local jobs, Haystack execution, local
pilots, messages, explanations, or tests.

## No arguments: orient

```text
$ needle

acme/widgets · main at 8ab17e · observed 18s ago

IN FLIGHT
  PR 184  Parser cleanup       landing via local:joe       gates 4/5
  PR 191  Completion cache     waiting for PR 184
  job 27  Repair flaky test    claude-code · 11m           working

NEEDS ATTENTION
  PR 203 may conflict semantically with PR 184
  local runner joe-laptop has not reported for 9m

RECENT
  repo:test passed on PR 184
  browser ratchet worsened 18% on PR 207
```

This is the first dashboard. Every fact should carry source and freshness even
when the concise display omits them.

## Inquiry

```text
needle status
needle changes
needle change 184
needle jobs
needle runners
needle messages
needle ask "what is blocking the parser stack?"
needle why "why is the parser stack blocked?"
```

`ask` is a read-oriented project inquiry. It may use repository intelligence
and a model, but its answer should link claims to provider facts, Haystack
receipts, messages, or explicitly marked inference.

`why` asks for an explanation rather than an arbitrary answer. The result
includes sources, inference, scope, and freshness. Useful explanations can be
saved; repeated explanations may produce a reviewable FAQ, runbook, or
executable-documentation change.

## Durable tasking

```text
needle task "burn down the P1s"
needle task --detach "investigate the browser flake"
needle task --runner local:joe "prepare ticket 418"
needle task --provider copilot "upgrade the deprecated client"
```

`needle -p` may be retained as a convenient alias for `needle task`, but the
expanded command should remain visible in help, traces, and receipts. A prompt
creates a durable job; it does not merely open a transient chat completion.

Before execution, the service may return a plan:

```text
Goal: burn down the P1 tickets

1. Refresh the project board and repository state.
2. Classify 12 open P1 tickets by unresolved human decisions.
3. Propose up to three robot-safe tickets.
4. Await approval before dispatching coding sessions.

Start analysis? [y/N]
```

Policy may allow explicitly bounded jobs to skip the approval step.

## Operations and routing

```text
needle run repo:test --on local:joe
needle run hs:land --change pr:184
needle send local:joe repo:test
needle land pr:184
needle batch pr:184 pr:207
needle stack pr:184 pr:191
```

These are coordination requests. Space Needle chooses or honors the requested
runner and asks Haystack to execute the named capability. `needle land` does not
reimplement `hs land`; it creates and follows a durable landing job around it.

The exact spelling of intrinsic operations is still open. The invariant is that
the resulting trace shows the Space Needle job, selected runner, invoked
Haystack operation, tested revision, and disposition.

## Messages

```text
needle message "Hold parser work until PR 184 lands"
needle message --to job:27 "The failure reproduces only with four workers"
needle chat
```

Messages are part of project coordination but are not the source of truth for
operation state. A message may refer to a job, change, runner, observation, or
support receipt. Agents can read the shared area when starting or handing off
work without every runner continuously polling chat for informal commands.

## Schedules

```text
needle watch
needle watch edit
needle schedule list
needle schedule run project-watch
```

The default project watch is a named recurring job with a brief, cadence,
budget, model policy, and permitted outputs. Calling it a schedule keeps its
authority inspectable; the UI may present it more conversationally.

## A prospective Needle language

The first language should describe and query project state, not replace the CLI
or become a general agent programming language.

Potential examples:

```text
changes whose state is in-flight
jobs whose runner is local and age is over 30 minutes
open p1 tickets with no unresolved decisions
landings whose gate "browser" regressed this week
```

A CEL-like expression language is useful for filters, applicability, and policy:

```text
ticket.priority == "P1" && ticket.decisions == 0
change.files.all(f, !f.path.startsWith("migrations/"))
```

It is less suitable as the whole agent-task language. Model-directed work has
plans, uncertainty, messages, retries, and human decisions that do not reduce
cleanly to an expression evaluator.

The safer sequence is:

1. define the event and project-state model;
2. expose structured query results through the CLI and API;
3. add a small read-only query/filter language;
4. use explicit typed operations for effects;
5. let the meta-agent compile natural intent into a reviewable mixture of
   queries and operations.

This keeps `needle task "burn down the P1s"` powerful without making natural
language an unreviewable authority boundary.

## Golden-thread scenario

```text
$ needle
PR 184 is ready except for the browser gate. A local runner is available.

$ needle ask "why is the browser gate still pending?"
The last run exhausted its 10-minute limit. Two similar failures occurred this
month; both passed with four workers. [run] [history] [inference]

$ needle task "confirm the browser flake and repair it if the fix is mechanical"
Proposed: dispatch a local investigation, run repo:browser-flake, and stop for a
human decision if behavior rather than harness configuration must change.

$ needle jobs
job 31  confirming browser flake  local:joe  running repo:browser-flake

$ needle
PR 184 is cleared to land. job 31 changed test worker configuration and passed
the browser ratchet 10/10. Awaiting landing approval.

$ needle land pr:184
Landing job 32 started through local:joe → hs land pr:184
```

If this path feels coherent, the product has a center. Charts, repository
reconnaissance, agent chat, project-board analysis, and the software commons can
grow around it without each becoming a separate front door.
