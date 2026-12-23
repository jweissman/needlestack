# A fast hs by default: packaging

> Scope narrowed by docs/design/2026-12-09-where-rust-saves-time.md: the native list grows only where measured savings hold.

**Status:** accepted and under way, 8 December 2026.
- **Done:** hsr is in this repository (NS-344); porcelain parity (NS-345); the front door and its release builds
  (NS-346); `install.sh`.
- **Not yet:** `hs accelerate` for Bun installs (NS-347).
- **Next native commands:** stats and verify (NS-350).

_Proposed 8 December 2026. Read with [the hsr parity brief](2026-12-08-hsr-parity-brief.md) and
[the kernel](../haystack/kernel.md)._

## What we measured

- Bun starts in about 13 ms and a git process costs 6–15 ms. The floor for a quick `hs` command is mostly the
  runtime, not our code.
- `hs stats` and `hs punchlist` were slow because of their algorithms. NS-330 and NS-331 took punchlist from 234 to
  45 ms and stats from 456 to 146 ms with no change of language.
- hsr answers kernel reads in about 18 ms at 10k items. hs takes 128 ms.
- Porcelain that calls a *cold* external kernel is not faster. It pays two process starts, not one. Only a native
  front door or a warm kernel removes the runtime from the path.

So shipping hsr beside hs, as a kernel that hs calls, makes nothing faster. The speed comes from **hsr answering the
command itself**.

## The shape

1. **`hs` becomes a small native front door (hsr).** It reads the command line and looks the command up in the
   registry export (`hs help --json`, which NS-295 makes possible). If hsr implements the command *and its output
   is parity-proven*, it answers itself. Otherwise it execs the TypeScript hs with the same arguments, environment
   and exit code. Users never choose an implementation.
2. **The TypeScript hs stays the reference and the fallback.** Every command works without hsr. An install that
   cannot get a native binary is slower, not broken.
3. **Parity is the gate for each command, not a promise.** A command moves to the native list only when the parity
   suite (`scripts/parity.ts --suite`, extended from kernel requests to porcelain output, text and `--json`) agrees
   on every repository shape. CI runs the suite against both implementations on every change to either. If they
   ever disagree, the command goes back to the fallback.
4. **Writes, dispatch and anything with authority stay TypeScript** until a later decision. The native list starts
   with show and check commands that read only the kernel: stats, punchlist, atlas, register, verify --pure.

## How it is shipped

| Install | What you get | Speed |
| --- | --- | --- |
| A release binary (the tag's `hs-<platform>`) | hsr front door with the compiled TypeScript hs inside one archive | native for the native list |
| `bun install github:…#vX` (Kyrie's pin today) | the TypeScript hs; `hs accelerate` downloads that tag's hsr for this platform, checks it against the release's SHA256SUMS, and keeps it under the cache | TypeScript until `hs accelerate` runs, then native |
| npm, if the owner decides to publish | `@needlestack/hs` with `@needlestack/hs-<platform>` optional dependencies, as esbuild and biome do | native with no extra step |

- **One version.** hsr and hs come from one tag and one revision, and `hs --version` names both. The front door
  refuses a TypeScript hs from another revision rather than mixing them. needle already refuses mixed code.
- **The network is used only by an explicit `hs accelerate`.** No command downloads anything on its own.
- **No vendored binaries in the repository.** Release builds them: `cargo build --release` for linux x64/arm64,
  darwin x64/arm64 and windows x64, beside the Bun builds in `release.yml`.
- **hsr moves into this repository** as `crates/hsr`, so one change can update both sides and the parity suite
  together. Today it lives in a separate working directory with no commits.

## Order

1. Move hsr into `crates/hsr` and run the parity suite in CI. Nothing ships yet.
2. Export the registry as JSON, and extend parity to porcelain output for the first five commands.
3. Add the front door with the native list, and build it in release.
4. Add `hs accelerate` for Bun-installed users.
5. Publish to npm only if the owner decides to.

## Not decided here

- Publishing to npm. Declined on 23 December 2026: [GitHub releases, not npm](../decisions/2026-12-23-github-releases-not-npm.md).
- A warm kernel per repository (NS-337). It is complementary: it would make the TypeScript fallback fast for
  repeated calls, but it needs a process that outlives a command.
