# Ontology: checks, gates, and who does the work

_Status: governing for terms, level 2 in the [precedence](index.md#precedence);
only a newer decision record overrides it. Decided 2026-11-30 (NS-19, NS-64).
Code that disagrees is a defect._

## Checks

A **check** is anything Haystack can evaluate to a verdict or a number. There are
three kinds, plus gates that combine them.

| Term | What it is | Verdict | Declared in |
| --- | --- | --- | --- |
| **measure** | A named number with history, e.g. source lines or open P1s. | none: it is watched, not judged | `.haystack` `[measure.NAME]` |
| **ratchet** | A measure with a direction and a saved baseline. It may only move one way. A ratchet whose baseline reaches zero becomes an **existence test**: it must stay at zero. | held / improved / regressed | `.haystack` `[ratchet.NAME]` + `baseline` file |
| **pin** | A **claim** about the product, usually a feature in the atlas, bound to the **proof** that it holds. The proof is one or more specs (test ids), or a command. | holds / does not hold | the atlas (executable docs), or `.haystack` `[pin.NAME]` |
| **gate** | A named list of **requirements**. Each requirement refers to a check, a register rule, or a support task. A gate passes when all of its requirements pass. | passes / fails, per requirement | `.haystack` `[gate.NAME]` |

### Measures

```toml
[measure.source_lines]
command = "find src -name '*.ts' | xargs cat | wc -l"   # the last number printed is the value
unit = "lines"
inputs = ["src/**/*.ts"]                                # cached by these files' content
```

### Ratchets

```toml
[ratchet.type_errors]
command = "bun check 2>&1 | grep -oE 'Found [0-9]+ error' | grep -oE '[0-9]+' || echo 0"
baseline = "ratchets/type_errors.json"   # { "value": 0 }
compare = "nonincreasing"                # or nondecreasing
inputs = ["src/**/*.ts", "tsconfig.json"]
```

`haystack ratchet NAME --update` tightens a baseline and never loosens it.

### Pins: executable docs

The atlas lists the product's features (capabilities). A pin attaches a claim to
a capability, and the claim's proof to the claim:

```markdown
## I. Text 📖
### A. Slugs
- `slugify` Slugs from titles
  - pin: keeps unicode letters → src/widget.test.ts › slugify keeps unicode letters (WG-1)
  - pin: joins words with dashes → src/widget.test.ts › slugify joins words with dashes
```

- **Syntax:** `- pin: CLAIM → FILE › TEST NAME`, nested under a capability.
  - `->` is accepted for `→`, and `>` for `›`.
  - Several proofs are separated by `;`.
  - The test name is the full name Bun reports, with describe blocks joined by `>`.
  - A name (or describe block) in backticks is taken literally, so it may contain `;`, `›`, `>` or end in `(ID)`: ``FILE › outer › `a; b (X-1)` ``.
- **Id:** `CAPABILITY/claim-slug`, e.g. `slugify/keeps-unicode-letters`.
- **Holds quasi-statically** when the file exists and declares a test of exactly
  that name, and the test is not `skip`, `todo` or `failing`. This is cheap; `haystack verify` checks it.
- **Holds dynamically** when that test passed on its last run. `haystack pins --run` runs
  the pinned tests and records the results, and the quasi-static check reads them back.
- **A command pin** in `.haystack` is still valid for claims that are not tests:
  ```toml
  [pin.exports]
  claim = "The public API is exactly what pins/exports.txt approves"
  capability = "slugify"            # optional: places it on the atlas
  command = "bun script/exports.ts | cmp - pins/exports.txt"
  ```
- **The atlas shows proof coverage:** how many of a capability's claims are pinned, and
  which capabilities have no pins.

### Gates

```toml
[gate.release]
description = "What must hold to cut a release"
requires = [
  "lint",                                 # the register and atlas lint clean
  "lint:strict",                          # ... and with no warnings either (hs lint --strict)
  "pins",                                 # every pin holds
  "pin:slugify/*",                        # pins matching a pattern
  "ratchets",                             # every ratchet holds
  "ratchet:type_errors",
  "measure:source_lines <= 8000",         # a bound on a measure: <, <=, >, >=, ==
  "register: no open P0",                 # register rules (below)
  "register: no open P1 in security",
  "repo:test",                            # a support task must pass
]
mode = "collect"                          # or "fail-fast"; optional, collect is the default
```

- **Register rules:** `no open P0`, `no open P1`, `no open <kind>` (for example `no open defect`),
  and `no open P0|P1|<kind> in <capability>`.
- **`mode`:** `collect` (the default) runs every requirement, in declared order, and reports
  all of them. `fail-fast` runs them in declared order and stops at the first that does not
  hold: each later requirement is reported as **not run**, with the cause `blocked by REQ`,
  in the terminal, `--json` (`notRun`, `blockedBy`; the verdict is `unknown` with cause
  `blocked`) and the receipt. Work that did not run never makes a gate pass, and it is not
  counted as a failure. Providers still hydrate once, before the first requirement.
- **What a verdict cites.** Each verdict names the observations it was judged over, by id, in the
  same envelope. Every register rule cites one `register` observation: the configured sources, how
  much of each was read, and which provider result was used; a failing one also names the items that
  show it (`witnesses`). A `repo:` task that ran is an observation too.
- **The order is evidence.** The envelope's `trace` lists what ran, in order, by position in
  `requires`. In a `fail-fast` gate the order decides the answer: an unknown first is unknown, a
  failure first is failed. The verdicts can be judged again from the trace without running anything.
- **`haystack gate NAME`** runs one gate and reports each requirement's verdict; it exits
  non-zero if the gate fails. **`haystack gate`** lists the gates.
- **`verify` is a gate:** if `[gate.verify]` is not defined, it means
  `["lint", "pins", "ratchets"]`.

### Boundaries

_Added 2026-12-03._ A **boundary** is a check over the architecture: named
**modules** (by path), which may import which (**allow**), and the imports the
code actually makes. It is a ratchet over a *set*, not a number:
- **The baseline** lists today's known violations, one import at a time.
- **A violation not in the baseline fails `hs verify`,** even if another one was fixed the same day.
- **`hs boundaries --update`** drops the fixed violations and never adds one.
  `--adopt` writes the first baseline.
- **Cycles:**
  - a cycle between modules is always a violation;
  - the largest **knot** (files that import each other) may not grow past its baseline.

```toml
[boundary.architecture]
modules = { haystack = "apps/haystack/**", postbox = "packages/postbox/**" }
allow = { haystack = ["postbox"], postbox = [] }    # a module not listed may import anything
ignore = ["**/*.test.ts"]
baseline = "ratchets/architecture.json"
```

### Streams and sprints

_Added 2026-12-03._ A **stream** is a selector over the register
([the needle language](design/2026-12-03-needle-language.md), layer 2). An item
belongs to the first stream that picks it.

A **sprint** is a Markdown file (`docs/sprints/S-N.md`) planned by
`hs sprint plan` from each stream's ready items, by **severity × prevalence**:
- **Severity:** priority, with defects weighed half again.
- **Prevalence:** how widespread the problem is. That is the pressure on its
  area, look-alikes, what it unblocks, nominations, and notes that mention it.

People edit the file freely. While a sprint runs, its items rise in the plan.

## Facets and health

_Added 2026-12-03 ([each tool alone](decisions/2026-12-03-each-tool-alone.md))._

There is one register. Each item belongs to at most one **facet**:

| Facet | Kinds (default) | Or a hashtag |
| --- | --- | --- |
| **defects** | defect, friction | #bug, #defect, #friction |
| **features** | feature, requirement | #feature |
| **debt** | debt | #debt, #refactor, #cleanup |

`[health]` in `.haystack` remaps kinds to facets. **Health** is a measure (watched,
not judged) built from the facets and from cold tests. It is 0–100 for each part,
and overall with weights 0.32 (defects), 0.28 (features), 0.2 (debt) and 0.2 (cold):
- **Defects:** open items weighted by priority.
- **Features:** delivered of promised, and the share of pins that hold.
  Promised means delivered or committed (see roles below).
- **Debt:** open debt items, ratchets that regressed, and untriaged notes past ten.
  With no item ever recorded as debt and nothing else against it, debt is **not tracked**, never 100.
- **Cold:** whether someone who has never seen the project can do a task in it (`hs help cold`).

A facet with nothing to judge it by does not count, and a repository with no
register is **unknown**.

**Roles** (NS-302) say what an item is for. They are read from what the register
already says, and never kept as a column:

| Role | What it is | Read from |
| --- | --- | --- |
| **observation** | Something seen; it informs and promises nothing | kind friction or note, not taken on |
| **candidate** | Work that could be done, not yet taken on | any other leaf item, not taken on |
| **commitment** | Work taken on | state active, in the running sprint, under an active initiative, or `#committed` |

Only commitments and what was delivered count as **promised** in delivery health.
Candidates are named ("16 candidates not counted"), never counted. A register that
commits to nothing in any of these ways is read as before, with every open item
promised. Initiatives frame work and have no role. `hs stats` tallies open items by role.

## Procedures

| Term | What it is |
| --- | --- |
| **support task** (capability `repo:NAME`) | A named procedure the repository can run, such as `repo:test`. A gate may require it to pass. |
| **intrinsic** | A capability built into Haystack: `verify`, `pins`, `ratchets`, `measure`, `gate`, `land`… |

## Who does the work

| Term | What it is | Example |
| --- | --- | --- |
| **worker** | A Haystack process that runs capabilities. It has no model of its own. | `serve` (needle's runner), `listen` (the actor), both retired with needle (tag `needle-final`) |
| **agent** | A language-model session that needle started and tracks. It is backed by a coding CLI that runs in a disposable copy of the repository. | 🦋 earnest-butterfly is `agent:claude`, which runs `claude -p` |
| **pilot** | A model that chooses capabilities for a needle task. It has no hands of its own. | `pilot:local` (gpt-oss-20b), `pilot:test` (deterministic) |
| **pal** | A named character that wakes, chats and posts. It takes no actions. | 🐸 jolly-frog |

Names and faces for all of these come from the naming library in `packages/postbox` (once shared with pals). A face does
not make something a pal.

## Authority

A capability's declared authority (`repository:read`, `register:write`…)
describes its **effect on the product**: what it may change in the repository
and the register. It is not a promise about the filesystem.

Haystack's own bookkeeping is allowed under any authority:

- the cache, receipts and readings under `.git/haystack/`;
- lanes and stations;
- needle's database in `.needle/`.

A read-only check still records that it ran. An environment that forbids
those writes, such as a read-only checkout, can run `lint` and `verify` but
not checks that cache or keep history.

