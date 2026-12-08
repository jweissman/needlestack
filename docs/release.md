# Pinning hs: versions, installs and compatibility

A repository that makes `hs verify` a required gate needs to know exactly which
hs it is running, and to get the same one tomorrow (NS-273).

**Which hs is this?** `hs --version` prints the version and the revision it was
built from: `hs 0.1.0 (8dc1b1a)`. Every receipt carries the same thing as
`tool`, and the terminal line ends with `· hs 0.1.0@8dc1b1a`. A checkout with
uncommitted changes says `+dirty`. A source install (`bun install github:…#tag`)
names the commit it was cut from: git stamps it into `apps/haystack/REVISION`
when GitHub makes the archive (`export-subst`). Any other copy outside git says
`unknown`. Nothing is guessed.

**Installing a pinned hs:**

```sh
# the release binaries: the native front door as hs, the TypeScript hs beside it (the fastest)
curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.2.1/install.sh | sh
# from source, at an exact revision (what CI does)
bun install --global github:jweissman/needlestack#v0.2.1    # hs --version: hs 0.2.1 (abc1234)
# or any exact revision
bun install --global github:jweissman/needlestack#8dc1b1a
# or a checkout you control
git clone https://github.com/jweissman/needlestack && cd needlestack && git checkout 8dc1b1a
bun install && bun link
```

**Without Bun** (a Python, Go or Ruby repository): each release tag carries, per platform:
- `hs-<platform>`: the TypeScript hs, compiled (NS-292);
- `hsr-<platform>`: the native front door (NS-346). It answers `register`, `atlas` and `lint --json` natively and
  hands every other command to `hs-ts` beside it.

The release also carries one `SHA256SUMS`. `.github/workflows/release.yml` builds them when the tag is pushed,
and `install.sh` installs the pair. The platforms are linux x64 and arm64, darwin x64 and arm64, and windows x64.
For Windows, download the two binaries by hand and name them `hs.exe` and `hs-ts.exe`. The binary needs
only git, and says what it was built from (`hs --version`). Binaries start with
`v0.2.0`.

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

**Releases:**

- **`v0.2.1` is the adoption candidate** for a provider-backed gate
  ([provider-gate.md](haystack/provider-gate.md)). Its release notes name its commit.
- **`v0.2.0` (`dffa495`) misnames itself:** it says `hs 0.1.0`, and its source install says `unknown`
  (issue #4). Don't pin it.
- **`v0.1.0` (`cad522e`)** was the first candidate (NS-276).

Pin a tag or a revision, never a branch. A tag is never moved: a fix is a new tag.

**Cutting a release** (the owner pushes the tag):
1. Bump `version` in package.json, and the tag named in this file and in provider-gate.md. A test holds all three
   equal.
2. Push the tag `v<version>`. `release.yml` builds the binaries and checks two things before attaching them:
   - each binary prints `hs <version> (<commit>)`;
   - `bun install --global github:…#v<version>` prints the same.
3. If either check fails, the release gets no binaries. Fix it under the next version.
