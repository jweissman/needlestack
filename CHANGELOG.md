# Changelog

Each release, newest first. `release.yml` writes these; a tag is never moved, so a fix is a new version.

## v0.2.2 (2026-12-08)

provider adoption

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.2.2/install.sh | sh`

Closed in the register:

- NS-343: hs's kernel must not start a provider on a read (contract rule 4; hsr already does not): reads use the accepted results, and the contract fixes where they are kept and the fault a read reports when there are none, so both kernels agree on magpie (docs/design/2026-12-08-hsr-parity-brief.md)
- NS-344: hsr lives in this repository as crates/hsr, and CI runs the parity suite (scripts/parity.ts --suite) against both kernels on every change to either (docs/design/2026-12-08-fast-hs-by-default.md)
- NS-345: The parity suite compares porcelain output (bytes and exit codes) for the native commands; the front door's list is fixed in code and tested against the suite's, so no registry export was needed (docs/design/2026-12-08-fast-hs-by-default.md)
- NS-347: hs accelerate: a Bun-installed hs downloads its own tag's native front door for this platform, checked against the release's SHA256SUMS; no other command uses the network (docs/design/2026-12-08-fast-hs-by-default.md)
- NS-351: hs provider check: run a provider as hs will (twice, and from a linked worktree) and report schema, revision, IDs, summary and digests, references, proofs, determinism, stdout contamination, truncation, exit and timeout by identity, with the smallest next step; accepts nothing (issue #5)
- NS-352: packages/provider: schema-1 types, revision(), manifest() (sorted lists, summary, set digests), validate(), canonical(), emit() and note(), with no hs imports and an add-only promise, so a provider never re-implements the protocol (issue #5)
- NS-353: hs adopt provider --command CMD [--oracle CMD]: a dry-run plan of every file it would write (a .haystack with the provider as register and atlas authority, the census path, a parity test skeleton, an informational CI job pinned to this hs) and why; --apply writes only those, never the repository's own planning files (issue #5)
- NS-354: Native-oracle parity: run the repository's own gate and hs verify over the same mutations (a missing item, pin and capability; provider failure; malformed and truncated output; changed input; cold and warm; a linked worktree; recovery) and compare exit and the identities each names, restoring every mutation even when a case fails (issue #5)
- NS-355: hs init detects an existing control plane (a haystack script or package command, a native verify with JSON, a feature-map generator) and offers provider adoption first; candidate sources are labelled with confidence, and a sprint, nightly report, archive or generated file is never proposed as an equal register (issue #5)
- NS-356: hs shadow report --gate-readiness: over a window, revisions observed and missing, oracle disagreements, false failures and passes, nondeterminism, provider failures, stale snapshots, identity changes, version and config changes, and acceptance cases never seen; a factual disposition, never a score (issue #5)
- NS-357: The promotion patch: once readiness holds, a dry-run change making the pinned hs verify job required, keeping or retiring the oracle as directed, with an adoption receipt; never widens a census (issue #5)
- NS-358: A release is one run: release.yml on workflow_dispatch with a version refuses an old version, an existing tag or red CI, moves every pin and writes CHANGELOG.md notes (scripts/release.ts), commits, tags and pushes together, then builds and publishes with those notes; a hand-pushed tag is refused before any build unless package.json names it

Commits since v0.2.1:

- 0a26b75 Two friction notes from walking the lane-and-land flow
- af64c1b release: wait for main's CI still running at the commit, and say which case refused
- 98e2af9 Triage issues #6-#9 into the register; a landing gate that includes the whole suite and typecheck
- a2df2b2 NS-358: a release is one run, with notes
- 65675e3 NS-353..NS-357: provider adoption over an existing control plane (issue #5)
- 17d9b3b NS-351, NS-352: hs provider check, and packages/provider (issue #5)
- e872f1d NS-347: closed by install.sh; a second download path would only duplicate it
- 92a6b4c NS-346: release builds the native front door per platform; install.sh installs it with the TypeScript hs beside it
- ed0b5ff NS-343, NS-344, NS-345: hsr in this repository, a native front door, and parity that compares bytes

## v0.2.1 (2026-12-08)

The adoption candidate for a provider-backed gate ([provider-gate.md](docs/haystack/provider-gate.md)), at
`c3e1512`. A release names itself: binaries and source installs print `hs 0.2.1 (c3e1512)` (NS-349, issue #4).

## v0.2.0 (2026-12-08)

At `dffa495`. **Misnames itself:** it says `hs 0.1.0`, and its source install says `unknown` (issue #4). Don't pin it.

## v0.1.0 (2026-12-07)

At `cad522e`. The first candidate (NS-276).
