# haystack (`hs`)

**The evidence for what your repository claims, from the files it already has.**

Your repository already knows a lot about itself, scattered across a bugs file, its tests, its CI and its baseline
files. `hs` reads them and makes that knowledge checkable:

- what is wrong and what is wanted;
- which claims still hold, and the test that proves each one;
- which numbers may only get better;
- whether a change may land.

Markdown stays the database and git stays its history. Every verdict cites the rows and files it came from, and `hs`
never writes back a second source of truth. It needs no server.

```console
$ hs stats        # where things stand, before any configuration
$ hs init         # what hs found here: your register in its own words, your scripts, your CI
$ hs verify       # the cheap first gate: register, pins, ratchets, boundaries
```

Docs: **https://jweissman.github.io/needlestack/**, including a page for every command.

## Install

A release binary (linux, macOS, windows; no Bun needed):

```sh
curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.0/install.sh | sh
```

Or from source with Bun, pinned to a tag or a commit, never a branch:

```sh
bun install --global github:jweissman/needlestack#v0.3.0
hs --version
```

Pinning and upgrades are covered in [docs/release.md](docs/release.md).

## Five minutes

```sh
cd your-repo
hs stats              # works with no configuration: hs reads what is already there
hs init               # a proposed .haystack; nothing is written without --apply
hs init --apply       # keep it, and put hs verify first in your fast check and CI
hs verify             # run it on every push
```

If your repository has its own planning scripts, hs adopts them as a provider rather than reading beside them. See
[Adopting hs](docs/adopt.md), a ten-minute walk through [`examples/kestrel`](examples/kestrel).

## The ideas

| Idea | What it is | Looks like |
| --- | --- | --- |
| **register** | one list of what is wrong and what is wanted, in your own words and states | a Markdown table: `\| OR-5 \| loading "apple:x" gives NaN \| defect \| open \| P1 \|` |
| **pin** | a claim about the product, bound to the test that proves it | `- pin: a dozen is a tenth off → test/basket.test.ts › a dozen of one fruit is a tenth off` |
| **ratchet** | a number that may only move one way from a saved baseline | `[ratchet.todos] command = "grep -rho TODO src \| wc -l"` |
| **boundary** | which modules may import which: no cycles, no growing knots | `[boundary.layers] allow = { ui = ["core"], core = [] }` |
| **gate** | a named policy over all of the above, the same locally and in CI | `[gate.land] requires = ["pins", "ratchets", "repo:test"]` |
| **support task** | your own commands, by name, run the same way by people, CI and agents | `[support.test] command = "bun test"` |

`hs ideas` explains each one, and each has a page in [docs/haystack/](docs/haystack/README.md).
[`examples/orchard`](examples/orchard) uses every one.

## Adopt it one rung at a time

Each rung is useful without the next. `hs tutor` tells you which rung you are on.

| Rung | Do | You get |
| --- | --- | --- |
| 0 | `hs stats` | your register read in its own words, and flow from git |
| 1 | `hs init --apply` | a `.haystack`, and `hs verify` wired into your checks |
| 2 | `hs verify` on every push | the register can't rot, and every pin still names a real test |
| 3 | one `[ratchet.*]` | one thing that can only get better from today |
| 4 | an atlas with a few pins | a feature list that checks itself |
| 5 | a `[boundary.*]` | the architecture you mean, held |
| 6 | a `[gate.*]` | one policy for landing, locally and in CI |

## Everyday commands

```sh
hs stats              # where things stand
hs verify             # the cheap first gate
hs register --where "facet = defects and pri <= P1"
hs atlas --items      # the feature map with the register rolled up onto it
hs lane new ID        # a working copy for one item; hs land --dry-run predicts its landing
hs land LANE          # stack lanes on trunk, gate the batch once, fast-forward
hs sprint retro       # what the sprint did, before the next one starts
hs help all           # every command, by group
```

## This repository

needlestack builds hs with hs. The backlog is [docs/register.md](docs/register.md), the feature map is
[docs/atlas.md](docs/atlas.md), and the current mission is in [docs/missions.md](docs/missions.md). Working on it?
Start with [CLAUDE.md](CLAUDE.md).

Two companion tools live here too, and are frozen while hs comes first
([decision](docs/decisions/2026-12-09-haystack-alone.md)):

- [`needle`](apps/needle/README.md): the operator, putting agents to work on register items;
- [`pals`](apps/pals/README.md): small companions that read what the tools publish.

## Licence

MIT. See [LICENSE](LICENSE).
