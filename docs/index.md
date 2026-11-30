# Needlestack documentation

Needlestack is an experimental platform for an **always-on project**: a software
project that can observe and explain its state, coordinate human and agent work,
and execute known repository procedures. It is local-first; cloud coordination
adds reach and continuity without changing the underlying work model.

## Start here

1. [Product](product.md) — problem, promise, boundaries, and design principles.
2. [Core concepts](core-concepts.md) — the deliberately small shared vocabulary.
3. [Architecture](architecture.md) — how the CLI, coordinator, runners, pilots,
   stores, and providers fit together.
4. [Roadmap](roadmap.md) — the implementation sequence and unresolved decisions.

## Components

| Document | Responsibility |
| --- | --- |
| [Haystack](haystack.md) | Local capabilities, pins, ratchets, support tasks, landing, and runner mode |
| [Space Needle](space-needle.md) | Project coordination, traffic state, jobs, watches, messages, and agents |
| [`needle` CLI](needle-cli.md) | The human and agent front door to project state and durable intent |
| [Repository intelligence](repository-intelligence.md) | Reconnaissance, explanations, metrics, robot-safe analysis, and accumulated knowledge |

## Contracts and formats

| Document | Status |
| --- | --- |
| [Configuration](configuration.md) | Early sketch of `.haystack` and `Needlefile` |
| [Runner protocol](runner-protocol.md) | Proposed transport-neutral jobs, events, and receipts |
| [Local-first operation](local-first.md) | Product invariant and deployment topologies |
| [First vertical slice](vertical-slice.md) | Target end-to-end orderly-landing story |
| [2026-11-30: the local outer loop](decisions/2026-11-30-local-outer-loop.md) | What phases 1–2 settled, and what they deferred |
| [2026-11-30: agents and dogfooding](decisions/2026-11-30-agents-and-dogfooding.md) | Agent jobs, MCP, the actor, and the security posture |
| [The shape of the tools](design/2026-11-30-shape-of-the-tools.md) | haystack, needle and pals as one design: commands, workers vs agents, coordination media, probes |
| [RFC 0001: the postbox](rfc/0001-postbox.md) | A local exchange for tools, agents and pals |

## Research and rationale

- [Platform vision](vision.md) preserves the broader component split, recurring
  project watch, and software-commons direction.
- [Project FAQ](project-faq.md) records current rationale and the intended path
  from recurring `why` questions to reviewed documentation.

## Reading documents correctly

The project is at inception. Examples are meant to make ideas testable, not to
freeze syntax prematurely.

- **Invariant** means a boundary we currently intend to preserve, such as cloud
  being optional or remote execution using named capabilities.
- **Target** means a behavior selected for an implementation slice.
- **Sketch** means plausible syntax or shape requiring experience before it is
  treated as a contract.
- **Research question** means a product or technical choice deliberately left
  open.

When documents disagree, [product.md](product.md), [core-concepts.md](core-concepts.md),
and a newer dated decision should govern over command examples.
