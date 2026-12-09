# Needlestack documentation

Needlestack is an experimental platform for an **always-on project**: a software
project that can observe and explain its state, coordinate human and agent work,
and execute known repository procedures. It is local-first; cloud coordination
adds reach and continuity without changing the underlying work model.

## Start here

0. [Adopting hs](adopt.md): an existing repository, read in its own words. This
   is the quickest way to see what the tools are for.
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
| [Ontology](ontology.md) | **Governing.** Measures, ratchets, pins, gates; workers, agents, pilots, pals |
| [Configuration](configuration.md) | Early sketch of `.haystack` and `Needlefile` |
| [Runner protocol](runner-protocol.md) | Implemented over stdio (hello, run, events, receipts, cancel, authority); other transports proposed |
| [2026-12-03: each tool alone](decisions/2026-12-03-each-tool-alone.md) | Haystack knows, needle acts, pals talk; federation is read-only in hs; needle acts across a fleet where posture allows; debt is a facet |
| [2026-12-03: apps, packages and streams](decisions/2026-12-03-layout-and-streams.md) | Apps never import apps (a boundary in `hs verify`); three work streams; sprints from `hs sprint plan` |
| [2026-12-03: the steward](decisions/2026-12-03-the-steward.md) | 🧭 Haystack's agent with a pal's face: answers @steward by running hs's named commands under `[steward] grant`; speaks for the household (digest, Slack) |
| [Haystack, one idea at a time](haystack/README.md) | **Start here for hs.** A page per construct: register, pins, ratchets, boundaries, maps, measures and gates, work |
| [Haystack and the gists](design/2026-12-03-haystack-and-the-gists.md) | Review: what we kept from the three Haystack gists, what we added, and what we owe (validate, pin kinds, human acceptance, a warm server) |
| [A formal model of haystack](design/2026-12-09-a-formal-model-of-haystack.md) | Review: entities, layers, lifecycles and invariants checked against the ontology and code; integrity is provider-only, absence reads as fine, one acceptance rule, the spec's units (NS-385) |
| [`.hs` and needle-lang](design/2026-12-03-hs-script-and-needle-lang.md) | Design: the repository as objects (queries, task composition, a REPL); plays and policies for the operator |
| [UI concepts](design/2026-12-03-ui-concepts.md) | Sketch: haystack-web (the ideas first), needle (the fleet, review, evolution, plays), the console |
| [Blind spots and pull](design/2026-12-03-blind-spots.md) | Would we use it? What we are not asking; the first-minute pull; a reply to the strategic review |
| [Pals, end to end](pals/README.md) | Pals at four depths (a name, a voice, a role, a council); the 1:1 portrait; a life (hours, temperament, care), the menu bar, palscript |
| [Pinning hs](release.md) | Which hs is this, installing an exact revision, and what a version promises (NS-273) |
| [hs owns local work](decisions/2026-12-04-hs-owns-local-work.md) | hs is standalone, agents included; needle is for more than one machine and delegates locally to hs |
| [Haystack alone](decisions/2026-12-09-haystack-alone.md) | **Decision, in force:** needle and pals are frozen in this repository; hs is the product until it integrates. The workstreams are `hs streams` |
| [Retro and the waist](decisions/2026-12-04-retro-and-the-waist.md) | Five days read against the gists, Kyrie and an outside review: what held, what grew, the negative space, the freeze and the layers |
| [Haystack as a product](design/2026-12-04-haystack-maturity.md) | One sentence, the waist, the review point by point, maturity rungs for adopters and phases for us |
| [What Kyrie taught us](design/2026-12-04-kyrie-adoption.md) | The first outside adoption (PR #1): bronze/silver/gold, pin providers as the one new noun, our path reordered for the first five minutes |
| [Where Rust saves time](design/2026-12-09-where-rust-saves-time.md) | Measured: hs against hsr per command, scale and phase; the share hsr answers; keep, grow narrowly (warm kernel, stats and verify) or drop (NS-383) |
| [Pals clusters](design/2026-12-03-pals-clusters.md) | Design: one invitation to a room; lend a spare machine for named runs; test shards first (the deeptest idea), work orders are register items |
| [Register review](design/2026-12-03-register-review.md) | Review: the register against pals-first, DX-first, user-first, simplicity-first, measured with hs; proposals for S-5 |
| [hs academy](design/2026-12-03-academy.md) | Design, speculative: the same system pointed at teaching; tasks stay with robots, exercises go to the learner |
| [The needle language](design/2026-12-03-needle-language.md) | Design: a closed language of the project's own nouns; selectors built, measures next |
| [2026-12-02: pals propose, Haystack disposes](decisions/2026-12-02-pals-propose.md) | Pals review the backlog and nominate (`READY: ID — why`); `hs intake` takes nominations and notes within bounds; the plan follows |
| [2026-12-02: what runs where](decisions/2026-12-02-local-models.md) | Embeddings shortlist, the local model decides and writes code against tests, the frontier reviews; measured |
| [2026-12-02: retro and sprints](decisions/2026-12-02-retro-and-sprints.md) | A smaller toolset, steering paused, pals answer from the shelf, three sprints |
| [2026-11-30: ontology](decisions/2026-11-30-ontology.md) | Pin and gate formats (NS-19, NS-64) |
| [2026-12-01: lanes and landing](decisions/2026-12-01-landing.md) | Trunk-based, rebase-ff by default, lanes latch onto existing worktrees (NS-24) |
| [2026-12-01: direction](decisions/2026-12-01-direction.md) | Who owns what, cost, security, messaging, product calls |
| [2026-12-01: pals never act](decisions/2026-12-01-pals.md) | The permanent pals boundary, and what makes a pal a character |
| [2026-12-01: waking up](decisions/2026-12-01-waking.md) | Pals, haystacks and clusters each wake themselves; missed is lost |
| [The keeper](design/2026-12-02-the-keeper.md) | Accepted: `pals` opens a front desk that sees the household, proposes commands you confirm, and dreams into notebooks |
| [Workstations](design/2026-12-01-workstations.md) | Accepted: leased, reset-not-recreated working copies replace per-job copies |
| [Haystack owns the work](design/2026-12-01-haystack-owns-the-work.md) | Accepted: lanes, agents, landing, the escalation ladder |
| [vibecraft and needle cloud](design/2026-12-01-vibecraft-and-needle-cloud.md) | Proposed: the products around the free tools |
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

## Precedence

When documents disagree, the higher one wins. A lower document that disagrees
with a higher one is stale and should be fixed. Code that disagrees with 1 or 2
is a defect.

1. **Decision records** in [decisions/](decisions/), the newest first.
2. **[The ontology](ontology.md)**, for what words mean.
3. **[Vision](vision.md)**, for direction.
4. **Accepted design documents** in [design/](design/). Proposed ones are input only.
5. **[Product](product.md) and [core concepts](core-concepts.md).**
6. **Everything else:** component docs, sketches, examples and READMEs.

The register ([register.md](register.md)) is not a governing document. It is the
backlog, and it records where code and documents still disagree.
