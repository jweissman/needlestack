# Maturity is a few dependable promises

Date: 2026-12-07. Source: an external report, received after the
[architecture review](../design/2026-12-07-architecture-review.md).

## Decision

From here, maturity means six promises becoming dependable, not more of the vision implemented:

1. Haystack tells the truth.
2. It catches something worth catching.
3. It costs less to maintain than it saves.
4. Needle moves work without creating supervision work.
5. Pals make the system calmer and clearer.
6. A new user gets all of that without learning the internal ontology.

Work is ordered by the report's ladder. A stage's exit must be met before the next stage takes new top-level work.

| Stage | Exit | Done | Owed |
| --- | --- | --- | --- |
| 1 Trustworthy | Kyrie can require the gate without its native oracle masking failures | One accepted snapshot (N1–N5); provider failure closes the gate; the envelope (NS-296) with failure classes and next commands (NS-324); `v0.1.0`; long-running processes bind to their code (NS-312); state classes and `verify --pure`, which CI runs (NS-297) | NS-295 one operation model |
| 2 Useful | Outside maintainers keep the tool because it caught or avoided something | Touched pins in `hs ci`; `hs validate`; `hs assess` (NS-321); `hs attention` (NS-322); `hs shadow` (NS-323) | NS-310 ordinary-repository trials (a person's: outside maintainers) |
| 3 Sustainable | Four to eight weeks of outside use save more effort than hs introduces | Program constraints (NS-307) | NS-306 rent measures and `hs offboard`; config migrations; three ecosystems |
| 4 Desirable | Users miss the system when it is absent | — | One opinionated household (a steward, a companion, working-agent identities); the return-to-work briefing from NS-322 |
| 5 Delegatable | Unattended work reduces supervision rather than moving it | The ladder, gates, landing; giving up is not done (NS-105); a stall watchdog (NS-175) | The repair loop (I-4) |

## The next order of work

1. NS-312: a long-running process binds its tool revision, config and accepted snapshot, and refuses or restarts when
   they no longer match.
2. NS-321: change assessment, the report's first pick for usefulness. It is built on the envelope and the pins
   relation, and `hs ci` renders it.
3. NS-322: one attention feed, decided mechanically, which orient, the steward and the pals read.
4. NS-295, then NS-297: the registry and `--pure` (stage 1, but larger; they follow the two pieces of stage 2 that
   outsiders would see).

## What we hold

The report advises deferring these until stage 2's exit:
- more health-score sophistication;
- ceremonies;
- more personalities;
- richer autonomous planning;
- evolution experiments;
- cross-machine social features;
- query languages;
- a large dashboard;
- a recipe marketplace.

In the register they are I-8's pal expansions (NS-111, NS-204 to NS-206), I-10 (products), I-6 (hosted), and the
evolution items. On 2026-12-07 the owner asked for a burndown: 27 such items were held, and 8 closed with evidence
(done, duplicate or superseded by NS-321 and NS-322).

Holding defers work but does not retire it, and the intake budget (NS-307) rightly counts held items as owed: 157
against 120. Reaching the budget means retiring items, not reclassifying them. That is the owner's judgement,
starting with the long-held rows and the items under the held initiatives I-6, I-9 and I-10.

## Rules the report adds to the program

- No new top-level feature until an outside journey improves.
- Obsolete commands and concepts are deleted on a regular schedule, not only added.
- A model may summarise the attention feed, but never decides what qualifies for it.
