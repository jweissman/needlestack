# Kyrie's shadow job without the paintings

30 December 2026 (NS-1053). A draft: [kyrie-shadow-checkout.patch](kyrie-shadow-checkout.patch) goes on top of their pull request 107, and is sent once that is merged or closed.

Of the 2 min 35 s their shadow job took on pull request 107, 2 min 14 s was the checkout. It is not the history that is large: all 12,480 commits, without the files' contents, are 19 MB and
come in 2 s. It is `assets/`, 2.4 GB at the tip. The jobs of their `ci.yml` leave that folder out already, and the patch gives the shadow job the same lines. `fetch-depth: 0` stays, for hs
reads every commit.

| On a Mac, with hs 0.7.6 and main at e89f686e0e | |
| --- | --- |
| Clone and checkout without `assets/` | 14 s, 217 MB |
| `hs provider check`, `hs shadow --adoption`, `hs verify` | pass, as with it |
| `hs adopt parity` | 12 cases, no disagreement, 68 s |
| Contents fetched later, as something asked for them | none |

Not tried in GitHub Actions yet. A provider or native gate that comes to read `assets/` would not find it there.
