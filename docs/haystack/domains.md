# Domains: where the work and the risk sit

`hs domains [all|MODULE] [--boundary NAME] [--mermaid [--markdown]] [--json]` reads a boundary's modules as the project's domains
([boundaries](boundaries.md)). Nothing new is declared. Without `--boundary` it uses the first boundary that has `allow`
edges, and says so. It reads only; the design is
[ways of working §4](../design/2026-12-09-ways-of-working.md#4-domains-and-the-architecture-map).

## Placing items

Each open item (state open or active; initiatives excluded) goes to a domain, by the strongest evidence:

1. **Files it cites:** paths written in its text (or proof) that match a module's globs. A directory counts when a file
   under it would. An item citing files in several domains is placed in each.
2. **Capability:** through an optional map on the boundary, for items that cite no code:
   ```toml
   [boundary.architecture]
   capabilities = { haystack = ["register", "landing"], needle = ["orient"] }
   ```
3. Otherwise it is **unplaced**; the report says how many.

## Per domain

- open items by priority, split into defects and other kinds (`facetOf`: defect, friction, bug are defects);
- violations: the boundary's violating imports that start in this module (the same check as `hs boundaries`);
- churn: commits in the last 30 days that touch the module's files (one `git log --name-only`);
- lines: non-test TypeScript lines under the module's globs.

## Risk

```
pressure = 3×(open P0/P1 defects) + 2×violations + churn×(open defects)/10
```

`hs domains` lists the parts with their open work, `hs domains MODULE` one of them with its items, and
`hs domains all` the table and the formula. A domain is `risk` at 10 or more, `watch` at 4 or more, else `ok`. Domains
are ranked by pressure (ties: more violations, then name). The report ends with a line naming the most pressed domain and why;
`riskiestLine` in `apps/haystack/src/domains.ts` returns it for `hs stats news`.

## Mermaid

`--mermaid` prints a `flowchart LR`: a node per module (its counts: open, P0/P1 defects, violations) classed `ok`,
`watch` or `risk`; the allowed edges as arrows; an edge with violations drawn red and thick (`linkStyle`) with its
count. `--markdown` wraps it in a fenced `mermaid` block, for a page such as an architecture map.

`--json` gives the same data: domains (with their placed items), edges, unplaced ids, formula and thresholds.
