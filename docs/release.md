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
bun install --global github:jweissman/needlestack#cad522e   # v0.1.0 once tagged
# or any exact revision
bun install --global github:jweissman/needlestack#8dc1b1a
# or a checkout you control
git clone https://github.com/jweissman/needlestack && cd needlestack && git checkout 8dc1b1a
bun install && bun link
```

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
([provider-gate.md](haystack/provider-gate.md)) is revision `cad522e`, green in
CI on 2026-12-07. It is to be tagged `v0.1.0` by the owner (NS-276); until then,
pin `cad522e`. Pin a tag or a revision, never a branch.
