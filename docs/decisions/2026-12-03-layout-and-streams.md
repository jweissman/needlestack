# 2026-12-03: apps and packages, boundaries as a check, three work streams

_Decision record. It follows [each tool alone](2026-12-03-each-tool-alone.md)._

## The layout

| Where | What | May import |
| --- | --- | --- |
| `apps/haystack` | `hs`: one repository's record and gates | `packages/*` |
| `apps/needle` | `needle`: the operator (was `apps/space-needle`) | `packages/*` |
| `apps/pals` | `pals`: the household and its room | `packages/postbox` |
| `packages/postbox` | the shared runtime: the postbox, the lobby, names and faces, cron | nothing of ours |
| `packages/protocol` | `.haystack` and Needlefile types, roots, the runner protocol | nothing of ours |
| `packages/lang` | the needle language: selectors today ([design](../design/2026-12-03-needle-language.md)) | nothing of ours |

The rule is that **an app never imports another app.** `.haystack`
`[boundary.architecture]` says so, and `hs verify` checks it.

**Measured when the boundary was declared:**
- On the old layout, under the same rule: 37 crossings.
- After the move: 23. Haystack and pals have none.
- All 23 are needle reaching into haystack (15, NS-235) and into pals (8, NS-236).
- A knot of 4 haystack files (NS-237).

These 23 are the baseline. The number may only fall.

## Boundaries are their own kind of check

A boundary is a ratchet over a set of imports, not over a count (see
[ontology](../ontology.md#boundaries)). The difference matters while pulling
code apart: fixing one crossing must not license a new one elsewhere.

## Three work streams

| Stream | What it is for | Selector (`.haystack`) |
| --- | --- | --- |
| **architecture** | maturity, performance, reliability and trust; the code pulled apart along its boundaries | `facet = debt or capability in (runner, security, store, repo, e2e, agents, observe, postbox)` |
| **experience** | pals, the page and the terminals: how it all feels | `capability in (pals, page, lobby, orient, report, sessions) or tag = ux` |
| **development** | hs building itself: register, gates, sprints, landing | `capability in (register, haystack, ci, landing, adopt, health, plan, intake, cli)` |

Debt goes to architecture wherever it lives.

**Sprints come from `hs sprint plan`:**
- each stream's ready items, ranked by severity × prevalence;
- written to `docs/sprints/S-N.md`;
- each stream ends on an exit a person can see;
- the director edits the plan freely.

[S-4](../sprints/S-4.md) is the first planned this way. One director's edit is
already recorded in it: NS-235 was swapped in for NS-146.
