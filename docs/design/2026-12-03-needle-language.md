# The needle language: sentences about a project

> Frozen with needle and pals (docs/decisions/2026-12-09-haystack-alone.md).

_Status: design, level 4 in the [precedence](../index.md#precedence). Layers 1 and 2
exist. Layer 3 is NS-238. Layers 4 and 5 wait on a person's decision (NS-240)._

## Why revisit it

The roadmap set aside "a universal workflow or agent language", and the
2026-12-02 retro parked "the query language". Both were right: a general
language would be a second programming language to maintain, and nobody needed
one yet.

What we do need is leverage. Today every new idea becomes code in one of three
tools. For example:
- a stream of work;
- a gate rule;
- a posture;
- a measure written as a shell pipeline.

Each is invisible to the others, and to the pals and agents. If those ideas were
*sentences* in one small language, every tool could:
- show them;
- check them;
- let an agent propose one, the way pals propose `READY:`.

The needle language is that, and no more. It is **a closed language of the
project's own nouns**. Its sentences are data; it has no loops, no I/O, and no
way to run anything.

## The tower

Each layer is written in the one below it. Each is useful alone, and each is
checked by Haystack.

| Layer | What it says | Example | Today |
| --- | --- | --- | --- |
| 1. **Nouns** | What a project is made of | item, facet, stream, sprint, capability, check (measure, ratchet, pin, boundary, gate), task, job, agent, lane, posture, repository, fleet, pal, post, space | [ontology](../ontology.md), the register, `.haystack` |
| 2. **Selectors** | Which of them | `facet = defects and pri <= P1`, `capability in (pals, page) or tag = ux` | **Built:** [packages/lang](../../packages/lang/src/select.ts). Used by `[stream.*] where` and `hs register --where`. |
| 3. **Counts and measures** | How many, over time | `count items where facet = debt`, `count crossings in boundary architecture` | NS-238: `[measure.NAME] count = "…"`, a measure with no shell |
| 4. **Rules** | What must hold | `gate land: verify, no items where pri = P0, boundary architecture holds` · `dispatch where posture = dispatch and base is green and spend today < 20` | Today as TOML fields and code (gates, postures, the steer guards). NS-240 |
| 5. **Intents** | What we are trying to do | `sprint: top 6 of each stream by severity × prevalence` · `work stream architecture until boundary architecture has no crossings` | Today as `hs sprint plan` flags. NS-240 |

## How it gives leverage

- **One way to ask.** A person (`hs register --where`), a `.haystack` file
  (streams), an operator agent over MCP (NS-239) and a pal's proposal all use
  the same sentence.
- **Proposals become cheap.** A pal or agent can propose a stream, a gate rule
  or a sprint intent as a sentence. Haystack parses it, checks it against the
  nouns that exist, and a person accepts it. Nothing runs because it was said.
- **Checks stop being shell.** Most ratchets in this repository count things
  with `grep | wc -l`. Counts over selectors are cheaper, and portable across a
  fleet. They also explain themselves ("these 3 items").
- **The tools stay separate.** The language lives in `packages/lang`, with no
  knowledge of any tool. Each tool supplies its nouns' fields; Haystack supplies
  items.

## Rules for the language

1. **Closed.** Every word is a noun, a field, a comparison or a keyword of a
   layer. An unknown word is an error that names what was expected.
2. **Data, never code.** It is parsed and evaluated by Haystack, or by needle
   through Haystack. It never reaches a shell. It cannot widen a permission:
   a rule may only narrow what a tool would already allow.
3. **Same sentence, same meaning.** Priorities order by urgency (`P0 < P1`). A
   field with several values matches when any value does. Hashtags match their
   last segment.
4. **Every layer is checked** (to build with NS-238). A selector that picks
   nothing in a stream should be a lint warning, and a rule that can never pass
   a lint error. Today a selector that does not parse fails the command that
   reads it, with the reason.

## Not now

- Variables, functions, user-defined nouns.
- A query language over raw events or telemetry (that would be the warehouse,
  if ever).
- Anything an agent could use to act.
