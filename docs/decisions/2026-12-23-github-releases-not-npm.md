# hs ships through GitHub releases, not npm

2026-12-23. NS-348 asked whether to publish hs to npm with a package per platform, so that a fast hs needs no extra step. The owner: it sounds
heavy, and GitHub can distribute it.

## Decided

1. **No npm package.** GitHub releases are how hs is distributed. Nothing new is built for this: `install.sh` has fetched the native `hs` and the
   TypeScript one beside it, checked against SHA256SUMS, since NS-346, and `hs update` replaces them.
2. **`bun install github:…#SHA` stays** for a repository that wants hs pinned in its own files, as Kyrie does. It is the TypeScript hs.

## Measured, v0.3.21 on an M-series Mac, median of 7

The whole install from the release took 3.7 s, with no step after it. In a copy of Kyrie:

| | from the release | `bun install` from GitHub |
| --- | --- | --- |
| `hs stats` | 20 ms | 78 ms |
| `hs register` | 60 ms | 120 ms |
| `hs verify`, nothing changed | 183 ms | 255 ms |

Ask again if someone who cannot use `install.sh` wants hs.
