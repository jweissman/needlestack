# What one silver answer promises

_Implementation review for the Haystack lead · 23 December 2026 · checkout `05327f5c` · proposed follow-up to the [medallion review](2026-12-23-medallion-pipeline-review.md)_

## The first milestone is agreement on the same evidence

Before moving an everyday command to SQLite, require three implementations to agree on one named report: incremental silver, freshly rebuilt silver, and a fast reader, if one exists. Give them the same retained inputs, worktree, selected provider results, clock and report definition. Compare the result **and the evidence it claims to cover**. Then advance one input and require a newly opened read to see the change. A read already in progress must still be explainable from the inputs it selected.

There are two independent obligations here. **Rebuild equivalence** asks whether ingestion computed the right relations. **Read consistency** asks whether one answer used one version of those relations. A database transaction during ingestion addresses neither obligation by itself. At this checkout I reproduced counterexamples to both in disposable Git repositories.

## Four experiments and the change each warrants

| Experiment | Observed at the normal implementation boundary | Architectural consequence |
| --- | --- | --- |
| Replace a readings log with an equal-length file. Keep a first record longer than 256 bytes unchanged. Change only a second reading named `target` from 1 to 2. Call `warehouse(root)` after each step, then move aside the fixture DB and rebuild. | Initial query returned **1**, incremental refresh returned **1**, clean rebuild returned **2**. The cursor compares length and a prefix of at most 256 bytes. The replacement was an atomic rename, a detectable change of file identity. | The cursor is an optimization that can currently decide truth. Track file identity and supported writer operations. On a replacement, replay that source transactionally. For in-place corrections, use a writer generation, immutable segments, or revalidate the affected content. A larger sampled prefix only moves the counterexample. |
| Give `askedAll` two copies of `select count(*) as n from receipt`. Use a second SQLite connection to commit one fixture receipt after the first result and before the second query is opened. | The single batch returned **0, 1**. A test hook supplied the interleaving deterministically. The production helper opens a separate connection per answer. CI rows and their caveats also use separate reads. | Give the batch one reader with an established history snapshot. Materialize required current inputs once and use the same reader for rows and diagnostics. Under locking modes where the writer must wait, either serialize publication or let it commit after the reader closes. Test that the *next* batch sees the new row. |
| In a fresh repository ask `select 'ci_run' as label` through `askedAll` with a sealed read context. | It returned the constant, created the previously absent warehouse file, and added “no CI runs are mirrored here: hs facts refresh github.” The query never referenced a CI relation. | SQL text search is deciding both data loading and the meaning of coverage. Declare dependencies for shipped reports. For human ad hoc SQL, resolve relations using SQLite's actual interpretation or a catalog-backed SQL planner. Test literals, aliases, comments and common-table expressions. A constant query requires zero source coverage. |
| Parse a JUnit file suite containing a failed case timed at 6 s. Try the suite duration absent, explicitly zero, and explicitly 5.001 s. | The parser returned file durations **0, 0, 5001 ms**. The case retained **6000 ms** in all three. Missing suite duration is converted to zero before the fallback to case timings. | Bronze must preserve presence, units and timing method. Silver should expose measured file elapsed time and summed case time separately. The gold cost predicate specifies which it accepts. Legacy rows with ambiguous zero retain unknown provenance. |

These probes exercised [warehouse ingestion](../../apps/haystack/src/warehouse.ts), [batched questions](../../apps/haystack/src/asking.ts), [query connections and caveats](../../apps/haystack/src/fact-reports.ts), and the [JUnit parser](../../apps/haystack/src/mirror.ts). The first used a controlled source replacement. The second used a controlled direct writer to the fixture DB. They establish reachable behavior of the functions, with no estimate of how often either interleaving occurs in adopter use.

## Give one answer a scope that can be implemented

A read scope can be a small request-local value. The first implementation only needs fields its report uses.

| Part of the scope | Meaning | What changes it |
| --- | --- | --- |
| History publication | Committed projection selected when the read starts, plus the source positions used to build it | An ingested change, correction, or coverage update |
| Current-state selection | Worktree identity, dirty input identity, required local relations, and each provider result’s accepted/provisional/unavailable basis | A relevant local edit, a newly selected observation, or a changed selection policy |
| Evaluation time | One instant for relative filters, report age and the meaning of “latest” | A new request or an explicit clock in a replay |
| Report definition | Report identity and version, repository overrides, normalized parameters and declared dependencies | A changed predicate, dependency, result schema or parameter |

The history-only nightly report needs no worktree snapshot. Adding a panel for “pins affected **now**” introduces a worktree dependency for that panel. Its selection must travel with it. An edit to today's atlas can change the panel while the three recorded CI outcomes remain valid. This gives the cache an exact invalidation test and keeps historical and current evidence distinguishable in one view.

Start with the existing history DB and connection-local current tables. Refresh to the chosen source positions, open a reader, establish its snapshot, fill its required temporary relations once, and execute the entire report plan on it. A read transaction stabilizes SQLite. It cannot freeze Git files and provider records while those are copied. For mutable inputs, capture immutable versions where available, otherwise validate their identities around collection and retry a changed capture or return its explicit coverage limit. Bound retries so a busy worktree cannot hang a read. A mixed report may deliberately join CI observed yesterday to pins selected today. Answering “which pins existed at that SHA?” requires a different current-state selection or historical membership data.

Support **repeatable execution during a request** first. Promising exact replay months later also requires retaining the selected input versions, scope and report definition. A hash of a vanished dirty file cannot restore its contents. State the retention window before making that stronger promise.

## Give the nightly report an evidence model

A generic `test(file, duration, failed)` row cannot express the adopter’s question. The minimum useful relations and their keys are:

| Relation | Grain and facts to preserve |
| --- | --- |
| Run | One workflow execution, identified by repository and run ID, with exact workflow path, event, branch, SHA and event time |
| Attempt | One attempt of that run, identified by run ID and attempt number, with completion and observation times |
| Test observation | One reported file or case from a specific artifact and producer, with attempt association, result, elapsed value, unit and timing method. Keep uncertain associations explicit |
| Collection coverage | One poll of a defined source scope, including bounds requested, whether listing completed, any retention or pagination limit, and report availability per selected attempt |
| Current proof membership | One edge between a pin and a proof in a selected checkout. Preserve the join key and whether the link was authored or inferred |

A successful poll which finds zero new runs is still a bronze observation. The current mirror records newly seen attempts, and the report caveat derives “last refreshed” from their maximum observation time. A poll on Tuesday that confirms Monday’s results can improve freshness without adding a single result row. Keep the poll's scope and completion alongside its observations. Then a cache can retain the matched file IDs while updating coverage and freshness. [Refresh implementation](../../apps/haystack/src/mirror.ts) · [CI caveats](../../apps/haystack/src/fact-reports.ts)

Evaluate the report in this order:

1. Select the three distinct scheduled run IDs for the requested workflow, branch, and observation cutoff. Select the appropriate completed attempt for each run. Freeze those IDs before looking for tests.
2. For each file and selected attempt, establish two separate facts: whether that file failed, and whether its measured cost exceeded 5,000 ms. A failed case establishes failure even if elapsed time is unknown. A red job alone establishes no particular file’s failure.
3. Use three-valued conjunction. A known green or a trustworthy duration at or below the threshold excludes the file. Three known slow reds confirm it. Otherwise mark it indeterminate. If a whole artifact is unavailable, some candidate file IDs are themselves unknowable. Return a cohort-level coverage gap alongside any per-file results.
4. Return a stable file identity, the selected attempt IDs, and the supporting durations and statuses. Project that relation for the human view. Resolve affected pins in a second named question with explicit current-state scope.

**Example.** A file has red results at 6.2 s and 7.1 s. Its third run is red and reports no suite duration, with 6 s of summed cases. Under the proposed *file elapsed* policy this file is **known red in all three** and **indeterminate on cost**. An operator investigating failures can use the first fact immediately. A view listing confirmed slow reds must retain the second as a coverage limit. If the operator explicitly asks for case-time cost, expose that as a different measure. This is the point at which the medallion split pays off: both views reuse the same observed evidence.

## Define the boundary by what the caller is allowed to do

Implement the first slice with three narrow interfaces. Names here describe roles, not proposed CLI verbs.

- A **projector** consumes a bounded set of retained observations and publishes relations plus coverage in one transaction. The loader can inspect source files. A query cannot ask the projector to run a provider.
- A **report reader** accepts a named plan, parameters and scope. It owns one snapshot and returns typed rows, structured coverage and evidence references. The same reader runs the supporting scope query, including for an empty result.
- A **view** binds parameters, projects report fields, and renders sections. Test the real view with a fixture reader and raw source access unavailable. A view can explain a ranking if the named report exposes the ranking inputs. A view invoking an act must request that act explicitly through dispatch.

For the first composition, use the nightly result's file IDs as input to the existing proof relation. Preserve two semantics: a file ID alone is sufficient to ask “which pins reference this path now?” and insufficient to carry the report’s completeness claim. In-process composition should pass the result scope and coverage along with the relation. Unix `--ids` output is deliberately a lossy projection. A downstream consumer needing provenance uses structured output. This lets a short pipeline stay convenient without teaching a gold view that an empty pipe proves the repository is healthy.

## Sequence I would fund

| Change | Exit test | Decision unlocked |
| --- | --- | --- |
| 1. Make incremental ingestion equivalent to a clean rebuild for the supported source lifecycle | Append, truncate, replace with equal-length retained prefix, rotate and rebuild all produce the same public rows. Interrupt a replacement and retry. | Silver can serve as reference for these sources. |
| 2. Pin a batched read and declare report dependencies | Two identical counts agree across the injected writer. A subsequent batch sees the commit. A constant query has no CI caveat. Report rows and diagnostics cite the same selected cohort. | A cache or second renderer has a stable answer to compare against. |
| 3. Preserve timing basis and collection coverage | The three JUnit probes remain distinguishable. A poll with no new runs advances coverage for its declared scope. A skipped or incomplete poll never does. | The nightly report can make an honest claim about cost and recency. |
| 4. Run the report via SQLite, one porcelain view, and a captured fast path | At the same scope all three agree on confirmed rows, indeterminate files and blind runs. Change one CI observation with HEAD fixed, then edit one pin with CI fixed. Only dependent answers change. | The lead can decide whether persisting current relations pays for itself. |

Steps 1 and 3 can proceed independently. Step 2 supplies the shared reader needed by step 4. A general-purpose view language can wait until a second view needs the same composition. The immediate deliverable is smaller and more consequential: one report for which Haystack can say exactly **what it knew, which observations it used, and why another execution should agree**.
