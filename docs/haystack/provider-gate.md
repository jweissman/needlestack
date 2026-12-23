# A provider-backed gate: the contract

_For a repository whose register, map or proofs already have their own reader,
such as Kyrie. This is the whole contract for adopting `hs verify` as a gate
without moving anything. It's proved end to end in a fresh clone by
[`e2e/candidate.e2e.test.ts`](../../e2e/candidate.e2e.test.ts). The design
behind it is in [the next Kyrie attempt](../design/2026-12-04-kyrie-next-attempt.md)._

## 1. Install a pinned hs

```sh
bun install --global github:jweissman/needlestack#v0.3.21
hs --version          # hs 0.3.21 (abc1234): the tag's commit, also in its release notes
```

Every receipt and `hs stats` name the hs that read them. Pin a tag or a commit,
never a branch. Bump it on purpose, in a pull request whose own verify shows
the change ([release.md](../release.md)).

## 2. Print a manifest

Your provider calls the readers you already have and prints one JSON object
with schema 1 (field by field in [providers.md](providers.md)):

```json
{ "schema": 1, "revision": "<git rev-parse HEAD>",
  "summary": { "items": 2856, "pins": 1078, "capabilities": 322,
               "item_set": "sha256:…", "pin_set": "sha256:…", "capability_set": "sha256:…" },
  "capabilities": [{ "id": "wayfinding", "title": "Wayfinding", "path": ["Play", "Travel"] }],
  "items": [{ "id": "OR-162", "what": "…", "state": "open", "date": "2026-11-20", "capability": "wayfinding" }],
  "pins":  [{ "id": "wayfinding/route-is-continuous", "capability": "wayfinding", "claim": "…",
              "proofs": [{ "file": "features/travel.feature", "test": "route is continuous" }], "holds": true }] }
```

- Print one object, never a bare array: `[{ "id": … }]` fails with the shape to wrap it in
  (`{ "schema": 1, "revision": "<git rev>", "items": [ … ] }`); `hs adopt provider` writes a skeleton,
  `scripts/haystack-provider.ts`, that does it.
- IDs are authored and stable. A line number, the claim's words, a file path or
  a test name never makes an ID.
- A set digest is `sha256:` over the sorted IDs, joined by newlines.
- Optional fields stay optional: history you don't have stays unknown. An item's fields are id, what, state, kind, pri, capability, file, line, said, date, section, owner, needs and source (providers.md lists them).
- [`examples/magpie/script/spec-pins.ts`](../../examples/magpie/script/spec-pins.ts)
  is a provider of about 40 lines.

**Don't write the protocol by hand.** [`packages/provider`](../../packages/provider/src/index.ts) has the schema-1
types and helpers: `revision()`, `manifest()` (it sorts the lists and computes the summary and set digests),
`emit()` (only the manifest goes to stdout) and `note()` (diagnostics go to stderr). It imports nothing from hs, and
it only gains things while the schema is 1. Your script maps your domain to items, pins and capabilities, and
`manifest()` does the rest. An adopter repository does not have those helpers installed: `bun install --global` puts
`hs` on your PATH, not needlestack in your `node_modules`, so `import "needlestack/…"` fails there with "Cannot find
module". `hs adopt provider` therefore writes `scripts/haystack-provider.ts` self-contained, with the schema-1 helpers
inlined (about 15 lines, no imports). Start from it, or copy the same lines into your own provider. If you would
rather import the helpers, add the dependency yourself, pinned like hs:
`bun add -d github:jweissman/needlestack#vX.Y.Z`, then
`import { emit, manifest, revision } from "needlestack/packages/provider/src/index.ts"`.

**Check it before adopting it:**

```sh
hs provider check --command "bun scripts/haystack.ts provide"   # or --name NAME once it is in .haystack; --json
```

The command runs your provider twice, then once more from a temporary linked worktree. It checks:
- the process: exit code and timeout;
- stdout: exactly one JSON manifest, with nothing printed around it, and not truncated;
- schema and revision;
- unique, non-empty IDs;
- the summary's counts and set digests;
- capability references;
- items and proofs;
- that two runs agree;
- that the worktree gives the same manifest.

Each fault names the identities it concerns, and the last line gives the smallest next step. It accepts nothing,
writes no census and keeps no result.

## 3. One `.haystack`

```toml
[register]
sources = ["provider:kyrie"]           # or files beside it

[atlas]
source = "provider:kyrie"              # or a Markdown map, with provided pins on it

[provider.kyrie]
command = "bun scripts/haystack.ts provide"
inputs = ["features/**", "doc/**", "scripts/haystack.ts"]
census = "ratchets/haystack-census.json"
```

You don't need a requirement order or a generated atlas. A provider named as
the register or the atlas is required: if it is missing, empty, truncated or
fails, the gate fails.

## 4. Start the census and run the gate

```sh
hs verify                 # cold: runs the provider once, judges, accepts the snapshot
hs ratchets --update      # writes the census of item, pin and capability IDs; commit it
hs verify                 # the gate, first in CI
```

If an ID disappears from the census, the gate fails and names it. New IDs are a
notice until the next `--update`. Retiring an ID is a person's edit to the
census file.

## 5. What a pass means, and what views show

A passing verify **accepts** the snapshot whole. That means:
- every provider's result;
- an identity record: the revision, hs's version, the configuration digest,
  provider input digests and identity-set digests.

A failing one accepts nothing. `hs stats`, `hs atlas`, health, publish and MCP
read the accepted snapshot, never run a provider, and say "stale" when it is
behind HEAD or when the last attempt failed.

## 6. Acceptance, before making it required

Run [the acceptance matrix](../design/2026-12-04-kyrie-next-attempt.md#acceptance-matrix-for-the-next-attempt)
in a fresh worktree:
- cold and warm;
- reports;
- a missing item and a missing pin;
- a failing provider;
- a linked worktree;
- an invalidating edit;
- parity with your native verifier (judged only when the unchanged case passes on both sides; a throwaway worktree needs `[adopt] link = ["node_modules"]` or `setup`, see [adopt.md](../adopt.md)).

Parity needs one confirmed mutation per kind (item, pin, capability), or its three cases are not run and
parity is not established. `hs adopt mutations check` finds them: in a throwaway worktree, never your checkout, it
removes a sample identity of each kind where it is declared, confirms the provider stops emitting it, runs
`hs verify` and your native gate, and prints the `[adopt.mutations.missing_KIND]` tables that keep each confirmed one.
Where it looks: lines of the provider's declared `inputs` that name the sample, best first (a bare tag or table row
before a comment, the provider's own script last), never a file that only proves a pin; it tries at most 6 lines per
kind, one provider run each. A declaration is a command, or a place. A provider may also emit it (NS-629): `declaration: { path, locator?, line?, json? }` on
an item, pin or capability, and the check and parity use it before any search, so a provider can settle discovery once, even
for ids no input names literally; the receipt's source is `provider`. A declaration configured here wins over the provider's,
and `hs provider check` flags a provider's that cannot be applied (the path is missing, the locator is not in it, the line is
out of range). In the repository's own `.haystack`:

```toml
[adopt.mutations.missing_pin]
declared = { file = "doc/features/travel.feature", locator = "@PIN-2" }   # the first line holding the text; or line = 7
```

Search is not stopped by size: a text input of any ordinary size is searched line by line (binary files are skipped).
Lines that declare by their form rank first: a JSON or YAML id value, a markdown table's first cell, a bare `@tag`,
before prose that merely mentions the id; an item sample is an open item when there is one.

A JSON id field is removed with its whole enclosing object or array element, the comma handled, so the file still
parses and the provider still runs; the receipt names the span (`doc/feature-map.json:12-15`). In a place declaration
write `declared = { file = "doc/feature-map.json", locator = '"id": "trade"', json = true }`; the check finds and offers it
for an id field of a `.json` file.

A mutation that removes the identity, fails `hs verify` and leaves the native gate green is `stricter`: hs holds a census
(say, authored scenario ids) the native gate never did. It counts only when the repository says so, in the check and in
parity alike; otherwise it is "stricter, not counted", the case stays not run, and the line to add is printed:

```toml
[adopt.mutations.missing_pin]
declared = { file = "doc/features/travel.feature", locator = "@PIN-2" }
stricter = "hs holds the census of authored scenario ids; the native gate never did"
```

The readiness report names a declared census under "provider and census integrity". If the native gate later fails the
same mutation too, the `stricter` line is reported as no longer needed.

A mutation that runs but leaves the identity in place is reported `ineffective: removed X, provider still emits Y;
the declaration appears to be Z`, in the check and in `hs adopt parity`; it does not count as run.
`hs shadow report --gate-readiness` also says, per responsibility (read-side queries, provider and census integrity,
required quasi-static gate, support-task execution, landing-queue observation, active landing orchestration), whether
it is `ready`, `trial-ready` or `blocked`, and why; the gate is `ready` only when no blocker remains. Active landing
is never `ready` from this evidence, and an external queue (`[landing.external]`) keeps it `blocked`: hs observes that
queue and lands nothing through it.

A census protects only the identities it holds. When the provider gives items, pins or capabilities the census file lacks,
"provider and census integrity" is `trial-ready` at most and says how many (NS-718): losing one of those passes
`hs verify`. `hs ratchets --update` adds them; `hs adopt promote` asks for it in its notes. It is not a blocker.

The observation window is bound to exact identities (NS-582). Each `hs shadow --adoption` records the hs version, the
provider's and the native oracle's digests, the census file's digest and the `.haystack` digest, beside the revision.
The report compares every observation in the window with the latest one and says which it keeps and which it drops:

- a new revision never drops an observation: that is what the window counts;
- another hs minor version drops it (0.3.3 and 0.3.9 keep each other; 0.3.x and 0.4.x do not): a minor release may
  change what verify judges;
- another provider or another native oracle drops it: the evidence was about something else;
- another `.haystack` drops it, unless the provider or oracle change already explains it (the reason names the
  digests);
- the census is recorded but not compared: identities grow with revisions, and `identities` reports those changes;
- an observation written before NS-582 has no identity: it is kept, reported as "identity not recorded", and still
  compared on hs version and `.haystack`.

`hs shadow report --gate-readiness` prints the counts per reason and one line per dropped observation (`--json`: `window`,
additive), the "N of 5 revisions observed" blocker names the drop, and provider and census integrity says it too.

Run it as an informational CI job first. Make it required after several main
revisions hold it.

## 7. Reporting a fault upstream

Open an issue on jweissman/needlestack with:
- `hs --version`;
- the failing command;
- its `--json` output;
- `.git/haystack/providers/NAME.attempt.json`;
- `accepted.json`, from the same directory.

These say what hs read and why. Don't edit hs's state by hand to get past a
fault: report it.
