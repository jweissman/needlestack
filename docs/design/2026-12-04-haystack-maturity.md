# Haystack as a product, and a path to maturity

_Status: design, 2026-12-04. The product view behind the [retro and the
waist](../decisions/2026-12-04-retro-and-the-waist.md). It answers an outside
architecture review point by point and lays out phases, each with an exit.
Register items NS-290 to NS-311._

## What Haystack is

> Haystack reads a repository's own sources of truth, turns the claims and
> constraints you choose into evidence, and gives the same facts and verdicts to
> people, CI and agents.

The gists said it, Kyrie confirmed it, and the outside review restates it. The
test for anything we add is whether it serves that sentence.

**Who it's for:** a maintainer who already keeps a backlog, tests and some
baselines, and is tired of finding out late that:
- a promise in the README stopped being true;
- a number quietly got worse;
- a "fixed" bug has no test.

**The job, in their words:** "tell me in a minute what's true about my
repository, keep it true in CI, and don't make me move anything."

**What it isn't:**
- a tracker that holds the record (the repository does);
- an agent platform (needle is);
- a mascot (pals are optional);
- a methodology (sprints and ceremonies are optional views).

## The waist

```text
 repository sources (Markdown, tests, baselines, git, providers)
                │   core
          normalized facts
                │
       evidence + verdicts          ← one envelope (NS-296)
                │
       a typed command registry     ← one entry per command (NS-295)
        ↙         ↓          ↘          experience
   people        CI      needle · pals · MCP
                │   workflow (register changes, plans, work, landing) uses core, never the reverse
```

Since today this is a check, not a drawing. `[boundary.layers]` holds core,
workflow and experience to imports that point down, with 28 crossings as the
baseline. It's the same tool we offer every repository, applied to ourselves.

**At zero since 2026-12-07 (NS-308).** Core imports nothing above it:
- capabilities and gate rules owned by higher layers register themselves with
  core's dispatcher (`handle`, `rule`; [handlers.ts](../../apps/haystack/src/handlers.ts));
- facets moved down into `facets.ts`;
- the CI template moved in with `init`;
- `genes.ts` joined workflow.

With core clean, the core→workflow cycle went too, and so did every crossing it
made of workflow's own imports. The registry is the seed of NS-295.

## The review, point by point

| Review | Verdict | What we do |
| --- | --- | --- |
| 1.1 The responsibility boundary is incoherent | **Agree** | The layers boundary (done). NS-309: one owner for local agent lifecycle. NS-308: narrow `execute.ts` |
| 1.2 The command layer is the architecture | **Agree** | NS-295, a typed command registry. Start with MCP (the smallest surface), then CLI dispatch. Help is generated from it |
| 1.3 No single fact or verdict model | **Agree; it's the gists' own medallion** | NS-296 (absorbs NS-252): observations and verdicts, with execution, evidence and verdict separate (3.3). On 2026-12-07 verify and gates build the envelope and keep the last one; receipts, stats, the CI comment, health (at a clean HEAD) and the published verify report the pals read all take it from there |
| 1.4 State is fragmented | **Agree** | NS-297: state classes, `verify --pure`, one storage module, versioned schemas |
| 1.5 Caching on declarations | **Mostly agree** | A check with no `inputs` is never cached already, so the default is "none". NS-298 adds the revision, hs's version, declared environment keys, the dirty state, and a "why reused" |
| 1.6 Arbitrary shell checks | **Agree, in steps** | argv commands exist; NS-299 adds built-in providers and an explicit `shell = true` |
| 1.7 Pins are fragile | **Agree; partly answered this week** | Authored pin IDs (NS-269), providers (NS-270), readers beyond JS (NS-288). NS-300 shows proof strength and freshness on every verdict |
| 1.8 Authority is descriptive | **Agree** | NS-301: declared effect, grant and runtime, reported apart |
| 2.1 A second project to maintain | **Agree; it's our blind spot 4** | NS-306: measures of maintenance cost, and `hs offboard` with a journey test |
| 2.2 The register serves incompatible purposes | **Agree, with care** | NS-302: roles (observation, candidate, commitment), read from what's already there (kind, state, sprint, initiative) and not a new column to maintain |
| 2.3 Health and Goodhart | **Agree** | NS-303: the profile is primary; the scalar is a labelled local indicator. NS-305: cold judges advisory |
| 2.4 Ranking hides judgement | **Agree** | NS-304: signals with sources and expiry, `--without`, and correlated nominations counted once |
| 2.5 One `--apply` for everything | **Agree** | The modes live in the registry (NS-295). `--apply` stays as a compatibility alias |
| 2.6 Activity over convergence | **Agree, and it's us** | NS-307 (the owner's): three active initiatives, a review age limit, an intake budget, a weekly retirement |
| 3.1 Effectively TypeScript-only | **Agree; begun today** | Pins read pytest, Go and RSpec (NS-288); CI works without Bun (NS-289). Still owed: install (NS-292), boundaries (NS-293), external trials (NS-310) |
| 3.2 Adapters as an unbounded layer | **Agree with the narrowing** | Providers are already typed (manifest schema 1), fail closed and are read back. The kit is the contract tests in `providers.test.ts`, published as such |
| 3.3 Status vocabulary | **Agree** | Part of NS-296. Since 2026-12-07 every verdict is holds, fails or unknown, and every observation ran, was reused (with why) or could not run (`evidence.ts`) |
| 3.4 Models before deterministic foundations | **Agree** | NS-305 now. Model features stay "experimental" in help until measured |
| 3.5 Tests validate contracts, not outcomes | **Agree** | The four tiers are already in the tree: core, adapters (`providers.test.ts`, `languages.test.ts`), journeys (`e2e/*`, cold), longitudinal (missing: NS-310) |
| 4 Separate packages now | **Not yet** | The layers boundary gives the same discipline without a migration. The baseline reached zero on 2026-12-07; extraction still waits for the registry (NS-295) and the envelope (NS-296), so the package boundary is drawn once |

## Maturity, for a repository adopting hs

A repository climbs only as far as it wants. Each rung pays for itself alone:

| Rung | What it adds | Cost to keep |
| --- | --- | --- |
| 0. Read | `hs stats` on an unconfigured repository: one true line in a minute | none |
| 1. Gate | `hs init --apply`, then `hs verify` first in CI | a `.haystack` |
| 2. Claims | pins under capabilities: the feature list checks itself | a pin per claim |
| 3. Numbers | ratchets and boundaries that only tighten | a baseline per number |
| 4. Workflow | register changes, plans, sprints, landing | the register's discipline |
| 5. Delegation | agents through needle, under grants and gates | trust earned at 1–4 |

The default help is rungs 0–3. Rungs 4 and 5 come later.

## Maturity, for Haystack itself

| Phase | Work | Exit |
| --- | --- | --- |
| **0. Stop growing** (this cycle) | Done today: the freeze, the default help as one journey, layers marked, notes triaged, the queue cleared, CI, the ratchet tightened. NS-307's constraints are `hs doctor` warnings (2026-12-07): `[doctor] initiatives = 3`, `review_days = 2`, `open_budget = 120`. Remaining: NS-305 (advisory judges), NS-290 (drifted baselines) | The default help is one journey of eight commands ✓. Open items fall cycle over cycle |
| **1. The waist** | NS-295 the registry, NS-296 the envelope, NS-297 state and `--pure`, NS-308 narrowing `execute.ts` | One command gives the same result through CLI, MCP, steward and worker. The layers baseline is at zero |
| **2. Honest evidence** | NS-298 caching, NS-299 checks without a shell, NS-300 proof strength, NS-301 authority, NS-302 roles, NS-303 the health profile, NS-304 plan signals | Every verdict says its sources, revision, freshness and why any reuse was allowed |
| **3. Portability** | NS-292 a binary, NS-293 Python boundaries, NS-291 Makefile wiring, NS-311 provider pins in CI, NS-310 external trials | Two outside maintainers keep `hs verify` after the trial without our help, one of them not on TypeScript |
| **4. The practice, over time** | NS-306 maintenance measures and offboarding; four to eight weeks of use | Haystack saves more than it costs, by the measures, in an outside repository |
| **5. Higher automation, again** | The held items: evolution, the warden on a schedule, clusters, model-judged gates | Each is a consumer of the core, never a part of it |

## What we will not do now

- Extract packages before the layers baseline reaches zero.
- Add personalities, ceremonies, languages or product names (the freeze).
- Let a model's judgement gate a release or move the health score.
- Claim "works with any repository" before phase 3's exit.

## The sentence to keep

From the review, and we agree: preserve repository-owned authority,
evidence-backed verdicts, and named, bounded capabilities. Everything else is a
replaceable interpretation of those three.
