# Kyrie from hs 0.3.20 to 0.6.0

Replaced by [the draft for 0.7.6](kyrie-hs-0.7.6.md), which was sent. Never sent itself.

29 December 2026 (NS-1012). Kyrie's shadow job installs hs at a commit written in `.github/workflows/haystack-shadow.yml`, so nothing released since 0.3.20
reaches it. [kyrie-hs-0.6.0.patch](kyrie-hs-0.6.0.patch) changes that one line. It is a draft: it goes to them when pull request 106 is settled.

## What was run

Both released binaries, each on its own copy of a fresh clone of Kyrie at 7f76df44f, on a Mac.

| | 0.3.20 | 0.6.0 |
| --- | --- | --- |
| `hs provider check --name native --no-worktree` | not run | ready, 12 checks |
| `hs shadow --adoption` | exit 0 | exit 0: hs and the native gate both pass |
| `hs adopt parity` | in their CI: no disagreement reported | 12 cases, no disagreement, 70 s |
| `hs shadow report --gate-readiness` | exit 1, too few revisions | the same |
| `hs verify`, first run | passes, 12 s | passes, 10 s |
| `hs lint` | 0 errors, 38 warnings | the same |

The line in the patch was run as it stands (`bun install --global …#5d240ca6…`) and gives hs 0.6.0. It was not run on Linux, where their job runs.

## What changes for them

- **The window starts again.** hs drops observations made by another version ("earlier observation dropped: hs version changed"), so gate readiness needs five new
  revisions. Their job ran ten times in the seven hours before this was written.
- **No setting changes.** Their `.haystack` is read as before, with the same warnings.
- **Reads show the newest register**, also in a checkout where a test has failed, and say so (NS-1004).
- **A week's counts are whole** after `hs facts refresh register`, which reads one version a day where many commit (NS-1003, NS-1006). The first time takes 100 s.

## Judging an adopter's state

Use a fresh clone. Ours of long standing failed `hs verify` and their native gate, because both read the test runs recorded in it; their main passes.
