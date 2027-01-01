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
curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.9.2/install.sh | sh
# from source, at an exact revision (what CI does)
bun install --global github:jweissman/needlestack#v0.9.2    # hs --version: hs 0.9.2 (abc1234)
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
For Windows, download the two binaries by hand and name them `hs.exe` and `hs-ts.exe`. There no process stays to answer sooner, and a declared task needs an `sh` on the path, as Git for Windows brings. The binary needs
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

**Releases:** each one, with what it closed and its commits, is in [CHANGELOG.md](../CHANGELOG.md).

Pin a tag or a revision, never a branch. A tag is never moved: a fix is a new tag.

**A release closes a sprint** (NS-511). In a repository with `[sprint]`, `hs release` names the running sprint and its
state as a precondition, and `hs release --apply` refuses until the sprint's retro is recorded (`hs sprint retro --apply`
first): `✗ the sprint: S-8 is on day 1 of 14 and its retro is not recorded`. A sprint's close is a patch, a mission's a minor.
So is a release with an item tagged `#breaks` in the register: it changes what somebody's script reads, and a pin on `0.4` should not take it (NS-868).
**A hotfix** is a release outside that cycle: `hs release --hotfix --reason "install.sh is broken" --apply`. The line reads
`! the sprint: a hotfix during S-8: …`, and `--apply` adds a row (date, version, reason) under `## Hotfixes` in the
sprint's file, which the person commits like any other sprint write. Without `[sprint]` the line says it does not apply.

**Cutting a release** (the owner, from GitHub: Actions → release → Run workflow, or
`gh workflow run release.yml -f version=X.Y.Z [-f summary="…"]`). One run does the whole ceremony:
1. **Prepare** refuses unless the version is newer than package.json's, the tag does not exist yet, and main's
   `haystack` CI passed at the commit being released (a run still going is waited for). Then `bun scripts/release.ts prepare` moves every pin
   (package.json, install.sh, README.md, this file, provider-gate.md) and writes the release's notes at the top of
   CHANGELOG.md: the summary, the register items its commits closed, and the commits. The version test holds,
   and the run commits `release vX.Y.Z`, tags it and pushes both.
2. **Build** the binaries from that tag, and check each prints `hs <version> (<commit>)`, as does
   `bun install --global github:…#v<version>`.
3. **Publish** the release with those notes, the binaries and one SHA256SUMS, once install.sh installs them. It is a draft until
   every file is there, so `releases/latest` never names a release that cannot be installed yet (NS-1026).

If a check fails, nothing is attached: fix it, and release the next version. If a run pushed its tag but never
published (a build failed after prepare), run the workflow again with the same version: it checks the tag names that
version and has no release, or only a draft of one, and builds and publishes from it without moving it. Pushing a `v*` tag by hand is
refused straight away unless package.json already names it; the workflow is the way to release.
