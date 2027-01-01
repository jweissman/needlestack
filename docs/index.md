# Needlestack documentation

**Haystack (`hs`) is the product.** It reads a repository's own sources of truth (the backlog, the tests, the
baselines, git), turns the claims and constraints you choose into evidence, and gives the same facts and verdicts to
people, CI and agents, without moving anything out of Markdown and git.

| You want | Read | |
| --- | --- | --- |
| to see what this is about | [The tutorial](tutorial.md) | ten minutes, from an empty folder to a promise that is kept |
| to use it in a repository you have | [Getting started](getting-started.md) | from your list and one test to a change that landed |
| to do one thing | [The manual](manual.md) | each everyday thing, and what to type for it |
| to look something up | [The reference](haystack/commands.md) | every command, generated from the commands |
| to know exactly what it promises | [The specification](specification.md) | numbered rules, each with what holds it |

The first three are run as tests, so they say what hs does today. What follows is for those who work on hs. (Pages about needle and pals, which are retired, are under
[History](#history-needle-and-pals).)

## 1. What hs is

- [Haystack as a product](design/2026-12-04-haystack-maturity.md): one sentence, the waist, maturity rungs for adopters and phases for us.
- [Formal properties of Haystack](design/2026-12-29-formal-properties.md) examines evidence, selector semantics and proposed mitigations.
- [Local-first operation](local-first.md): the product invariant. hs needs no server.

- [Operating needlestack](operating.md): how a sprint is run here, from plan to release and cold trial.

## 2. Adopting hs

- [Adopting hs in a repository you already have](adopt.md): read in its own words. The quickest way to see what the tools are for.
- [Pinning hs](release.md): which hs is this, installing an exact revision, and what a version promises (NS-273).
- [Configuration](configuration.md): early sketch of `.haystack`.
- [What Kyrie taught us](design/2026-12-04-kyrie-adoption.md) and [the next attempt](design/2026-12-04-kyrie-next-attempt.md): the outside adoption, and what must be true for the next one.
- Cold reports (an agent that had never seen hs, adopting it) are committed under `docs/cold/`.

## 3. The constructs

[Haystack, one idea at a time](haystack/README.md) is a page per construct, and the place to learn hs:

| Page | Construct |
| --- | --- |
| [Register](haystack/register.md) | The backlog as Markdown, with its words, states and kinds |
| [Pins](haystack/pins.md) | A claim joined to the test that proves it |
| [Ratchets](haystack/ratchets.md) | Numbers that only move one way |
| [Boundaries](haystack/boundaries.md) | Architecture as a check |
| [Domains](haystack/domains.md) | A boundary's modules with open work, violations, churn and a stated risk |
| [Maps](haystack/maps.md) | The atlas and what is placed where |
| [Proofs](haystack/proofs.md) | Which specs and pins are proved at these files, and which must run |
| [The warehouse](haystack/facts.md) | History and CI in one place, and how to ask about them |
| [The brief before work](haystack/context.md) | What is known of an item, a path or some words, for people and agents |
| [Measures and gates](haystack/measures.md) | What is read, and what must hold |
| [Work](haystack/work.md) | Streams, sprints and unattended work |
| [Epics](haystack/epics.md) | Named selectors over the register: coverage by effective state, uncovered items, overlaps, `epic` as a field |
| [Initiatives](haystack/initiatives.md) | Standing deltas per sprint over a measure: judged at sprint close, a forced close needs a reason, two misses running are named |
| [Missions](haystack/missions.md) | The unit of agentic work: goal, targets as a gate, scope, status and ETA from evidence |
| [News](haystack/news.md) | `hs news`: eight lines of what matters, and the mission line that heads other reports |
| [Item-ID leases](haystack/leases.md) | Ranges of register ids for lanes, so parallel branches never allocate the same id |
| [Providers](haystack/providers.md) and [the provider gate](haystack/provider-gate.md) | Pin providers, and how a snapshot is accepted |
| [MCP](haystack/mcp.md) | Connecting an agent: `hs mcp setup`, `hs mcp check`, the grants and the tools |
| [The kernel](haystack/kernel.md) | The native kernel contract (hsr) |
| [The questions](haystack/questions.md) | The twenty questions a maintainer asks, each one hs line; the utilities stream closes the gaps |
| [Cold tests](haystack/cold.md) | Outside regimes |

## 4. The ontology

- [Ontology](ontology.md): **governing.** Measures, ratchets, pins, gates, authority, and who does the work. Level 2 in the [precedence](#precedence).
- [Vision](vision.md): direction (level 3).
- [Atlas](atlas.md) and [register](register.md): the feature map and the backlog. They are live data, not prose, and the register is not a governing document.

## 5. Decisions, newest first

Decision records win over everything else. Pals- and needle-era records are marked (frozen); they still bind
where they say so.

| Decision | What it settled |
| --- | --- |
| [2026-12-09: verify is one gate](decisions/2026-12-09-verify-is-one-gate.md) | **In force:** verify means the verify gate everywhere (hs, kernel, receipts, hsr); pure mode judges the same requirements from recorded observations, unknown where none |
| [2026-12-21: a warehouse of facts](decisions/2026-12-21-a-warehouse-of-facts.md) | **In force:** `facts.db` (SQLite) holds history and joins as a rebuildable projection; GitHub is mirrored by one collector; everyday reads stay in memory. Reopens point 5 of reads are observations |
| [2026-12-23: the backlog is burned down](decisions/2026-12-23-backlog-burndown.md) | **In force:** each held item is closed with a reason, taken on, or kept with a named event; nothing is held without one. How mission m1-alpha-r1 ended |
| [2026-12-23: silver is the reference](decisions/2026-12-23-silver-is-the-reference.md) | **In force:** the database's tables define what hs may claim; it is made right first (rebuild, one reading, honest gaps), then one nightly report goes through every layer. Adds to a warehouse of facts |
| [2026-12-22: questions and commands](decisions/2026-12-22-questions-and-commands.md) | **In force:** facts are tables, a question is a selector, a report or SQL, and porcelain asks and adds words; what no plumbing gives is counted and may only fall. Replaces points 2 to 4 of where the code breaks. Its "no joins" is reopened on 28 December |
| [2026-12-21: a failed test gets one run alone](decisions/2026-12-21-a-failed-test-gets-one-run-alone.md) | **In force:** a landing runs each failed test file once by itself; a pass is recorded as a flake with the load. Never for a file the batch changed; never in CI. |
| [2026-12-17: retire pals](decisions/2026-12-17-retire-pals.md) | **In force:** pals is retired and tagged `pals-final`; needle keeps what it imported; hs drops what served only pals |
| [2026-12-09: haystack alone](decisions/2026-12-09-haystack-alone.md) | **In force:** needle and pals are frozen in this repository; hs is the product until it integrates. The workstreams are `hs streams` |
| [2026-12-07: maturity is dependable promises](decisions/2026-12-07-maturity-is-dependable-promises.md) | Six promises becoming dependable, not more of the vision implemented |
| [2026-12-07: surfaces, registry and scale](decisions/2026-12-07-surfaces-registry-and-scale.md) | Hold needle and pals; one command registry; plumbing under porcelain; measured scale |
| [2026-12-04: retro and the waist](decisions/2026-12-04-retro-and-the-waist.md) | Five days read against the gists, Kyrie and an outside review: what held, what grew, the negative space, the freeze and the layers |
| [2026-12-04: hs owns local work](decisions/2026-12-04-hs-owns-local-work.md) | hs is standalone, agents included; needle is for more than one machine |
| [2026-12-03: apps, packages and streams](decisions/2026-12-03-layout-and-streams.md) | Apps never import apps (a boundary in `hs verify`); work streams; sprints from `hs sprint plan` |
| [2026-12-03: each tool alone](decisions/2026-12-03-each-tool-alone.md) | Haystack knows, needle acts, pals talk; federation is read-only in hs; debt is a facet |
| [2026-12-03: the steward](decisions/2026-12-03-the-steward.md) | Haystack's agent with a pal's face (frozen as a face; hs keeps its named-command core) |
| [2026-12-02: pals propose, Haystack disposes](decisions/2026-12-02-pals-propose.md) | Nominations (`READY: ID`) and `intake` (retired with needle, tag `needle-final`) |
| [2026-12-02: what runs where](decisions/2026-12-02-local-models.md) | Embeddings shortlist, local model, frontier review; measured |
| [2026-12-02: retro and sprints](decisions/2026-12-02-retro-and-sprints.md) | A smaller toolset, steering paused, three sprints |
| [2026-12-01: lanes and landing](decisions/2026-12-01-landing.md) | Trunk-based, rebase-ff by default, lanes latch onto existing worktrees (NS-24) |
| [2026-12-01: direction](decisions/2026-12-01-direction.md) | Who owns what, cost, security, messaging, product calls |
| [2026-12-01: pals never act](decisions/2026-12-01-pals.md) | The permanent pals boundary (frozen with pals; the boundary stands) |
| [2026-12-01: waking up](decisions/2026-12-01-waking.md) | Pals, haystacks and clusters each wake themselves (frozen with pals) |
| [2026-12-25: one change, one answer](decisions/2026-12-25-one-change-one-answer.md) | **In force:** r3 is built around one path, from a change to the promise it breaks; silver says whether evidence applies, gold answers, the command acts; the right answer is written by hand before the code that must give it |
| [2026-12-28: questions across tables](decisions/2026-12-28-questions-across-tables.md) | **In force:** a selector steps to a related table by a relation declared once, every gadget is a table, and a question over current state answers within 100 ms |
| [2026-12-31: the native program becomes the client](decisions/2026-12-31-the-native-program-becomes-the-client.md) | **In force:** `hsr` asks the process that stays; its own reports go once five everyday questions take under 50 ms that way |
| [2026-12-31: a process stays to answer](decisions/2026-12-31-a-process-stays-to-answer.md) | **In force:** one process for each user keeps what it has read, looks at the disk before each answer, and every command still works without it |
| [2026-12-30: no tables are kept between calls](decisions/2026-12-30-no-tables-kept-between-calls.md) | Replaced by the one above: every question together took 43 minutes in nine days, what runs the suite 2,043 |
| [2026-12-29: Rust does not fill the current-state tables](decisions/2026-12-29-rust-does-not-fill-current-state-tables.md) | **In force:** filling them is 1 to 4 ms of a question here and 20 ms at most on a full clone of the largest adopter |
| [2026-12-29: reads show the newest whole run](decisions/2026-12-29-reads-show-the-newest-whole-run.md) | **In force:** a read shows a provider's newest run that has no fault and says when verify has not passed on it; only a pass accepts, and gates judge a snapshot of their own |
| [2026-11-30: ontology](decisions/2026-11-30-ontology.md) | Pin and gate formats (NS-19, NS-64) |
| [2026-11-30: the local outer loop](decisions/2026-11-30-local-outer-loop.md) | What phases 1 and 2 settled, and what they deferred |
| [2026-11-30: agents and dogfooding](decisions/2026-11-30-agents-and-dogfooding.md) | Agent jobs, MCP, the actor, and the security posture |

## 6. Current design

Accepted designs, and reviews that still steer. Status lines say which is which; a design marked superseded or
historical is input only.

| Document | Status |
| --- | --- |
| [A formal model of haystack](design/2026-12-09-a-formal-model-of-haystack.md) | Review (NS-385): entities, layers, lifecycles and invariants checked against the ontology and code |
| [Haystack’s evidence and operational kernel](design/2026-12-22-haystack-kernel-review.md) | Architectural review for the lead covering provider selection, gate evidence, acceptance publication, freshness and replay |
| [Silver first](design/2026-12-23-silver-first-architecture.md) | Proposed, for an external review: one database as the read path, a question language over gold, porcelain as scripts, and layers the code enforces |
| [Making silver the source of repository facts](design/2026-12-23-medallion-pipeline-review.md) | Architecture and maturity review with a critical path from nightly observations through silver, gold and porcelain |
| [What one silver answer promises](design/2026-12-23-silver-read-contract.md) | Implementation review: four reproduced gaps in the warehouse's answers, and the order to close them |
| [Reports that compose](design/2026-12-23-composable-reports.md) | Relations that say what they are, reports that feed one another, two commands on them, then speed one relation at a time |
| [Readiness](design/2026-12-23-readiness.md) | `hs readiness` replaces `hs health`: each capability of the feature map in one state, by rules a person can check |
| [The way to a goal](design/2026-12-24-the-way-to-a-goal.md) | `hs mission path`: which conditions of a goal do not hold, what is open for each, and for which nothing is |
| [Where Rust saves time](design/2026-12-09-where-rust-saves-time.md) | Measured (NS-383): keep hsr, grow narrowly, do not grow into reports or landing |
| [Ideas the register lost](design/2026-12-09-ideas-the-register-lost.md) | Review (NS-386): ideas from the gists and older briefs with no register item |
| [Why nine files collect the defects](design/2026-12-28-defect-centres.md) | Diagnosis: the cause of each defect hotspot, and which to split next |
| [The long goal](design/2026-12-29-the-long-goal.md) | **In force to 4 February 2027:** speed, one screen, use to Kyrie and clarity, each with a number, and what comes first |
| [Which parts of hs could stand alone](design/2026-12-29-parts-that-stand-alone.md) | Accepted in part: entries as queries, tried on hs info; no package for now. Size costs a start about 4 ms in all |
| [A fast hs by default](design/2026-12-08-fast-hs-by-default.md) | Accepted: packaging of hsr (scope narrowed by where Rust saves time) |
| [hsr parity brief](design/2026-12-08-hsr-parity-brief.md) | Brief: from fast to a drop-in kernel (scope narrowed by where Rust saves time) |
| [Rust core brief](design/2026-12-07-rust-core-brief.md) | Brief, corrected by the parity brief |
| [Architecture review, 2026-12-07](design/2026-12-07-architecture-review.md) | Historical snapshot: what was sound, the debt in order |
| [Kyrie: the next attempt](design/2026-12-04-kyrie-next-attempt.md) | Handoff, answered 2026-12-07 |
| [What Kyrie taught us](design/2026-12-04-kyrie-adoption.md) | Historical: the first adoption report |
| [Haystack as a product](design/2026-12-04-haystack-maturity.md) | Current: the sentence, the waist, rungs and phases |
| [Haystack and the gists](design/2026-12-03-haystack-and-the-gists.md) | Historical review: what we kept from the three gists, and what we owed |
| [Blind spots and pull](design/2026-12-03-blind-spots.md) | Historical: the director's view; answered by the retro |
| [Register review](design/2026-12-03-register-review.md) | Historical review (S-5 proposals applied or retired) |
| [Haystack owns the work](design/2026-12-01-haystack-owns-the-work.md) | Accepted for lanes and landing; the agent ladder is held |
| [Workstations](design/2026-12-01-workstations.md) | Accepted; agent-driving parts held |
| [The shape of the tools](design/2026-11-30-shape-of-the-tools.md) | Historical: haystack, needle and pals as one design |
| [Local-first operation](local-first.md) | History: written for needle; the invariant (useful with no cloud) still holds for hs |
| [First vertical slice](vertical-slice.md), [the command model](haystack.md) | History: the first landing story, and the commands as they were designed |
| [Product](product.md), [core concepts](core-concepts.md) | History: the proposition and the vocabulary, written for needle; the ontology has the words |
| [Architecture](architecture.md), [roadmap](roadmap.md), [repository intelligence](repository-intelligence.md) | History: early sketches |
| [Runner protocol](runner-protocol.md) | Retired with needle (tag `needle-final`) |
| [Strategic review](2026-12-03-strategic-review.md) and [project FAQ](project-faq.md) | Outside input and rationale |

## History: needle and pals

> needle is frozen with no new work ([decision, 2026-12-09](decisions/2026-12-09-haystack-alone.md)); pals is retired
> ([decision, 2026-12-17](decisions/2026-12-17-retire-pals.md)). needle is retired too
> ([decision, 2026-12-17](decisions/2026-12-17-retire-needle.md)): its code is at the `needle-final` tag and not here. The pages are kept as they were, as history.

| Document | What it is |
| --- | --- |
| [Space Needle](space-needle.md) | Project coordination, traffic state, jobs, watches, messages, agents |
| [`needle` CLI](needle-cli.md) | The human and agent front door |
| [RFC 0001: the postbox](rfc/0001-postbox.md) | A local exchange for tools, agents and pals (pals retired) |
| [Pals: use flows](design/2026-12-01-pals-flows.md) | What a person needs to see |
| [How pals should talk](design/2026-12-04-pal-interaction.md) | Pal interaction |
| [The keeper](design/2026-12-02-the-keeper.md) | The front desk for the household |
| [Pals clusters](design/2026-12-03-pals-clusters.md) | Spare machines, shared rooms, one invitation |
| [vibecraft and needle cloud](design/2026-12-01-vibecraft-and-needle-cloud.md) | The products around the free tools |
| [UI concepts](design/2026-12-03-ui-concepts.md) | haystack-web, needle, the console |
| [The needle language](design/2026-12-03-needle-language.md) | A closed language of the project's nouns |
| [`.hs` and needle-lang](design/2026-12-03-hs-script-and-needle-lang.md) | The repository as objects; plays and policies |
| [hs academy](design/2026-12-03-academy.md) | Speculative: the same system pointed at teaching |
| [Kyrie's inner loop](design/2026-12-21-kyrie-inner-loop.md) | How hs is used in Kyrie, what its register, pins and ratchets cost to check, and what would make that near-instant |
| [Readiness](design/2026-12-23-readiness.md) | Each capability of the atlas in one state, by a rule a person can check; it replaced `hs health` |
| [A report is brief](design/2026-12-23-a-report-is-brief.md) | One screen at any size of repository, `--short` for one line, and what a number means behind its word |
| [Evidence of any tool](design/2026-12-31-evidence-of-any-tool.md) | A provider lists the tests of a language hs does not know, and runs them: an optional `tests` and `run`; the schema stays 1 |
| [What hs is worth to an agent](design/2027-01-01-what-hs-is-worth-to-an-agent.md) | A pilot of four runs, with hs and without: all four right, and three places where hs was in the way |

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
5. **[The specification](specification.md)**, for what hs promises: a test holds each rule.
6. **Everything else:** component docs, sketches, examples and READMEs.

The register ([register.md](register.md)) is not a governing document. It is the
backlog, and it records where code and documents still disagree.
