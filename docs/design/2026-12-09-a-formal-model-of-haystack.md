# A formal model of haystack

_Status: design review, 2026-12-09 (NS-385). Input, not a decision. It writes down what hs's entities are,
how they relate and change, and what must always hold. Then it checks that against
[the ontology](../ontology.md), the [providers contract](../haystack/providers.md), the
[kernel contract](../haystack/kernel.md) and the code at `ae8498e`. Findings marked **shown** were reproduced on a
fresh copy of `examples/orchard`. The others are read from the code at the cited lines._

## BLUF

1. **The integrity machinery only covers providers.** Census, accepted snapshot, attempted-then-accepted, summary
   digests, authored IDs and "configured means required" all apply to `provider:` sources. Markdown registers, atlas
   pins and ratchet baselines get none of it. **Consequence (shown):** in an ordinary repository, `git mv
   docs/register.md elsewhere.md` still passes `hs verify` (lint only warns). Deleting `ratchets/todos.json` also
   passes (the ratchet becomes `unbaselined`, which holds), and `--update` then re-adopts whatever the count is now.
   Deleting a `- pin:` line is never noticed. Kyrie is protected and orchard is not. **Simplification:** a Markdown
   file is the built-in provider. Every source gets the same identity census and the same acceptance.
2. **Absence is read as "fine" in five places.** These are: a missing baseline, a held value with no collector
   (`observed`), a missing Markdown source, a pin whose test has never run, and a `register:` rule over a register
   that could not be read. Each makes a verdict hold without anyone looking. That breaks the rule issue #9 wrote down
   for fail-fast ("skipped work must never make it pass") in places fail-fast never reaches. **Consequence:** a
   green gate does not mean what the ontology says. **Missing concept:** a *universe observation*. A verdict over a
   set (items, pins, held values) must cite evidence that the set was read in full, or it is `unknown`.
3. **A cause is decided by a default, not on purpose.** A typo in a gate (`pin:nosuch/*`, `ratchet:todoz`) is
   reported as cause `product` (shown). A test runner that left no report records the test as *failed*. Receipts
   turn `unknown` into `failed` while the kernel says `unknown`. **Consequence:** the NS-324 promise that "only
   'product' is a finding about the software" does not hold, and two implementations can disagree without either
   being wrong. **Fix:** an Outcome × Cause table defined once, with a `config` cause, and every projection of it
   (exit code, receipt status, CI tally, kernel answer) derived from that table.
4. **There are two taxonomies of state, and neither fits the code.** The medallion (bronze, silver, gold) says gold
   is never written back. `state.ts`'s six classes say readings are "history". In fact a passing gate writes
   *authority* (`acceptFacts`), and a pin's verdict reads "history" from any revision (`pins.ts:173`). **The model
   has five layers:** source, observation, fact, verdict, acceptance, plus cache and record beside them.
   Observations are keyed by revision and inputs. Acceptance has one rule. Three commands accept a snapshot today,
   each by a different criterion.
5. **"Ratchet" names three things, and the census is a fourth that has no name.** These are a numeric baseline, a
   set baseline that may only shrink (boundaries), a set baseline that may only grow (the provider census), and a
   fixed bound (`measure:NAME <= N`). **Simplification:** one *held value* record (kind number or set, direction,
   baseline location, slack, collector, freshness). The gists asked for exactly this. NS-333 (provider ratchets)
   would then be one more collector, not a new construct.
6. **`verify` is two programs, and the kernel runs the one porcelain doesn't.** With `[gate.verify]` configured,
   `hs verify` runs the gate (rules `lint`, `pins`…). The kernel's `verify` op always runs the intrinsic (rules
   `register`, `pins`…). **Consequence for NS-384:** the spec's most important operation has no single meaning.
   Define verify as the verify gate everywhere.

## 1. The model

### Layers

| Layer | What it is | Where it lives | Written by | Today's name |
| --- | --- | --- | --- | --- |
| **source** | What people (and hs, by an explicit verb) wrote: register rows, atlas, `.haystack`, baselines, census, notes, sprint files, test files | the repository, in git | people; hs only through `--apply`, `--update`, or a landing commit | bronze |
| **observation** | One thing seen at one revision: a test run, a command's number, a provider's manifest, lint's counts | `<git-dir>/haystack`: `readings.ndjson`, `providers/*.attempt.json`, `evidence/` | hs, by running a declared command | "history", "evidence", sometimes "bronze" |
| **fact** | Sources normalised and joined: items, the atlas, the pin relation, faults | memory (`Facts`, `facts.ts:23`) | derivation only | silver |
| **verdict** | A rule judged over facts and observations: holds, fails, unknown, with causes | the envelope (`evidence.ts:63`) | derivation only | gold |
| **acceptance** | A certificate that a verdict passed over one snapshot, so read-only views may use it | `snapshot.json`, `providers/NAME.json` | a passing verdict | "authority" |
| cache | A memo of an observation, keyed by its command and inputs | `cache.json` | hs | cache |
| record | What happened, append-only: receipts, landings, trials | `receipts.ndjson`, `landings/` | hs | history |

The rule that matters: **verdicts read facts and observations, never records. Views read acceptances and records,
never sources that need running.**

### Entities

Signatures use `A → B` for a function of the snapshot, `A ⇀ B` for partial, `[A]` for a list and `{A}` for a set.

```text
Source      = Markdown(path, shape) | Provider(name)            -- identity: path or provider name
Row         = { source, line, section, cells }                  -- bronze, never rewritten when read (register.ts:89)
Item        = { id, what, kind, state ∈ State, pri, capability?, initiative?, needs:[Id], owner?, tags, source, line }
State       = open | active | held | closed                     -- the repository's own words map onto these (register.ts:12)
Role        = observation | candidate | commitment              -- derived, never stored (ontology, NS-302)
Capability  = { id, title, path:[Heading] }                     -- atlas leaf; identity: id
Pin         = { id, capability, claim, proofs:{Proof}, item? }  -- a claim bound to its proofs
Proof       = Test(file, name) | Command(cmd, inputs) | Vouched(provider)
HeldValue   = { name, kind ∈ {number, set}, direction, baseline: Source-location, slack?, collector?, inputs? }
                                                                 -- today: ratchet, held source, boundary, census
Measure     = { name, command, unit?, inputs? }                 -- a HeldValue with no direction or baseline
Gate        = { name, requires:[Requirement], mode ∈ {collect, fail-fast} }
Requirement = lint | pins | pin:Glob | ratchets | ratchet:Glob | boundaries | boundary:Name
            | measure:Name Op N | register:Rule | repo:Task | <rule a higher layer registers>
Task        = { name, command, permissions, inputs }            -- support task; capability repo:NAME
Provider    = { name, command?, patch?, inputs, census? }
Observation = { id, value, sources, revision, at, execution ∈ {ran, reused, error}, cause? }
Verdict     = { rule, outcome ∈ {holds, fails, unknown}, evidence:[Observation.id], explanation, causes? }
Snapshot    = { revision, provided, register:(Items, faults), atlas, providers, outputs }   -- Facts
Acceptance  = { revision, tool, config-digest, by, providers:[{name, input, id-set digests}] }
Receipt     = { run, capability, status ∈ {passed, failed, refused, cancelled, error}, revision, tool, outputs }
Lane, Landing = see lifecycles
```

### Relations and cardinalities

| Relation | Cardinality | Source of truth | Note |
| --- | --- | --- | --- |
| Item —belongs to→ Source | n:1 | the row's file and line | |
| Item —capability→ Capability | n:0..1 | the item's cell, resolved by `placer` with aliases (`atlas.ts:238`) | one place only (NS-271) |
| Item —needs→ Item | n:m, acyclic | the `needs` cell | lint enforces resolution and no cycle (`register.ts:385-405`) |
| Item —initiative→ Item(kind initiative) | n:0..1 | the cell | lint |
| Capability —under→ AtlasNode | n:1 | atlas Markdown, a provider's `path`, or a projection of feature items | three sources, one shape |
| Pin —on→ Capability | n:1 | the atlas line, or the provider's `capability` | a provided pin's capability must exist (`providers.ts:158`) |
| Pin —proved by→ Proof | 1:1..n | the pin line | **Proof —proves→ Pin is n:m**: two pins may name one test, and the reading belongs to the test (`pins.ts:165`) |
| Pin —names→ Item | n:0..1 | a trailing `(ID)` | |
| Pin —owned by→ Source | n:1 | atlas or one provider; a collision is a fault (`providers.ts:157`) | |
| Gate —requires→ Requirement | 1:n, ordered | `.haystack` | |
| Verdict —cites→ Observation | 1:0..n | the envelope | **0 is allowed today**: see I1 |
| Acceptance —certifies→ Snapshot | 1:1 | `snapshot.json` | providers only, see C5 |
| Landing —gated by→ GateRun | 1:1..n (bisect) | the landing record | |
| Landing —closes→ Item | 1:n | the landing commit | |

### Lifecycles

**An item.** Any state may move to any other through `hs register set` (a patch, applied with `--apply`). A landing
moves `open | active → closed`. hs adds no other transitions. Roles are a function of state plus context (a sprint,
an initiative, a `#committed` tag), so they have no lifecycle of their own.

```text
        set            set              land / set
open ─────────► active ─────────► closed ◄──────────── (any)
  ▲  ◄──────────  │  ◄──────────    │
  └── set ── held ◄┘                └── set (reopen) ──► open
```

What is missing: there is no guard on `→ closed`. NS-377 (close on proof) would add one: closing needs a holding pin,
or an explicit "closed without proof".

**A pin's verdict.** This is what the code computes (`pins.ts:175-191`), not what the ontology says:

```text
declared ──► file missing ─────────────────────────► fails
         ├─► language hs cannot read ──────────────► fails   (should be unknown: hs did not look)
         ├─► quarantined | disabled | no such test ─► fails
         └─► declared and enabled ─┬─ last reading of FILE›TEST, at ANY revision, is false ─► fails
                                   └─ otherwise (passed at any revision, or never run) ─────► holds
```

The model's version keeps three outcomes and three strengths (NS-300). These are *reference* (declared),
*run@rev* (passed at this revision or these inputs) and *vouched* (a provider). A pin required to be dynamic and
never run is `unknown`, with cause `stale` or `not-run`.

**A held value's baseline.** Today:

```text
none ──--update──► b₀ ──--update (improved)──► b₁ … ──► 0 (existence test)
  ▲                 │
  └── rm file ──────┘   (verdict: unbaselined = holds; the next --update writes today's value, however bad)
```

The model's version separates *never adopted* from *lost*. Once a baseline has been accepted or committed, its
absence is `unknown`, and only `--adopt` (a person's verb) may start it again.

**A provider snapshot.**

```text
          run (cache miss)            no fault, and the command's verdict passes
absent ──────────────────► attempted ───────────────────────────────────────► accepted@rev
                              │ fault                                             │ HEAD moves
                              ▼                                                   ▼
                        attempted(faulty) ── views keep showing ─────────────► stale (said, never hidden)
```

`attempted` is always written (`providers.ts:316`). `accepted` is replaced whole, and only without a fault
(`providers.ts:317-320`, `facts.ts:97-135`). Three commands can make the accepting move, each by a different test
(C6).

**A gate run.** Each requirement in declared order:

```text
pending ──► running ──► holds | fails | unknown
   │
   └── (fail-fast, an earlier requirement did not hold) ──► not-run (unknown, cause blocked, blockedBy)
gate := fails if any fails; else unknown if any unknown; else holds      (evidence.ts:72)
```

**A landing** (`land.ts`):

```text
lanes ──stack──► {stacked | conflict | empty | deferred}
stacked* ──gate──► passed ─────────────────────────────┐
              └──► failed ──bisect──► culprit(s) + good ┤
                                                        ▼
                     closing commit (register items → closed)   ◄── not gated (C10)
                                                        ▼
                     compare-and-swap ff of trunk ──► landed | gate-failed | nothing-to-land | dry-run
```

## 2. Invariants

Each invariant comes with where it is enforced, or a note that nothing enforces it.

| # | Invariant | Enforced | Gap |
| --- | --- | --- | --- |
| I1 | **A verdict cites the observations it read.** | `judge()` for pins, ratchets, boundaries, lint, measures (`evidence.ts:111-122`, `execute.ts:460-505`) | `register:` and `repo:` requirements cite none (`gate.ts:119-139`). Shown: `register: no open P0` has `"evidence":[]`. `RequirementResult.observations` is optional (`gate.ts:23`), so the type does not require it either |
| I2 | **Skipped or absent work never makes a verdict hold.** | fail-fast's not-run (`gate.ts:152-153`, `174`) | unbaselined holds (`execute.ts:324`, `446-453`). `observed` holds (`held.ts:79`). A missing Markdown source is a warning (`lint.ts:64-67`). A never-run pin holds (`pins.ts:189`). `register:` ignores `register.faults` (`gate.ts:120`), so a provider that gave no items makes `no open P0` true |
| I3 | **Unknown is not fails, and the cause is the true one.** | not-run observations (`evidence.ts:23-28`, `notRun`) | a requirement with no explicit outcome defaults to `fails`/`product` (`gate.ts:157`, `168`): typos, unknown requirements, a missing support task. `runAtlasPins` records `holds: false` for a test absent from the report, including when the runner produced no report (`pins.ts:274`) |
| I4 | **A census never shrinks without a person.** | `grownCensus` only adds (`providers.ts:365-374`). A lost ID is a fault (`providers.ts:357-359`) | deleting the census file makes every ID "added" (a notice) with no fault (`providers.ts:349-351`). The accepted snapshot holds the previous set digests (`facts.ts:122-124`), so hs could tell. There is no census at all for Markdown items, atlas capabilities or atlas pins |
| I5 | **A baseline never loosens through hs.** | `tightenRatchets` writes only improved or unbaselined (`execute.ts:416`) | delete, then `--update`, loosens it (shown: the deleted baseline reads `unbaselined … → 1` and verify passes) |
| I6 | **One snapshot per command.** | memo per context (`facts.ts:46-60`) | `factsOf(ctx, run)` with `run` builds a second, fresh snapshot in the same command (`execute.ts:248`). Kernel `verify` reads the working tree, not the session snapshot (documented in `kernel.md`, against its rule 3) |
| I7 | **Accepted ⇒ the one acceptance verdict passed over that very snapshot.** | `acceptFacts` refuses a snapshot with provider faults (`facts.ts:98`) | three acceptors with different tests: `verify` (no failures, `execute.ts:543`), **any** gate (`gate.ts:173`, even `requires = ["repo:test"]`), and `pins` (`execute.ts:684`, no lint). A snapshot whose register has lint errors can be accepted by the last two |
| I8 | **Read-only views run nothing.** | `readAtlas`/`lastProvided` (`facts.ts:156`), kernel `reuseOnly` (`providers.ts:266`) | none found |
| I9 | **An attempt never overwrites what was accepted.** | `providers.ts:316-320`; write aside, then rename (`facts.ts:129-134`) | the renames are atomic one file at a time, not as a set. A crash between them leaves `snapshot.json` describing results that are not on disk. That is rare and detectable (digests), but nothing detects it |
| I10 | **What lands is what was gated.** | bisect keeps `good` to gated sets (`land.ts:168`) | the closing commit is made after the gate and lands ungated (`land.ts:194-208`). It is monotone for `register:` rules. It is not monotone for a ratchet or measure over the register, or for a census |
| I11 | **An ID is authored, never derived from words, paths or lines.** | provider IDs (`providers.md` NS-318) | atlas pin IDs are `capability/slug(claim)` by default (`pin-syntax.ts:46`): rewording a claim makes a new pin |
| I12 | **An observation belongs to the revision (or inputs) it was taken at.** | provider cache keys include the revision (`providers.ts:265`). Readings carry `revision` (`measure.ts:15`) | `checkAtlasPins` takes the last reading of each test at any revision (`pins.ts:173`), and the observation then claims the current revision (`evidence.ts:138-147`) |
| I13 | **A cache hit means the same command over the same declared inputs.** | `inputsKey` (`measure.ts:30-42`) | the key leaves out hs's version and the environment: NS-298 is open. A check with no inputs always runs, which is safe |
| I14 | **hs writes sources only through an explicit verb.** | `--apply` for patches, `--update` for baselines and census, landing for closing | holds as far as read. `--update` writes without a dry run, which the 2026-12-07 decision allows ("one verb per effect") |

## 3. Contradictions and gaps

Each pairs the higher document with the code or the lower document. By [precedence](../index.md#precedence), code
that disagrees with the ontology is a defect, and a lower document that disagrees is stale.

- **C1. The default verify gate.** The ontology says `["lint", "pins", "ratchets"]` (`ontology.md:102`). The code
  says `["lint", "pins", "ratchets", "boundaries"]` (`gate.ts:10`), as the architecture review decided. The ontology
  is stale.
- **C2. "Holds dynamically when that test passed on its last run"** (`ontology.md:61`). The code holds a pin unless
  a recorded run *failed*, at any revision (`pins.ts:173`, `189`). A pin never run is indistinguishable from one
  that passed. That is the defect NS-300 describes, and the ontology's own sentence is not implemented.
- **C3. A ratchet's verdict is "held / improved / regressed"** (`ontology.md:15`). The code has six statuses
  (`execute.ts:295`, `held.ts:17`): `unbaselined` and `observed` both count as holding, and `error` is unknown.
  Two of the six make a gate pass with no comparison made.
- **C4. "Configured means required"** (`providers.md:53`, NS-316) is applied to providers only. A configured
  Markdown source that is missing is "a beginning, not a fault" (`lint.ts:64-67`). Shown: verify passes after the
  register is moved.
- **C5. What the accepted snapshot is.** `state.ts:28` says `snapshot.json` is "the accepted facts: providers,
  register, atlas". It holds only provider identities (`facts.ts:78-89`). A repository without providers never
  accepts anything (`facts.ts:98`). `providers/NAME.json` is the accepted result that views treat as truth, but it is
  classed `evidence` (`state.ts:30`).
- **C6. Gold is written back.** "Gold is never written back as truth" (`shape-of-the-tools.md:81`) and "never
  becomes another authority" (the gists). Yet a passing gate writes the `authority` class (`gate.ts:173`). The model
  in §1 resolves this: acceptance is its own layer, a certificate rather than a fact. But it needs one rule (I7), and
  today there are three.
- **C7. Readings are history, but verdicts read them.** `state.ts:34` classes `readings.ndjson` as history, and
  `shape-of-the-tools.md:76` calls readings bronze. `pins.ts:173` makes them an input to a verdict. So `verify
  --pure` and `verify` can disagree on the same tree, by design but without saying so.
- **C8. Identity.** "An ID never comes from … the claim's words" (`providers.md:118`). Atlas pins do exactly that
  (`pin-syntax.ts:46`). Readings for atlas pins are keyed by `FILE › TEST`, and readings for command pins by pin
  name, in one `kind: "pin"` namespace (`pins.ts:274`, `execute.ts:243`).
- **C9. Causes.** "Only 'product' is a finding about the software" (`evidence.ts:16-20`). Configuration errors get
  `product` by default (`gate.ts:157`, `168`). Shown: `pin:nosuch/*` and `ratchet:todoz` both report
  `"causes":["product"]`.
- **C10. "What lands is exactly what was last gated"** (`land.ts:168`). The closing commit (`land.ts:194-208`)
  is not.
- **C11. Two verifies.** `hs verify` runs the gate when `[gate.verify]` exists (`execute.ts:664`) and the intrinsic
  otherwise (`execute.ts:673`). Their verdict names differ (`lint` against `register`). The kernel always runs the
  intrinsic (`kernel.ts:285`), so for a repository with `[gate.verify]` the kernel's answer is not `hs verify`'s.
- **C12. Two outcome vocabularies.** The receipt's `failed` covers both `fails` and `unknown` (`execute.ts:678`),
  while the kernel answers `unknown` (`kernel.ts:288`). Nothing defines the mapping, so CI, stats and an hsr port
  are each free to choose.
- **Gap: the provider path and the native path have diverged.** NS-215 to NS-318 gave the provider path every
  integrity property, while the native path stayed as it was before Kyrie. Most of C3 to C8 are this one gap seen
  from different sides.

## 4. Missing ideas: candidate items

These are written like the register's rows, without IDs. The person who triages them decides which to file.

| Candidate (what) | Relates to |
| --- | --- |
| One census for every identity set: register items, atlas capabilities and atlas pins from Markdown get the provider's census, so a deleted pin line or vanished row fails verify by name until a person retires it | NS-316, NS-212, NS-377 |
| A configured Markdown register source that is missing is an error once it has ever been read (it is in HEAD's history or the accepted snapshot), and a warning only before its first commit | NS-316, C4 |
| A ratchet whose committed baseline is missing is unknown, not held; `--update` refuses to re-adopt it, and `--adopt` (a person's verb) says the baseline was lost | NS-209, I5 |
| Held values with no collector (`observed`) are shown beside the ratchets verdict, never counted inside it as holding | NS-333, NS-300, C3 |
| A `register:` gate rule cites a register observation (sources read, items, faults) and is unknown when a source was unread or a provider faulted | NS-316, NS-296, I1, I2 |
| A misconfigured requirement (no pin, ratchet, boundary, measure or task by that name; an unknown requirement) has cause `config`, not `product`, and `hs lint` checks every gate's requirements before any run | NS-324, NS-361, C9 |
| Pin runs count at their revision: a reading proves a pin only at the revision or inputs digest it was taken at; a runner that left no report records not-run, not failed; a language hs cannot read is unknown, not fails | NS-300, NS-298, NS-210, I12 |
| One acceptance rule: only the verify gate's passing verdict accepts a snapshot, whichever command hydrated it; `pins` and other gates keep evidence and accept nothing | NS-296, NS-312, I7 |
| verify is the verify gate everywhere: the intrinsic `verify()` becomes `runGate("verify")` over `DEFAULT_VERIFY`, so `hs verify`, the kernel op and receipts give the same rules and names | NS-295, NS-350, NS-384, C11 |
| One held-value record (number or set, direction, baseline location, slack, collector, freshness) behind ratchets, held sources, boundaries and the census; a `measure:` bound is a fixed baseline | NS-333, NS-298, the ratchets page's "Owed" |
| The landing's closing commit is gated, or the gate runs on the head that will land (closing included), so that what lands is exactly what was gated | I-2, NS-362, C10 |
| One table of local state: each store in `state.ts` named by layer (source, observation, fact, verdict, acceptance, cache, record), `providers/NAME.json` as acceptance, readings as observations, and `snapshot.json`'s description matching what it holds | NS-297, NS-252, C5, C7 |
| One outcome table: Outcome × Cause → receipt status, exit code, CI tally line and kernel answer, written once in the spec and tested | NS-335, NS-368, NS-384, C12 |

## 5. One behaviour spec for every implementation (NS-384)

The parity suite compares two kernels end to end, by running both on a repository. That is how hsr's
`verify` on this repository came out `unknown` while hs's held
([the parity brief](2026-12-08-hsr-parity-brief.md)): the disagreement was in how declared commands run, not in the
judgement. The model suggests cutting the spec along its layers. The pure parts are specified by examples. The
effectful parts are specified by contract, and supplied to the pure parts as observations.

| Spec unit | Shape | Pure? | Notes |
| --- | --- | --- | --- |
| **Read**: source text → rows, per shape (table, checklist, heading, front matter) | `text → [Row]` | yes | byte-exact cases. Escapes decoded, bronze never rewritten |
| **Normalise**: rows + `[register]` → items + faults | `[Row] × Config → (Items, Faults)` | yes | field order is `ITEM_ORDER` (`register.ts:148`). State words, unknown kinds, `needs` cycles |
| **Map**: atlas text, provider capabilities or projected features → atlas; placement with aliases | `Source × Items → Atlas` | yes | one shape from three sources |
| **Pin syntax and declarations**: a pin line → pin; a test file → declared names, per language | `text → Pin`, `text → {Name ↦ disabled}` | yes | `splitProofs`, describe joining, `it.each` rows: where hsr lost 10 pins |
| **Manifest**: provider stdout + revision + atlas → result and faults | `text × Rev × Atlas → ProviderResult` | yes | every fault string is part of the contract. Includes census and summary checks |
| **Judge**: facts + observations → verdicts | `Snapshot × [Observation] × Gate → Envelope` | yes | the core. The ratchet comparison, slack, register rules, fail-fast, outcome algebra, causes |
| **Accept**: envelope + snapshot → acceptance or none | `Envelope × Snapshot → Acceptance?` | yes | one rule (I7) |
| **Observe**: run a declared command, read its number, manifest or report; cache by inputs | effect | no | contract: `sh -c`, process group, timeout, last number printed, JUnit reading. Specified by its observation, not its bytes |
| **Project**: the kernel ops and the `--json` of native commands | `Snapshot × Args → JSON` | yes | today's parity cases belong here |

What this gives NS-384:
- **A conformance case is `(sources, observations) → expected`.** For example: a baseline file absent, a reading
  of 3 → `unknown`, cause `stale`. Each invariant in §2 becomes at least one case, and the cases are the
  specification. A case needs no shell, so hsr can pass the judgement suite before it can run a single command.
- **The kernel needs one more operation to make this testable:** `judge`, which takes a snapshot's sources and a
  list of observations and returns the envelope. `verify` is then `observe` followed by `judge`.
- **The outcome table (candidate above) is the spec's first page.** Every projection, from the exit code to the CI
  line, is a function of it.
- **IDs and fault strings are part of the contract.** Atlas pin IDs derive from slugs today, so `slug` (Unicode
  NFKD, `pin-syntax.ts:18`) is part of the specification until I11 is settled. Authored IDs would make it a
  formatting detail.
