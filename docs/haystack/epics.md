# Epics: named selectors, and what they cover

An epic is a name for a selector over the register. Declare any number in `.haystack`; they use the same language as
`--where` and `[stream.*]` ([ways of working §2](../design/2026-12-09-ways-of-working.md#2-epics)):

```toml
[epic.landing-queue]
about = "landing traffic as a queue hs runs"
where = "tag = landing or capability = landing"
```

The register's own initiative rows (kind `initiative`, `I-0`…) read as epics too: an item whose `initiative` column names
one is in it. No register needs rewriting. Initiative rows are the frame, not work: they are in no epic and never count
as uncovered or toward a total. An item may be in several epics (a declared one that shares an initiative's id is one epic).

## `hs register epics [--json]`

The page is one screen: the epics with work left, most open first, as done of total and open; the finished ones counted;
how many items no epic has and how many two have. `hs epics NAME`, `uncovered`, `overlaps` and `finished` list those.
`--all` prints every epic in full. For each epic `--all` and `--json` give: its items by **effective state** (open, active, held, closed) and `closed / total` as a percentage
(nothing excluded, held included). Held is effective: a held item, or an open one in a held initiative, counts as held.
Then:

- the register's totals (work items, by state, and how many are in an epic);
- **uncovered**: work items in no epic;
- **overlaps**: work items in two or more epics, each with the epics' names.

## `epic` as a field

`epic` is a multi-valued item field, like `tag`: `hs register --where "epic = landing-queue"`, `--by epic` (an item
is counted once per epic, and `(none)` is no epic), `--fields id,epic`, and the same in the kernel's `items`. A
selector inside a `[stream.*]` or `[epic.*]` may not use `stream` or `epic` (both are worked out from selectors, so one
inside would recurse); that is an error, and lint reports it as `stream-where` or `epic-where`.

## Lint

Once any `[epic.*]` is declared, work in no epic is one warning, rule `epic-uncovered`: a count and the first five ids.
With no epics declared nothing changes. Streams are unchanged: the first match wins, and planning uses them.
