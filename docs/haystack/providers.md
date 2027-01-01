# Providers: the repository's own runner and its own rules

_Adopting a provider-backed gate end to end: [provider-gate.md](provider-gate.md)._

**The experience.** Some of your claims are proved in a language hs can't read
(a spec DSL, Cucumber, pytest, a generated test registry). Some of your filing
rules are your own: defects here, wanted behaviour there, IDs by area, closed
rows moved to a record. You don't rewrite either to suit hs. Instead you name
the program that already understands them:

```toml
[provider.specs]                       # pins hs can't read
description = "magpie's .mag specs"
command = "bun script/spec-pins.ts"    # prints a pin manifest
inputs = ["spec/**", "src/**"]         # with the revision, the cache key

[register]
sources = ["doc/buglist.md"]
adapter = "filing"                     # register changes go through it

[provider.filing]                      # your filing rules
patch = "bun script/register-adapter.ts"
```

Then `hs verify` checks those claims, and `hs register add` and `hs register
set` (and needle, and MCP) file changes your way.

**The pin manifest** (schema 1) is what `command` prints:

```json
{ "schema": 1, "revision": "<git sha>",
  "pins": [{ "id": "travel.sea/ferry-names-port", "capability": "travel.sea",
             "claim": "a ferry keeps the port's name",
             "proofs": [{ "file": "spec/travel.mag", "test": "ferry-names-port" }],
             "holds": true, "detail": [] }] }
```

- **Provided pins join the atlas's** under their capability, so the claims stay
  in your files and nothing is projected. Every command that counts, lists or
  runs pins counts them (NS-819). A pin whose ID is an item's is about that item:
  `hs register show ID` names it as the item's proof.
- **The same answers either way.** `test/twins.test.ts` keeps one register in
  files and gives the same one by a provider, asks every reading command of both,
  and fails where they differ, but for the differences it lists with their reasons.
- **It fails closed.** Each of these is a pin that does not hold, and says why:
  a command that fails, times out or is refused by the sandbox; output that
  isn't a schema-1 manifest; a revision other than HEAD; a duplicate ID; a
  capability the atlas lacks; an ID the atlas also claims (a pin has one
  owner); a `holds` that isn't true or false.
- **One snapshot per command.** Before any requirement is judged, `hs verify`,
  `hs lint`, `hs pins` and every gate build one snapshot: each provider runs
  once (or its cache is valid for these inputs at this revision), the register
  reads its items from that output, the atlas is loaded, and the pins are
  judged against it. No requirement has to run before another, and requirements
  in any order give the same verdict. Health and `hs stats` read the last kept
  result (`<git-dir>/haystack/providers/accepted.json`, which names one generation of results, so a linked worktree keeps
  its own) and never run a provider. So does `hs lint` over a provider's register
  and every other read: a read carries the *observe* policy (`observation.ts`), which uses an
  accepted result for the current inputs or reports none, and refuses to start a
  provider, pin, measure, ratchet or support task at the point it would be started
  (NS-605). The census notice is computed from identity sets, without running anything.
  Commands documented to collect (`verify`, `land`, `ratchets --update`, `measure`,
  `support`, the gates) carry the *collect* policy.
- **A name is looked for** (NS-1030). A pin that a provider says holds may name a
  test its spec does not have. `hs lint` warns of it (`pin-test-name`) where the
  spec has that test under another group, with the name to give, and `hs pins`
  counts them; the verdict stays the provider's. A name found nowhere in the
  spec is not warned of: it may be put together as the spec runs.
- **Configured means required** (NS-316). A `provider:NAME` source that names
  no declared provider, or whose provider gave no items in this command, is a
  lint error: never an empty register.
- **Completeness.** A manifest may carry a `summary`: `items` and `pins` counts,
  and `item_set` and `pin_set`, each `sha256:` over the sorted IDs joined by
  newlines. A count catches truncation; a digest catches one ID lost while
  another appeared. A summary that disagrees with the lists is a fault.
- **A census of IDs.** `census = "ratchets/specs-census.json"` under
  `[provider.NAME]` holds `{ "items": [...], "pins": [...] }`. An ID in the
  census that the provider no longer gives fails verify, by name. New IDs are a
  notice until `hs ratchets --update` adds them. The update never removes an
  ID: retiring one is a person's edit to the file.
- **Attempted, then accepted.** Every run's result is kept as the attempt
  (`NAME.attempt.json`). Only an attempt with no fault replaces the accepted
  result (`NAME.json`), whole, and only when verify passes on it.
- **Shown is not accepted** (NS-692, NS-1004). Reads show the last run's result when it has no fault, also where verify
  was refused for something else, and say that it is not accepted. One red pin therefore never hides an item filed since.
  A run with a fault (a lost identity, a truncated list) is never shown.
- **Declared, never inferred.** A provider is named in `.haystack` like any
  check. hs never runs a command it found on its own.

**The adapter** answers a change requested in normalised terms. hs sends it in
`HAYSTACK_REQUEST`:

```json
{ "schema": 1, "op": "add", "item": { "what": "Page footer overlaps", "kind": "defect", "capability": "page.render" } }
{ "schema": 1, "op": "set", "id": "MG-3", "fields": { "state": "closed" } }
```

It answers with whole files, `{"schema": 1, "files": [{"path", "next"}],
"ids": ["PG-2"]}`, or refuses: `{"schema": 1, "error": "wanted behaviour is a
scenario in spec/*.mag"}`. hs never takes the answer on trust:
- paths stay inside the repository, never `.git` or `.haystack`;
- the patched register is **read back in memory** before anything is written:
  an add must appear exactly once and say what was asked; a set must read as
  asked; nothing else may go missing (closing may move a row out of the
  sources, into a record);
- a dry run lists every file; `--apply` writes them.

**Try it** in examples/magpie: `e2e/magpie.e2e.test.ts` walks both. The specs
in `spec/travel.mag` are checked through `script/spec-pins.ts`. The adapter
`script/register-adapter.ts` gives a page defect a `PG-` ID, refuses wanted
behaviour, and moves a closed row to `doc/record/2024.md`.

**Tests of any tool** (NS-1154). hs reads and runs the tests of JavaScript,
TypeScript, Python and Rust itself. For any other language a provider lists
the tests and runs them, and a claim in the atlas names one as it names any
other: `→ t/cart.t › an empty cart is free`.

```toml
[provider.perl]
command = "perl tools/tests.pl list"   # prints the manifest, with `tests`
run = "perl tools/tests.pl run"        # hs adds one file; prints JUnit XML
inputs = ["t/**", "lib/**", "tools/tests.pl"]
```

```json
"tests": [{ "file": "t/cart.t", "name": "an empty cart is free" },
          { "file": "t/cart.t", "name": "refunds", "disabled": true }]
```

- `hs verify` asks only whether the test is there and switched on. `hs check`
  and `hs pins --run` run it.
- A test in groups is named by them: `Cart > empty`. It is found in the report
  by its suites, its `classname` or its name alone, and a case of a test with
  parameters (`adds[1]`) counts as that test.
- Nothing passes by default. A run that says nothing of a test that is switched
  on, that reports no test, or that exits badly with no failure in its report,
  proves nothing, and hs says which.
- A list with no `run`, a file that two providers list, and a file that hs
  runs itself are faults.
- `hs provider check --name perl` tries both on one file before you rely on them.

**Items where they live** (NS-215). A manifest may also carry `items`: wanted
behaviour kept as scenarios in feature files, met scenarios, anything the
repository files outside a Markdown register. List the provider among the
sources and hs reads them as register items, without moving them:

```toml
[register]
sources = ["doc/buglist.md", "provider:specs"]
```

```json
"items": [{ "id": "MG-20", "what": "trains run at night", "state": "wanted",
            "kind": "requirement", "capability": "travel.road", "file": "spec/wanted.mag", "line": 3 }]
```

A command that judges (`hs verify`, `hs lint`, `hs pins`, a gate) reads them
from its own snapshot. Read-only views read the last kept result and run
nothing. They change only through the adapter;
without one, `hs register set` says where the item lives and refuses. An item
missing an ID, a description or a state is a fault, not a silent drop.

**Identity and history** (NS-318). Provider IDs are authored, semantic
identity:
- an ID never comes from a line number, the claim's words, a file path or a
  test name. Those may all change while the ID stays;
- an ID is given once per list. A duplicate is a fault;
- a census, history and caching follow the ID.

The schema grows only by optional fields within a major version, and a schema
other than 1 fails clearly. Items may carry their history, all optional:

```json
{ "id": "OR-162", "what": "…", "state": "open", "said": "open (20 Nov): the cause found …",
  "date": "2026-11-20", "section": "I. Play", "owner": "human", "needs": ["OR-150"],
  "source": "doc/architecture/bugs.md" }
```

Every item field, and only these (an unknown name such as `priority` is
ignored, and `hs provider check` says so):

| field | needed | meaning |
|---|---|---|
| `id` | yes | authored and stable |
| `what` | yes | one line: what the item is |
| `state` | yes | `open`, `active`, `closed`, `held`, or a word of yours named in `[register] states` |
| `kind` | no | `defect`, `requirement`, `initiative`, …; default `requirement` |
| `pri` | no | priority, named `pri`: `S0`-`S3`, `P0`-`P3`, `critical`/`major`/`minor`/`trivial`, `high`/`medium`/`low` or a number; without it lint says `missing-priority` |
| `capability` | no | the ID of a capability it concerns |
| `file`, `line` | no | where it is written; findings show `file:line` instead of an index |
| `declared` | no | `{ "file", "line" }` (1-based): where the identity is declared, when that is not `file`/`line`; `hs adopt parity` removes this line. A file that does not exist is a provider fault |
| `declaration` | no | `{ "path", "locator"?, "line"?, "json"? }`: where the identity is authoritatively declared, for `hs adopt mutations check` and `hs adopt parity` to remove before any search (a configured `[adopt.mutations.missing_KIND] declared` wins). `locator` is text the first holding line contains, or give a 1-based `line`; `json: true` removes the whole JSON object holding it. `hs provider check` flags a path that does not exist, a locator not found, or a line out of range. Optional, so schema stays 1 |
| `said` | no | the state or note as the repository words it |
| `date` | no | when it was opened, YYYY-MM-DD |
| `section` | no | the heading or group it sits under |
| `owner` | no | who holds it |
| `needs` | no | a list of item IDs it waits on |
| `source` | no | the document it lives in |

A pin is `id`, `capability`, `claim`, `holds` and `proofs` (each `file` and `test`), with `detail` for why it
does not hold, and `declared` (`{ "file", "line" }`) when the pin is declared somewhere other than its proof (a
feature scenario, say): `hs adopt parity`'s missing-pin case removes that line, not the proof's. A capability may
carry `declared` too. Pins and capabilities take `declaration` as items do (above). `hs adopt provider --apply` writes a skeleton that types every field above.

A state hs does not know is one finding per state, not per item: `hs provider check`, `hs verify` and `hs lint`
say how many items carry it, three example IDs, and the one line to add:
`[register] states = { closed = ["reference"] }`.

`date` is YYYY-MM-DD and `needs` a list of IDs; anything else is a fault. History
that is missing stays unknown. `hs stats register` dates an item it did not see
filed by the first commit that names it, or a later number of its series, and
shows that as a bound (`≥21d`). A week whose openings it could not see is `?`,
never zero; `hs facts refresh register` lets it see further back.

**The map itself** (NS-317). A repository whose capability map already has
another authority needs no generated atlas on disk. The manifest lists
capabilities in order, each with its place as a path of headings:

```json
"capabilities": [{ "id": "travel.road", "title": "Roads", "path": ["Play", "Travel"] },
                 { "id": "page.footer", "title": "Footer", "path": ["Page"] }]
```

```toml
[atlas]
source = "provider:specs"
```

It becomes the same atlas Markdown makes. A provider named as the atlas must
give capabilities, and one named as a register source must give items;
otherwise its attempt is a fault and is not accepted. `summary` may also count
`capabilities` with a `capability_set`, and a census may hold `capabilities`.

**One pin relation.** Provided pins sit on their capabilities beside the
atlas's own. `hs atlas --all` counts both ("2/3 pinned (2 pins)", "(1 provided)").
Health, publish, MCP, `hs check` and `hs ci`'s touched-pin report read the
same relation; a changed file named as a proof touches a provided pin. Views
that read the accepted result say so when it is older than HEAD, or when the
last attempt failed.

**Numbers the repository already holds** (NS-333). A repository may keep numeric
limits in its own files: a ceiling on lines, a floor on scenarios, in whatever
format it likes (magpie's are `spec/limits.mag`). A manifest may list them as
`ratchets`, and they gate like the ratchets in `.haystack`:

```json
"ratchets": [{ "name": "route_lines", "value": 3, "held": 3, "direction": "lower",
               "file": "spec/limits.mag", "line": 7, "unit": "lines" }]
```

- `value` is today's reading, `held` the limit the repository keeps, `direction`
  `lower` (a ceiling) or `higher` (a floor). `file` and `line` say where the held
  value is written. Every field is checked: a bad one is a fault, naming the
  ratchet.
- **Named `PROVIDER/NAME`** (`specs/route_lines`), so no provider can shadow a
  `.haystack` ratchet. A gate may require `ratchets` (all, `.haystack`'s and
  providers'), `ratchet:specs/route_lines`, or a glob (`ratchet:specs/*`). A
  slip fails and says where the limit is written. `hs ratchets` and `hs stats`
  list them beside `.haystack`'s, marked with their provider.
- **It fails closed.** A provider that errors, times out or prints output hs
  cannot believe leaves every ratchet it gave before unknown (not held). So does
  one that omits a ratchet it gave before: that is its census's `ratchets` list
  (without a census, its last accepted result). A gate that names
  `ratchet:specs/ghost` fails when a declared provider does not give it. A
  ratchet is retired by removing it from the census, a person's edit.
- **Tightening.** `hs ratchets --update` adds new names to the census, and
  tightens a held value only when today's reading is strictly better. A provider
  that declares `tighten` (one named command, never a shell hs invents) is asked:

  ```toml
  [provider.specs]
  tighten = "bun script/spec-tighten.ts"   # reads HAYSTACK_REQUEST, answers with whole files
  ```

  ```json
  { "schema": 1, "op": "tighten", "ratchets": [{ "name": "route_lines", "to": 2, "held": 3, "direction": "lower", "file": "spec/limits.mag", "line": 7 }] }
  ```

  It answers `{"schema": 1, "files": [{"path", "next"}]}` as an adapter does
  (paths stay inside the repository). hs writes them, runs the provider again,
  and **puts every file back** unless each asked value now reads as held and no
  held value anywhere got looser. Without `tighten`, `--update` prints
  `specs/route_lines: 3 → 2: change spec/limits.mag:7 by hand`. Nothing is ever
  loosened by hs.


## Reads and changed inputs

A read never starts a provider: it answers from the newest result it can trust, which `hs verify` accepted or at least read without a fault. Where there is no such answer (a fresh clone, or a provider
that cannot run because nothing is installed yet) the register was not read, and no page takes it for an empty one (NS-797): `hs next` gives
`hs verify` as its first step, `hs readiness` gives no number and exits 2, and every other page says on stderr that it left the register out, and why.

A read (`hs register`, `atlas`, `stats` and the rest) never runs a provider. What it shows of each one has a **basis**, chosen in this order (NS-698):

| Basis | When | Shown |
| --- | --- | --- |
| `provisional` | a newer run than the accepted one had no fault and was made from other inputs, and the accepted one is not of the commit checked out while the run is of another | the run's result, said to be not accepted |
| `accepted` | `accepted.json` names a result that can be read | that result |
| `unavailable` | `accepted.json`, or the result it names, cannot be read | nothing, and the fault; the last run does not stand in for it |
| `provisional` | verify has accepted nothing yet, and the last run had no fault | the last run's result (none is an empty register, not a fault) |
| `unavailable` | the provider has not run here, or its last run had a fault | nothing, and which of the two |

Whether the declared `inputs` changed since that result was made is said apart from its basis (NS-697): `match`, `changed`, or `unknown` when the provider declares none. An edit never changes the basis or the rows. A read says so on stderr when the result is not an accepted one of the current inputs, and `hs register --json` carries it as `providers`: `provider`, `basis`, `inputs`, `snapshot_revision` and `reason` for each (`stale` is the first of them).

`accepted.json` also holds what was accepted: the counts and set digests of each provider, the revision, the tool, and the digest of `.haystack` as the command read it. One rename publishes the rows and that record together (NS-696), so what is said of an acceptance is always of its own rows.

The native `hsr` answers only where no provider is declared, and hands every other repository to hs.
