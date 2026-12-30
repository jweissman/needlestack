# Formal properties of Haystack

Research report · 29 December 2026 · examined at `d6a608c4`

**An answer about the repository is only as strong as the evidence that applies to it.**
Haystack already knows much of what it needs to enforce that rule. The query layer can lose
three distinctions on the way to an answer. Which object was judged? Which observations
still apply? How much of the relevant population was visible?

The most consequential example is a claim with two proofs. Suppose A failed and B passed.
Today a search for `pin (holds = 0 and spec = B)` can find that claim, and grouping the
pin rows by verdict counts two failures. There is one failed claim, one failed proof and
one passing proof. A maintainer deciding what to rerun needs all three facts.

I recommend keeping the small selector language and making the meaning of its fields,
relations and evidence explicit. Start with claim and proof identity, then make negative
answers safe to interpret. The remaining changes can ship independently.

This is a proposal. The [ontology](../ontology.md) and decision records govern existing
behavior. Examples marked *proposed* describe possible additions. The report makes no
change to gates, stored selectors or the published read contract.

## 1. A model of a repository question

Let H = (D, W, E, P). These are logical roles. One file can contribute to several.

| Part | Meaning | Examples |
| --- | --- | --- |
| D | Declarations of intent and identity | Register items, atlas claims, proof bindings |
| W | Repository state under examination | Checkout, working files, selected base |
| E | Recorded observations | Test endings, input records, provider runs, readings |
| P | Rules for drawing conclusions or permitting acts | Gate requirements, comparison directions, admissible evidence |

For a question q evaluated at a fixed time t, use the following model.

```text
F = observe(H, t)
answer(q, F) = (result, basis, coverage)
```

The **basis** identifies the checkout and observations used, including their times and
acceptance status. **Coverage** describes which relevant sources or records could be
missing. A complete list of tests can still contain an unknown outcome. A partial list
can contain a perfectly well established failure.

This extends the [existing coverage machinery](../../apps/haystack/src/current.ts).
In the [three-layer design](../decisions/2026-12-22-questions-and-commands.md), silver
determines what applies, gold answers a question, and porcelain renders it. Reading a
question must neither run a provider nor promote an observation. Repeating it with the
same facts, policy and clock should give the same membership and verdicts.

### Evidence and policy

Write E, W ⊢ₚ c for “the available evidence justifies claim c under policy P”.
Represent a judgment by its subject, verdict (holds, fails or unknown), basis and reasons.
For a named test, keep existence, enabled status, execution outcome and applicability
separate. An enabled declaration may suffice for a quasi-static check. A policy requiring
a current pass needs execution evidence. A provider attestation has its own source.

A sufficient rule for reusing a recorded pass via a complete input record is

```text
same test and execution context
and complete input record
and every recorded dependency has the same observed value in W
    ⇒ the pass remains applicable under that dependency model
```

The value of a glob includes its membership. Adding a matching file can matter even
when every previously read file is unchanged. The rule assumes all relevant inputs
were captured. An incomplete record requires a separate conservative rule. A stale
pass supplies no current pass and by itself establishes no failure.

### Checks as judgments

| Construct | Formal property | Consequence |
| --- | --- | --- |
| Measure | A partial observation m(H) with a unit and time | No reading differs from zero. A measure alone has no verdict. |
| Ratchet | Current value x is admissible when x ≼ baseline b in the configured direction | An update to b′ must satisfy b′ ≼ b. |
| Boundary | Current forbidden edges V must satisfy V ⊆ B for the adopted set B | Trading one forbidden edge for another fails even at equal counts. Cycle and knot rules still apply. |
| Pin | A claim is judged under the evidence policy for its required proofs | One failed required proof can defeat a claim without implicating its siblings. |
| Gate | Every requirement must be satisfied on the gate's own snapshot | A requirement lacking required evidence cannot authorize passage. Preserve the reason. |

These forms suggest a common explanation format. They do not imply a common numerical
score. [Readiness](../../apps/haystack/src/readiness-reports.ts), for example, is an
ordered classification over work, defects and pin judgments.

## 2. The selector calculus

A selector is a predicate on a row of a particular relation. A declared step R from X
to Y introduces an existential quantifier. For x in X,

```text
x satisfies R(φ)   iff   some y in Y has R(x,y) and y satisfies φ
x satisfies not φ iff   x does not satisfy φ on the visible rows
```

The [step compiler](../../apps/haystack/src/table-sql.ts) implements this with membership
tests over [declared links](../../apps/haystack/src/fact-tables.ts). A step filters the
outer rows. Multiple witnesses do not multiply them.

| Selector on items | Witness required |
| --- | --- |
| `pin.holds = 0 and pin.asks = limit` | A failing pin row and a limit row, possibly different |
| `pin (holds = 0 and asks = limit)` | One row satisfying both predicates |
| `not pin (holds = 0)` | No visible failing row |
| `pin.spec.state = failed` | A related pin row leading to a spec file in the failed state |

Two useful laws follow. R(A or B) equals R(A) or R(B). R(A and B) implies
R(A) and R(B), but the converse fails. Preserve both laws in any optimizer and keep
the [existing witness tests](../../apps/haystack/src/steps.test.ts). The second law
only guarantees the same **row**. The schema determines what that row represents.

## 3. Findings and mitigations

### 3.1 Claim verdicts appear on proof rows

**Observed.** [Pin checking](../../apps/haystack/src/pins.ts) tracks failed proofs and
produces a claim verdict. [Current table construction](../../apps/haystack/src/current.ts)
looks up that verdict by capability and pin id for every proof. The first fault can
therefore appear next to an innocent test. The readiness report already groups rows
by claim before counting them. Generic `--by` counts rows.

**Mitigation.** Publish two logical views. Give `claim` the key (capability, id) and
`proof` the key (capability, claim id, spec, test) for named tests. Preserve an explicit
proof kind and stable identity for command proofs. Produce per-proof judgments during
checking, then aggregate once per claim. For a nonempty conjunction, any failure wins,
all known passes suffice, otherwise the verdict is unknown. Treat missing bindings as
a declaration fault. Keep provider-only claim attestations at claim level unless the
provider supplies proof outcomes. Keep the existing `pin` view for compatibility.

**Acceptance.** With A failed and B passed, count one failed claim and one failed proof.
The proposed `claim (holds = 0 and proof.spec = B)` matches and
`claim.proof (holds = 0 and spec = B)` does not. B carries no fault from A. A shared
test bound to two claims retains both bindings. A provider's claim-only verdict cannot
manufacture two passing executions.

### 3.2 Negative answers conflate absence and uncertainty

**Observed.** Both evaluators deliberately treat missing as unequal to every value.
The SQL compiler turns a null comparison into false before applying negation. Running
the actual compiler over synthetic rows gave these results.

| Visible pin verdicts | `not pin (holds = 0)` | `pin (holds != 0)` | `pin (holds = 1)` |
| --- | --- | --- | --- |
| No rows | yes | no | no |
| Unknown only | yes | yes | no |
| Holding only | yes | yes | yes |
| Failing only | no | no | no |
| Holding and failing | no | yes | yes |

The last row follows from the existential rule. Even a known pass proves only that
one witness passed. Adding a newly visible failure can revoke a negative answer.

**Mitigation.** Preserve two-valued filtering over visible rows. Add explicit
`is known`, `is unknown` and relation existence tests (proposed). For assurance,
define a named report first. Require a nonempty claim set, complete relevant coverage
and positive evidence for every required claim. A definite counterexample defeats
assurance even with partial coverage. Otherwise incomplete coverage or an unresolved
verdict makes assurance unknown. Report a known empty set as unpinned. If universal
syntax is added later, document that “every” alone succeeds on an empty set.

**Acceptance.** Exercise every row above with complete and partial coverage. Removing
a provider must never turn an unresolved assurance question into a pass. A missing
unrelated source must leave the answer unchanged. Retain the old filter results.

### 3.3 Equality can select the wrong object

**Observed.** Both [memory](../../packages/lang/src/select.ts) and
[SQL](../../packages/lang/src/select-sql.ts) accept `what = b` for the prose value
`a/b`. Lowercasing, removing a leading hash and matching a path tail apply broadly.
The tail rule is asymmetric. Two different paths can match the same basename, so a
literal copied from output can select more than its intended object.

**Mitigation.** Extend the column catalog with a semantic type, nullability and
cardinality. Resolve aliases and type-check the parsed tree once before either backend.
Give identities exact equality under their declared canonicalization. Give paths exact
repository-relative equality and a separate basename operation. Restrict hash removal
to tags. Define set membership explicitly and reject ordering on sets in both backends.
Keep convenient spelling for priorities and ordinary text search.

**Acceptance.** Round-trip each declared key through a lookup, including composite keys.
Use `a/b`, `c/b`, `b`, case variants and leading hashes. Exact lookup selects just
the intended identity. Explicit basename search finds all three paths. Prose ending
in `/b` does not equal `b` under the typed rules.

### 3.4 The two evaluators disagree

**Observed.** With identical input strings, the current evaluators return different
answers. The [parity suite](../../packages/lang/src/select-sql.test.ts) also excludes
ordered comparisons on several text fields. JavaScript uses locale-sensitive ordering
and SQLite uses its default binary ordering.

| Value | Predicate | Memory | SQL | Cause |
| --- | --- | --- | --- | --- |
| Éclair | `what ~ éclair` | true | false | Different Unicode lowercase behavior |
| 1e2 | `what > 20` | true | false | JavaScript accepts exponent notation, SQL's decimal recognizer excludes it |

**Mitigation.** Specify one normalization operation for searchable text, for example
NFC followed by locale-independent Unicode lowercase and NFC again. Supply it to
SQLite through precomputed search columns or a registered function. Order normalized
text by UTF-8 bytes in both evaluators. Parse numbers with one finite decimal grammar
only for numeric fields. Reject malformed numeric literals and define priorities by
their declared rank. Keep missing, empty and zero distinct.

**Acceptance.** For every shared predicate, compare selected ids on the same typed
rows, with an independent expected answer. Include composed and decomposed accents,
punctuation, empty values, missing values, decimal boundaries, priorities, sets and
nested negation. Require matching rejection for invalid comparisons. Under the
proposed text rules the first example matches and the second does not. Measure query
latency before choosing a normalization implementation.

### 3.5 Time equality and ordering disagree

**Observed.** For `at = 2026-12-01T17:00:00Z` as stored input, both
`at = 2026-12-01` and `at > 2026-12-01` match. Equality with
`2026-12-01T12:00:00-05:00`, the same instant, fails. Day equality uses SQLite
`date()`, ordering uses `datetime()`, and full timestamp equality compares text.
A field's spelling currently determines whether ordering treats it as a time.

**Mitigation.** Mark temporal fields in the schema. Parse instants to one UTC
representation with explicit precision. Resolve relative ages against a single bound
clock per question. Define a date literal as a UTC interval [start, end), where end
is midnight the next day. Use the same rules for `in` and equality.

| Comparison with day D | Predicate on known instant t |
| --- | --- |
| = | start ≤ t < end |
| < | t < start |
| ≤ | t < end |
| > | t ≥ end |
| ≥ | t ≥ start |

**Acceptance.** Test both midnights, the last supported fraction before midnight,
offset-equivalent instants and invalid dates. Exactly one of less, equal or greater
holds for each valid pair. Freeze the clock and check repeated `-7d` comparisons.
Reject unsupported literal forms consistently instead of silently matching nothing.

### 3.6 A historical witness can look current

**Risk.** The path `pin.spec.test_file` joins current proof bindings to historical CI
files by path. A slow run from another branch can witness an existential query. A
passing file can also omit a renamed or skipped test. Neither observation establishes
a current named-test pass. The [change assessment decision](../decisions/2026-12-25-one-change-one-answer.md)
already distinguishes these questions.

**Mitigation.** Keep the historical relationship. Expose separate named views for
latest observations in a stated scope and observations applicable to the current
inputs. Specify branch, workflow, identity, event time and a deterministic tie-breaker
for “latest”. Select the latest row before filtering its outcome. Compute applicability
once in silver with the existing proof rules. Return the reason when evidence is
stale or incomplete. Keep required, selected and executed specs separate in gold.

**Acceptance.** Use an older slow run, a newer fast run and a newer run on a different
branch. “Ever slow” succeeds and “latest on this branch slow” fails. A docs-only edit
outside all inputs preserves the pass. An edited dependency or new glob member
invalidates reuse. A skipped named test gains no dynamic pass from a green file.
A budget that omits a required spec leaves it visibly outstanding.

### 3.7 A visible observation can be mistaken for an accepted one

**Risk.** A provider can produce a whole result while an unrelated requirement
prevents verification. The [provider read decision](../decisions/2026-12-29-reads-show-the-newest-whole-run.md)
allows that result to be read. Reusing it as an accepted result would change the
meaning of verification. Dropping its basis during grouping can conceal that distinction.

**Mitigation.** Carry source, run identity, revision, time, completeness and acceptance
through projection, joins and aggregation in the answer metadata. Union the relevant
source dependencies of each step, including sources consulted for an empty result.
Preserve the existing preference for an accepted result at the checkout over a newer
run at another commit. Gates obtain their own snapshot. Keep explanations compact by
referencing a shared basis record from judgments and exposing details on demand.

**Acceptance.** With an accepted run followed by a newer whole unaccepted run at the
same revision, a grouped read reports the newer basis and leaves acceptance untouched.
A truncated run supplies no rows. Test the cross-commit exception separately. A read
starts no provider. A failed requirement can be traced to its subject, rule and
supporting observation or missing evidence without parsing a rendered sentence.

## 4. Reproduction and rollout

From the repository root, run the existing suites with
`bun test packages/lang/src/select-sql.test.ts apps/haystack/src/steps.test.ts`.
The following independent probe exercises the current compiler without a checkout
database or external services. The table in §3.4 and the results in §3.5 are the
observed baseline, not the desired behavior after migration.

```sh
bun -e '
import { Database } from "bun:sqlite";
import { selector } from "./packages/lang/src/select.ts";
import { selectorSql } from "./packages/lang/src/select-sql.ts";
const db = new Database(":memory:");
const instant = "2026-12-01T17:00:00Z";
for (const [value, q] of [
  ["a/b", "what = b"],
  ["Éclair", "what ~ éclair"],
  ["1e2", "what > 20"],
  [instant, "at = 2026-12-01"],
  [instant, "at > 2026-12-01"],
  [instant, "at = 2026-12-01T12:00:00-05:00"]
]) {
  const field = q.split(" ")[0];
  const sql = selectorSql(q, { names: [field] });
  const row = db.query("select " + sql + " as hit from (select ? as " + field + ")").get(value);
  console.log(q, field === "what" ? selector(q)(() => value) : "SQL only", row.hit);
}
db.close();'
```

1. **Freeze the examples.** Add hand-written expected rows to the selector, step,
   pin and provider fixtures. Keep regression cases for current behavior separate
   from proposed contract tests. Agreement between two backends alone cannot detect
   a shared mistake.
2. **Add views and assurance reports first.** Retain existing table names, row counts
   and JSON shapes. Compare the new claim totals against readiness and inspect every
   discrepancy. Publish the grain and coverage of each view alongside its key.
3. **Introduce typed comparison under an explicit language version.** Evaluate saved
   streams, epics and gate selectors both ways on identical facts. Report changed ids,
   invalid expressions and suggested rewrites before migration. Existing selectors
   keep their old interpretation until deliberately migrated.
4. **Validate cost and compatibility.** Run the repository gates and compare the
   [everyday questions](2026-12-29-the-long-goal.md) on identical inputs. Include cold
   and warm reads. Verify that a query for names alone still avoids proof evaluation.
   Add universal syntax only if the named reports leave recurring questions unanswered.

The practical test is whether a maintainer can move from a failed requirement to the
specific proof that failed, see why its evidence applies, and tell what remains unknown.
That path should survive a change of query backend, output format or grouping.
