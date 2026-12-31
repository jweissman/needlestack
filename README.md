# haystack (`hs`)

**A to-do list that lives in your repository, and knows whether the work was really done.**

Write down what is wrong and what you want in one sentence each. `hs` keeps the list as a Markdown table beside your
code, tells you what to do next and why, and ties each promise you make to the test that proves it. When a later change
breaks one, it says which. You, your team and your agents all ask the same list.

[Install](#install) · [Tutorial: ten minutes, from nothing](docs/tutorial.md) · [Getting started, in a repository you have](docs/getting-started.md) · [The manual, by task](docs/manual.md) · [Five minutes](#five-minutes) · [Every command](https://jweissman.github.io/needlestack/), with the recording of what follows

## From a complaint to a kept promise

This is [`examples/orchard`](examples/orchard), a small fruit shop. Something is wrong, so write it down:

```console
$ hs bug 'The till sells half an apple' --capability basket --pri P1
✓ OR-11 filed: P1 defect in docs/register.md
$ hs defects list
OR-5  P1  open   store   Loading "apple:x" makes a basket with NaN apples
OR-6  P2  open   receipt Receipt columns drift when a count has four digits
OR-11 P1  open   basket  The till sells half an apple
```

Fix it with a test, and add one line to the feature list that ties the promise to that test (a *pin*):

```markdown
- pin: only whole fruit is sold → test/basket.test.ts › half a fruit is refused
```

Check that every promise about baskets is true, then close the item with the reason:

```console
$ hs check basket
✓ CHECK  orchard · basket
  promises ✓ 3 of 3 proved · in 1 capability
  specs    1 run in 0.1 s
$ hs set OR-11 --state closed --reason 'whole fruit only, and a test says so' --apply
set OR-11 state open → closed: whole fruit only, and a test says so
```

Months later a tidy-up renames that test. The tests still pass; the promise has lost its proof, and `hs verify` says so:

```console
$ hs verify
✗ verify: 1 thing no longer holds

  ✗ only whole fruit is sold  (pin basket/only-whole-fruit-is-sold)
      its test is gone: test/basket.test.ts › half a fruit is refused
```

`hs verify` is quick because it checks that each named test is there; `hs check` runs the tests.

## Every day

```sh
hs                    # where things stand, in a few lines
hs bug "…"            # something is wrong: file it
hs feature "…"        # something is wanted: file it
hs note -m "…"        # a grumble, for somebody to sort out later
hs decide "…" --because "…" --apply      # a ruling and its reason, kept in a log
hs next               # up to four next steps, each with its reason

hs defects list       # what is broken, one a line; hs features list is what is wanted
hs show NAME          # an item, a file, a lane, a decision: anything hs has a name for
hs set ID --pri P1 --apply       # change it, or close it with a reason
hs show NAME          # all that is known of an item, a part of the product or a word hs uses
hs context PATH       # what to know before you change a file

hs verify             # is each promise's test still there, and has any number got worse? Run it on every push
hs check              # is every promise true? Runs the tests that prove them; --within 60 for a minute's worth
hs atlas              # the feature list, and where the work is on it
hs sprint             # what was planned for these weeks, and how far it is
hs help               # one screen of what you may want to ask or do; hs help all has every command
```

A command that changes more than one line of the list shows what it would do, and does it with `--apply`.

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
curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.8.1/install.sh | sh
```

Or from source with Bun, pinned to a tag or a commit, never a branch:

```sh
bun install --global github:jweissman/needlestack#v0.8.1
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
shows it on a 3,466-row register; [Adopting hs](docs/adopt.md#1-install-then-look-before-configuring-anything) walks through it.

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

## Your agent, on the same list

```sh
hs mcp setup          # shows the file that connects an agent to this repository; --apply writes it
hs mcp check          # starts the server as that file says, and tells you whether it answers
```

The agent then asks what is next, reads the brief on an item and checks its own work with the same commands you do. It
only reads until you grant more: [hs for your agent](docs/haystack/mcp.md).

## Landing many branches

When several branches are ready at once, `hs` stacks them, gates the batch once, and splits a batch that fails until it
finds the branch that broke it. The good ones land; the bad one stays in the queue with its failing test named. Four
branches on a copy of Kyrie, a large public repository, one of which broke its arithmetic rules
([the whole replay](docs/adopt/kyrie-landing-replay.md)):

```console
$ hs landing enqueue quotient-spec,rules-arith,readme-landing,arith-comment --batch --apply
$ hs landing run --apply
[+ 27s] gate land: fails in 16.2s
[+ 29s] bisect: gating 2 of 4 lanes (quotient-spec, rules-arith)
[+ 59s] Q-b1d5b1  PARTLY landed: quotient-spec, readme-landing, arith-comment landed; LEFT OUT rules-arith
        (fails gate land: repo:rules: (fail) arithmetic > takes a product before a sum); trunk green
```

The gate is yours: `[gate.land]` names your own checks, run the same way on a laptop and in CI.
[Start with landing](docs/adopt.md#try-landing-with-your-existing-check) needs nothing else here, and
[If you already have a landing script](docs/adopt.md#if-you-already-have-a-landing-script) says what stays yours.
`hs lane add ID` makes a working copy for one item, and `hs release` says whether the next release is ready.

## This repository

needlestack builds `hs` with `hs`. The backlog is [docs/register.md](docs/register.md), the feature list is
[docs/atlas.md](docs/atlas.md), and the current mission is in [docs/missions.md](docs/missions.md). To work on it,
start with [CLAUDE.md](CLAUDE.md).

`needle` (agents on register items) and `pals`, the small companions, were retired on 2026-12-17
([needle](docs/decisions/2026-12-17-retire-needle.md), [pals](docs/decisions/2026-12-17-retire-pals.md)); the
`needle-final` and `pals-final` tags hold them.

## Licence

MIT. See [LICENSE](LICENSE).
