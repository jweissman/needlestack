# Haystack, one idea at a time

Each page explains one idea: what using it is like, why it is worth having on its own, how to try it on
[examples/orchard](../../examples/orchard), and how it fits with the rest. In a terminal, `hs help ideas` gives the
same overview in one screen.

## The core

Start here. Each of these is useful without the others.

| Page | In one line |
| --- | --- |
| [register](register.md) | one list of what is wrong and what is wanted, in your own words; Markdown is the database |
| [pins](pins.md) | each claim about the product tied to the test that proves it, so the feature list checks itself |
| [ratchets](ratchets.md) | a number that may only get better from today: a count, a floor, a size, or zero |
| [boundaries](boundaries.md) | which parts of the code may import which, held on every push |
| [proofs](proofs.md) | which specs and pins are proved at the files as they are, looked up without running them |
| [the warehouse](facts.md) | what happened here and in CI, in one SQLite file; named questions, your own SQL |
| [the brief before work](context.md) | `hs context`: what is known of an item, a path or some words, each line with its source; the same for agents over MCP |
| [measures, gates and tasks](measures.md) | numbers with history; one landing rule everywhere; your own commands by name |

## Adopting a repository that has its own tools

| Page | In one line |
| --- | --- |
| [providers](providers.md) | your repository's own scripts supply the register and proofs; hs checks what they say |
| [provider-gate](provider-gate.md) | the whole contract for a provider-backed gate: install, manifest, census, acceptance |

[Adopting hs](../adopt.md) walks an existing repository through it, step by step.

## Working day to day

| Page | In one line |
| --- | --- |
| [maps](maps.md) | the register read as features (the atlas), defects (the punchlist) and debt |
| [operator briefing](briefing.md) | `hs stats attention`: trunk, lanes, the queue and stale gates, and what to do first (`hs stats proof`: where proof is thin; `hs stats --short` is one line for a prompt) |
| [landing queue](landing.md) | reviewed changes waiting their turn to land, in order, at exact commits |
| [work](work.md) | streams and sprints: what to work on, without a project manager |
| [epics](epics.md) | named slices of the register, with what they cover and what they miss |
| [initiatives](initiatives.md) | a measure that must move each sprint; the sprint does not close while it hasn't |
| [missions](missions.md) | a goal with targets held as a gate, and status from evidence |
| [news](news.md) | what changed since you last looked |
| [item-id leases](leases.md) | ranges of register ids for parallel branches, so two never take the same id |
| [questions](questions.md) | the everyday questions, each answered by one hs command |
| [local app](site.md) | `hs site --serve`: status, sprint, landing queue, lanes, register and the docs, read-only on 127.0.0.1 |

## For scripts and tools

| Page | In one line |
| --- | --- |
| [hs for your agent](mcp.md) | `hs mcp setup` connects a coding agent; what each grant lets it do |
| [the plumbing contract](plumbing.md) | what scripts may rely on: `--json` with a schema number, and declared exit codes |
| [kernel](kernel.md) | the small core that both hs and the native hsr answer from |
| [domains](domains.md) | the code's parts and how they depend on each other, as a map |

## Frozen

These still run, but they are hidden from help while hs comes first
([decision](../decisions/2026-12-09-haystack-alone.md)).

| Page | In one line |
| --- | --- |
| [cold tests](cold.md) | an agent that has never seen the project tries a journey, judged by a rubric |
