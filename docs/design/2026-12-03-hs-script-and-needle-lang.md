# `.hs` and needle-lang: a language for knowing, and one for acting

> Frozen with needle and pals (docs/decisions/2026-12-09-haystack-alone.md).

_Status: design, exploratory, level 4 in the [precedence](../index.md#precedence).
It extends [the needle language](2026-12-03-needle-language.md): selectors
exist, and these are layers 3 to 5 given a shape. First slice: NS-251._

The split follows the tools:
- **Haystack knows.** `.hs` is how a person, a script or an agent asks a
  repository about itself, and composes its named tasks.
- **Needle acts.** needle-lang is how the operator says what should happen
  across repositories over time, under whose authority.
- **Pals talk.** They get neither language. The steward can recite either.

## `.hs`: the repository as objects

The gists asked Haystack to answer *questions*. A few of them:
- "which files touched by a patch intersect capabilities, issues and proofs?"
- "which tests prove several issues?"
- "which open items have no owner, no recent evidence, or no executable path?"

Each is a command today, or not answerable. In `.hs` each is one expression,
because the repository is an object graph and a filter is member access:

```hs
items.open.where(facet = defects and pri <= P1).by(capability)
capabilities.where(pins.count = 0)                       # promised, never proven
pins.where(proofs.count = 1).proofs.test.shared           # tests that carry several claims
git.diff(main).files.capabilities.pins                    # what this branch puts at risk
items.open.where(owner = none or updated > 30d)           # the gists' "no owner, no recent evidence"
boundaries.architecture.crossings.by(from.module)
```

**The object model** is what Haystack already reads, nothing new:

| Object | Members (some) |
| --- | --- |
| `repo` | `items`, `capabilities`, `pins`, `ratchets`, `measures`, `boundaries`, `gates`, `tasks`, `sprints`, `streams`, `notes`, `git`, `health` |
| `item` | the register's columns, plus `facet`, `stream`, `needs`, `blocks`, `capability`, `history`, `nominations` |
| `capability` | `items`, `pins`, `files` (from pointers), `aspect` |
| `pin` | `claim`, `proofs` (`file`, `test`), `holds`, `last_run` |
| `ratchet`, `measure` | `reading`, `baseline`, `series`, `trend` |
| `git` | `diff(ref)`, `log`, `files`, `blame` (read-only) |

### Tasks compose; nothing else runs

Support tasks are values. Running one returns a **receipt**, and receipts are
objects too:

```hs
test & check                    # both at once; a receipt each
check then test then gate.land  # in order, stopping at the first failure
(test).failed.names             # a receipt's failures, as a list
```

Only names declared in `.haystack` exist. There is no string that becomes a
command, and no I/O beyond what a task does under its own permissions.

### Names make the vocabulary grow

A `.hs` file declares names. Haystack checks them like everything else:

```hs
query urgent = items.open.where(pri <= P1)
measure p1_defects = urgent.where(facet = defects).count      # a measure with no shell (NS-238)
ratchet unproven = capabilities.where(pins.count = 0).count, nonincreasing
gate land = verify and urgent.where(facet = defects).none and test
```

- `hs q urgent` runs a query.
- `hs repl` is the same language, live: tab completion over the object model,
  results as tables, and `.json` for machines.
- An agent over MCP sends an expression instead of choosing among twenty tools.

### Writes are patches, as everywhere in Haystack

`items["OR-5"].set(state: closed)` returns a patch. `apply` writes it, like
`--apply`. A query can't write; only these named mutations can, and they say
what they would change first.

## needle-lang: acting over time, under authority

needle-lang's nouns are:
- the fleet and repositories;
- agents and profiles;
- lanes and jobs;
- postures and budgets;
- schedules;
- streams and sprints;
- the steward.

Its sentences are **policies** (what may happen) and **plays** (what should
happen, and when):

```needle
policy dispatch:
  where repo.posture = dispatch and repo.verify.green
    and today.spend < $20 and agents.working < 2

play defects-down:
  every weekday 10:00
  for repo in fleet.where(health.defects < 60):
    take repo.items.open.where(facet = defects and owner = agent).first
    try local, attempts 2                 # the frontier only where a play says so
    land when gate.land passes, else send back once, else ask a person
    tell steward "{repo}: {item} {outcome}"

play evolve:
  nightly
  pick fleet.items.where(judge exists and size = small).first
  breed 10 from winner(pick.kind) on local, parallel 3
  promote genes when they win 3 of the last 5
```

**What a play compiles to.** Every step is an action that already exists:
- `needle dispatch`;
- `hs work`;
- `hs evolve`;
- `hs land`;
- a post by the steward.

Each one runs under its own grants, and the language **never adds authority**.
It adds only sequence, conditions and time. A policy can only narrow what would
already be allowed.

**Dry runs are first class.** `needle play defects-down --dry-run` says what
would happen this week:
- which items;
- which repositories it would skip, and why (posture, a red base, the budget);
- what it would cost.

The [UI concepts](2026-12-03-ui-concepts.md) give plays a page: a timeline of
what each one did and will do.

## Why two languages, not one

They share the expression core in `packages/lang` (selectors, comparisons,
member access). Their worlds differ:
- **`.hs`** reads one repository and composes its tasks. It needs nothing
  running.
- **needle-lang** sequences actions across repositories and time, and needs the
  operator.

Keeping them apart keeps the boundary we draw in code (apps never import apps)
in the language too.

## First slices

1. **NS-251:** `hs q EXPR` and `hs repl`, read-only, over items, capabilities and
   pins, with `where`, `by`, `count` and member access.
2. **NS-238:** `measure NAME = EXPR` in `.haystack`, the first `.hs` sentence
   that a check uses.
3. **NS-240 (a person's decision):** whether plays live in the Needlefile and in
   which order policies come first. The nightly evolve play is the natural
   first one (NS-247).
