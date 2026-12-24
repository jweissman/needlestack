# haystack (`hs`)

**Gate batches of branches and check the claims your repository makes about itself.**

[Start with landing](docs/adopt.md#try-landing-with-your-existing-check) or [start with checks and a register](docs/adopt.md#1-install-then-look-before-configuring-anything).

Queue the branches that are ready. `hs` stacks them, gates the batch once, and when the batch fails it splits it
until it finds the branch that broke it. The good ones land; the bad one is named with its failing test and stays in
the queue until someone fixes or drops it. This run used four branches on a copy of
Kyrie, a large public repository, one of which broke its arithmetic rules
([the whole replay](docs/adopt/kyrie-landing-replay.md), which reruns in about two minutes):

```console
$ hs landing enqueue quotient-spec,rules-arith,readme-landing,arith-comment --batch --apply
queued Q-b1d5b1: quotient-spec → rules-arith → readme-landing → arith-comment onto main
$ hs landing run --apply
[+ 27s] gate land: fails in 16.2s
[+ 29s] bisect: gating 2 of 4 lanes (quotient-spec, rules-arith)
[+ 31s] bisect: gating 1 of 4 lanes (quotient-spec)
[+ 44s] bisect: gating 3 of 4 lanes (quotient-spec, readme-landing, arith-comment)
[+ 59s] Q-b1d5b1  PARTLY landed: quotient-spec, readme-landing, arith-comment landed; LEFT OUT rules-arith
        (fails gate land: repo:rules: (fail) arithmetic > takes a product before a sum); trunk green
$ hs landing
 1. Q-ad0eb8  failed  rules-arith
      failed: repo:rules: (fail) arithmetic > takes a product before a sum, and parentheses group
      next: fix it, then hs landing resume Q-ad0eb8 --apply
```

The gate is yours: `[gate.land]` names your own checks, run the same way on a laptop and in CI. If you already land
through a script of your own, `hs landing` can show your queue beside its own, and
[If you already have a landing script](docs/adopt.md#if-you-already-have-a-landing-script) says, script by script,
what `hs` does for you and what stays yours.

## Watch a check fail and recover

Orchard links its dozen-fruit discount claim to a named test and caps the number of TODO markers.
The recording starts with a passing verify, then renames the test and adds a TODO.
`hs verify` reports both changes. After restoring the files, `hs validate price` runs the pricing proofs.

```console
$ hs verify
✗ verify: 2 things no longer hold

  ✗ a dozen is a tenth off  (pin price/a-dozen-is-a-tenth-off)
      its test is gone: test/basket.test.ts › a dozen of one fruit is a tenth off

  ✗ todos rose 1 → 2, and may only fall  (ratchet todos)
```

A pin can hold by reference when the named test exists. Use `hs validate` to run the proof.
Detecting a missing register identity requires a configured census.

The full documentation, with a page for every command, is at **https://jweissman.github.io/needlestack/**.

## Install

Install the standalone release on Linux or macOS. It requires Git.
The [release guide](docs/release.md) covers Windows x64 downloads.

```sh
curl -fsSL https://github.com/jweissman/needlestack/releases/latest/download/install.sh | sh
```

Later, `hs update` (or `hs --update`) replaces it with the newest release. It checks what it downloads, ends running `hs mcp` servers, and
waits for work under way.

Or pinned to a release, as CI should be:

```sh
curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.5.0/install.sh | sh
```

Or from source with Bun, pinned to a tag or a commit, never a branch:

```sh
bun install --global github:jweissman/needlestack#v0.5.0
hs --version
```

[docs/release.md](docs/release.md) covers pinning and upgrades.

## Five minutes

```sh
cd your-repo
hs                    # where things stand; works before any configuration
hs init               # what hs found: your register, your scripts, your CI. Writes nothing.
hs init --apply       # keep the proposed .haystack (with a landing gate), add a "haystack" script and CI; your own scripts are left alone
hs verify             # run it on every push
```

Connect an existing planning source through a provider, use your checks in a Haystack gate, or display an external
landing queue through an adapter. [What you get on day one](docs/adopt.md#what-you-get-on-day-one-with-nothing-replaced)
shows it on a 3,466-row register; [Adopting hs](docs/adopt.md) walks through it.

## The ideas

| Idea | What it is | Looks like |
| --- | --- | --- |
| **register** | one list of what is wrong and what is wanted, in your own words | a Markdown table: `\| OR-5 \| loading "apple:x" gives NaN \| defect \| open \| P1 \|` |
| **pin** | a claim about the product, tied to the test that proves it | `- pin: a dozen is a tenth off → test/basket.test.ts › a dozen of one fruit is a tenth off` |
| **ratchet** | a number that may only move one way from today | `[ratchet.todos] command = "grep -rho TODO src \| wc -l"` |
| **boundary** | which parts of the code may import which | `[boundary.layers] allow = { ui = ["core"], core = [] }` |
| **gate** | a named rule over all of these, the same on a laptop and in CI | `[gate.land] requires = ["pins", "ratchets", "repo:test"]` |
| **support task** | your own commands, by name, run the same way by everyone | `[support.test] command = "bun test"` |

Each idea has its own page in [docs/haystack/](docs/haystack/README.md), and `hs help ideas` explains them in the
terminal. [`examples/orchard`](examples/orchard) is a small shop that uses all of them.

## One step at a time

Every step is worth having without the next.

| Step | Do | You get |
| --- | --- | --- |
| 0 | `hs` | your register read in its own words, and recent flow from git |
| 1 | `hs init --apply` | a `.haystack`, and `hs verify` in your checks |
| 2 | `hs verify` on every push | a register that can't rot, and pins that always name a real test |
| 3 | one `[ratchet.*]` | one number that can only get better |
| 4 | a feature list with a few pins | a feature list that checks itself |
| 5 | a `[boundary.*]` | the architecture you intend, held |

[Batch landing](docs/adopt.md#try-landing-with-your-existing-check) has its own setup path using `[gate.land]` and your existing checks.

## Everyday commands

```sh
hs                    # where things stand, in a few lines
hs next               # up to four next steps, each with its reason
hs verify             # the first gate: is each claim's test still there, and has any number got worse?
hs check              # is every claim true? verify, then the specs your feature map names; --within 60 for a minute's worth
hs register --where "kind = defect and pri <= P1"
hs atlas              # where the work is on the feature list; hs atlas --all prints it whole
hs landing enqueue A,B --batch --apply   # queue ready branches; hs landing run --apply gates and lands them
hs landing            # the queue: what waits, what failed and why, with each next step
hs lane add ID        # a working copy for one item; hs land --dry-run predicts its landing
hs decide             # the questions waiting for a person's ruling
hs decisions          # the log of rulings, newest first
hs release            # what the next release would hold, and whether it is ready
hs site --serve        # the same, as a read-only local page on 127.0.0.1: status, sprint, landing, lanes, register, docs
hs help               # every command, by group
```

## This repository

needlestack builds `hs` with `hs`. The backlog is [docs/register.md](docs/register.md), the feature list is
[docs/atlas.md](docs/atlas.md), and the current mission is in [docs/missions.md](docs/missions.md). To work on it,
start with [CLAUDE.md](CLAUDE.md).

`needle` (agents on register items) and `pals`, the small companions, were retired on 2026-12-17
([needle](docs/decisions/2026-12-17-retire-needle.md), [pals](docs/decisions/2026-12-17-retire-pals.md)); the
`needle-final` and `pals-final` tags hold them.

## Licence

MIT. See [LICENSE](LICENSE).
