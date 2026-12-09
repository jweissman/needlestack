# Haystack and the gists: what we kept, what we added, what we owe

> Historical review: the "owed" list was taken up by NS-208, NS-210, NS-250 and NS-296, and by docs/decisions/2026-12-04-retro-and-the-waist.md. What remains unfiled: docs/design/2026-12-09-ideas-the-register-lost.md.

_Status: review, 2026-12-03. A check of today's Haystack against its origin: the
three Haystack gists (1/3 the single-file control plane, 2/3 the medallion
design, 3/3 proof, ratchet and CI integration), written for Kyrie._

## Kept: the core is intact

| The gists said | Today |
| --- | --- |
| "Markdown is the database, git is its history", and the existing runners stay the authority on whether a proof holds | The register and atlas are Markdown and history comes from git. Pins name tests, and the test runner decides. |
| "A feature scenario is the join between an issue and its proof" | A **pin**: `- pin: CLAIM → FILE › TEST` under a capability in the atlas. The atlas may be authored, or projected from feature items with hashtags (as in Kyrie). |
| **Bronze, silver, gold.** "Every verdict cites its silver facts and bronze sources. Never becomes another authority." | The same discipline. `hs verify` and `hs health` cite rows and files, and nothing derived is written back. The three layers are not named in the code (see "Owed"). |
| `verify` as "one of CI's first gates", quasi-static and cheap | `hs verify`: register, pins, ratchets and now boundaries, in well under a test run. |
| Ratchets as "first-class bronze evidence": baseline, direction, current reading | `[ratchet.*]` with baselines, `--update` that only tightens, and existence tests at zero. **Boundaries** add a ratchet over a set. |
| Mutations are dry runs unless `--apply`; duplicate ids are refused | `hs register add|set` show a patch and write it only with `--apply`. |
| "Haystack should remain extractable": policy is data | `.haystack` holds the register's words, states, kinds, gates, streams and boundaries. `hs init` reads a repository that has none (examples/kestrel). |
| A small MCP: query, get, mutate, validate, report, gate | `hs mcp` and needle's MCP, under grants. |

## Added since, and why

| Added | Why |
| --- | --- |
| **Health** (defects, features, debt) | The gists' "project-health dimensions", made one glanceable meter; debt became a facet of the register. |
| **Boundaries** | The commonest ratchet in practice, promoted to a concept: the architecture as a check. |
| **Streams, sprints, kanban, doctor, guru, tutor** | Ceremony over the same files. Each is a view (gold), never a store. Sprint files are Markdown that a person edits. |
| **needle** (the operator) and **pals** (company) | Outside Haystack by design. Haystack knows, needle acts, pals talk. |

Have we gone too far? The register, pins, ratchets and gates are still the
centre, and everything added reads them. The risk is surface: the README and
`hs` help had stopped explaining those ideas. As of today they lead with them
(`hs ideas`, the README's "ideas" and "rungs").

## Owed: in the gists, not yet here

1. ~~Dynamic truth~~ **paid, same day:** `hs validate ITEM|capability|aspect|all`
   runs the proofs those pins claim, and records the results the next verify
   reads. The integration gist's other two readers came with it: literal
   `it.each` tables and `test/quarantine.json`. So did its integration itself:
   - `hs init --apply` puts `hs verify` first in the fast check, and adds the CI
     job;
   - `hs baselines` reads every held number already checked in.
2. **Kinds of pin** (NS-210). The gists name the questions pins ask: presence,
   absence and restraint, causality, contrast, continuity, parity, invariants,
   budgets, and **editorial acceptance**. A pin could carry its kind
   (`- pin[causality]: …`). The atlas could then show which capabilities have
   only shallow presence pins, which is one of the gists' server questions.
3. **Human acceptance as its own dimension.** "Not read" is a truthful value,
   "never a number manufactured from mechanical evidence". The health meter has
   no such row yet. It should: an `acceptance` facet counting capabilities a
   person has signed off, with "not read" shown as such.
4. **A warm, indexed `haystack serve`** that parses once and invalidates by
   dependency. It would also answer *questions*: what blocks release, which
   proof retires most risk, the cheapest test plan for a diff (NS-211), and
   which tests prove several issues. Today every command parses from scratch,
   which is fine at this size.
5. **Reports as small composable queries.** This is where the [hs script
   language](2026-12-03-hs-script-and-needle-lang.md) comes in: a gist question
   such as "which open items have no owner, no recent evidence, or no executable
   path" becomes one filter over objects, not a new command.
6. **The layers named in code.** The gists had `bronze()`, `silver()` and
   `gold()`. Here the layers are a convention, and a hard one to see. A small
   refactor, `facts(root)` returning silver once for every view, would also be
   the warm server's core.

NS-250 to NS-252 record items 3, 5 and 6; NS-208, NS-210 and NS-211 already
hold the rest.
