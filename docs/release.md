# Pinning hs: versions, installs and compatibility

A repository that makes `hs verify` a required gate needs to know exactly which
hs it is running, and to get the same one tomorrow (NS-273).

**Which hs is this?** `hs --version` prints the version and the revision it was
built from: `hs 0.1.0 (8dc1b1a)`. Every receipt carries the same thing as
`tool`, and the terminal line ends with `· hs 0.1.0@8dc1b1a`. A checkout with
uncommitted changes says `+dirty`, and a copy outside git says `unknown`. Neither
is guessed.

**Installing a pinned hs:**

```sh
# from source, at an exact revision (what CI does)
bun install --global github:jweissman/needlestack#v0.1.0    # the first release (cad522e)
# or any exact revision
bun install --global github:jweissman/needlestack#8dc1b1a
# or a checkout you control
git clone https://github.com/jweissman/needlestack && cd needlestack && git checkout 8dc1b1a
bun install && bun link
```

**Without Bun** (a Python, Go or Ruby repository): each release tag carries one
binary per platform (`hs-linux-x64`, `hs-linux-arm64`, `hs-darwin-x64`,
`hs-darwin-arm64`, `hs-windows-x64.exe`) and a `SHA256SUMS`, built by
`.github/workflows/release.yml` when the tag is pushed (NS-292). The binary needs
only git, and says what it was built from (`hs --version`). `v0.1.0` predates the
workflow, so binaries start with the next tag the owner pushes.

```sh
curl -fsSLo hs https://github.com/jweissman/needlestack/releases/download/<tag>/hs-linux-x64
chmod +x hs && ./hs verify
```

To build one yourself: `bun run build:hs` (this platform, into `dist/`) or
`bun scripts/build-hs.ts --all`. A build from a checkout with uncommitted changes
says `+dirty`.

`hs ci --workflow` and `hs init --apply` write a workflow that installs **the
revision of the hs that wrote it**. Bump it on purpose, in a pull request whose
own verify shows the change.

**What a version promises:**
- **`version` in package.json** moves when what a repository writes or reads
  changes meaning: `.haystack` keys, register grammar, pin syntax, or the
  manifest and adapter schemas. A revision pin is always exact; a version is
  for people.
- **`.haystack` stays readable.** Renamed keys keep their old names as quiet
  aliases (`[metric.*]` for `[measure.*]`). A key that will stop working is
  warned about by `hs lint` first.
- **Schemas carry numbers.** Pin manifests and adapter answers say `schema: 1`.
  A provider printing another number fails closed, never half-read.
- **Receipts only gain fields.** A field is never renamed in place.

**Licence:** MIT ([LICENSE](../LICENSE)), chosen by the owner on 2026-12-04, so a
repository may vendor or redistribute hs.

**Releases:** the adoption candidate for a provider-backed gate
([provider-gate.md](haystack/provider-gate.md)) is `v0.1.0`, revision `cad522e`, green in
CI and tagged by the owner on 2026-12-07 (NS-276). Pin a tag or a revision,
never a branch.
