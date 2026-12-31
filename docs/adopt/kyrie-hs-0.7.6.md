# Kyrie from hs 0.3.20 to 0.7.6

30 December 2026 (NS-1053; before it NS-1012, for 0.6.0). Kyrie's shadow job installs hs at a commit written in `.github/workflows/haystack-shadow.yml`, so nothing released since 0.3.20
reaches it. [kyrie-hs-0.7.6.patch](kyrie-hs-0.7.6.patch) changes two lines. It was sent as their pull request 107 on 30 December, after 106 was merged.

## The two lines

- **The pinned commit**, to v0.7.6.
- **One more input** of `[provider.native]`: `node_modules/.cache/kyrie-features/runs.json`. Their provider reads there which proof failed on its last run, and hs keeps a provider's answer
  while its inputs are the same. Without it hs goes on saying what was so before the run. It needs 0.7.6: older versions pass over an input under `node_modules` without a word (NS-1056).

## What was run

The line as it stands in the patch (`bun install --global …#cdec31c3…`), on a fresh clone of the branch of pull request 106, merged with their main at 9be970fe8e, on a Mac.

| | |
| --- | --- |
| `hs provider check --name native --no-worktree` | ready |
| `hs shadow --adoption` | exit 0: hs and the native gate both pass, 9 s |
| `hs adopt parity` | 12 cases, no disagreement, 135 s with other work beside it (76 s alone, with a build of the same code) |
| `hs shadow report --gate-readiness` | exit 1, "1 of 5 revisions observed", as in any new window |
| `hs verify` | passes, 0.8 s |
| `hs lint` | no error |
| A proof recorded as passed, failed, passed | `hs verify` passes, fails, passes |

On Linux the pull request's own `shadow` job ran it: ready, both gates pass, 6 s for hs's steps. Parity runs there on the first push to their main. The job is told not to fail the build (`continue-on-error`).

## What changes for them

- **The window starts again.** hs drops observations made by another version, so gate readiness needs five new revisions.
- **What failed on its last run is told by the next `hs verify`**, and is gone from the one after it is mended.
- **Warnings are more:** `hs lint` names 8 pins whose test stands under another group than they say, with the name to give ([kyrie-test-names.md](kyrie-test-names.md)). They fail nothing.
- What answers differently from version to version is under [When you update](../adopt.md#when-you-update).

## Judging an adopter's state

Use a fresh clone. Ours of long standing failed `hs verify` and their native gate, because both read the test runs recorded in it; their main passes.
