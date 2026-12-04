# Needlestack

Needlestack is an experimental engineering air-traffic-control platform. It
has three tools, each useful alone:

- **Haystack (`hs`)** knows. It is one repository's record and gates:
  - the register, atlas, pins, ratchets and gates;
  - a health meter over defects, features and debt;
  - the repository's own support tasks;
  - a read-only view of neighbouring repositories (`hs fleet`).
- **Needle (`needle`)** acts. It is the operator:
  - it puts agents to work on register items, and reviews and applies what they produce;
  - it runs schedules;
  - it works across a fleet of repositories, where each one's posture allows.
- **Pals (`pals`)** talk. They are small companions in a shared room (full screen in a terminal, or a page). They:
  - read what tools publish;
  - remember your conversations;
  - keep their own spaces.
  They never operate anything.

Each has its own README: [apps/haystack](apps/haystack/README.md),
[apps/needle](apps/needle/README.md) and
[apps/pals](apps/pals/README.md). Why the split is drawn this way:
[docs/decisions/2026-12-03-each-tool-alone.md](docs/decisions/2026-12-03-each-tool-alone.md).

The early design keeps execution close to the repository. Space Needle should
coordinate; Haystack should resolve and execute the repository's own procedure.

## Start here

```sh
bun install && bun link        # puts hs, needle and pals on your PATH
cd your-repo && hs stats       # works before any configuration: hs reads what is already there
hs init                        # what it found: your register in its own words, script/support, CI (--apply keeps it)
```

- **You have a repository with its own bugs file and its own `script/support`:**
  read [Adopting hs](docs/adopt.md). It's a ten-minute walk through
  [`examples/kestrel`](examples/kestrel), checked end to end.
- **You want the whole loop (a register, gates, an agent fixing a defect):** see
  [Try the loop](#try-the-loop).
- **You're working on needlestack itself:** start with
  [`CLAUDE.md`](CLAUDE.md#working-in-needlestack-read-this-first-if-you-arrive-cold),
  `bun bin/hs stats` and `bun bin/needle next`.

Every tool finds its repository by walking up to `.haystack`, `Needlefile` or
`.git`, so it works from any subdirectory.

## The ideas haystack is built on

A repository already knows a lot about itself, scattered across a bugs file,
its tests, its CI and its baseline files. Haystack reads those files and makes
the knowledge **checkable**. Markdown stays the database and git stays its
history; every verdict cites the rows and files it came from, and nothing
Haystack derives is written back as a second source of truth.

| Idea | What it is | Looks like | Checked by |
| --- | --- | --- | --- |
| **register** | one list of what is wrong and what is wanted, in your own words and states | a Markdown table: `\| OR-5 \| loading "apple:x" gives NaN \| defect \| open \| P1 \|` | `hs lint`, `hs verify` |
| **pin** | a **claim** about the product, bound to the **proof** that it holds | under a capability in the atlas: `- pin: a dozen is a tenth off → test/basket.test.ts › a dozen of one fruit is a tenth off` | `hs verify` (does that test still exist, and was it passing?) and `hs pins --run` |
| **ratchet** | a number that may only move one way, from a saved baseline; at zero it is an existence test | `[ratchet.todos] command = "grep -rho TODO src \| wc -l"` with `compare = "nonincreasing"` | `hs verify`; `--update` only tightens |
| **boundary** | the architecture as a ratchet over a *set*: which modules may import which, no cycles, no growing knots | `[boundary.layers] modules = { core = "src/core/**", ui = "src/ui/**" }` and `allow = { ui = ["core"], core = [] }` | `hs boundaries`, `hs verify` |
| **measure** | a number with history, watched and not judged | `[measure.source_lines] command = "…"` | `hs measure`, `hs trend NAME` |
| **gate** | a named policy over all of the above, the same locally and in CI | `[gate.land] requires = ["pins", "ratchets", "register: no open P0", "repo:test"]` | `hs gate land` |
| **support task** | your own commands, by name, run the same way by people, CI and agents | `[support.test] command = "bun test"` | `hs test` |

Ratchets come in kinds:
- a **count** (TODOs, lint warnings);
- a **floor** (passing tests, coverage);
- a **size** (the longest file, bundle bytes);
- an **existence** test at zero (no `console.log` in `src`);
- a **boundary** (imports between modules).

[`examples/orchard`](examples/orchard) has one of each, and its journeys
([`e2e/journey.e2e.test.ts`](e2e/journey.e2e.test.ts)) walk through them.

Each idea has a page of its own in [docs/haystack/](docs/haystack/README.md):
the experience, why it's worth having alone, and how it composes.

On top of these sit the views that use them:
- `hs health` meters defects, features and debt;
- `hs kanban` is a board;
- `hs sprint plan` and `hs sprint cycle` organise the work in streams;
- `hs doctor`, `hs guru` and `hs tutor` are people in the tool;
- `hs burnzone` and `hs warden` keep work moving unattended, with no flags
  ([work](docs/haystack/work.md)).

## Adopt it one rung at a time

Each rung is one command or one block of `.haystack`, and is useful without the
next. `hs tutor` tells you which rung you are on, with a snippet made from your
repository.

| Rung | Do | You get |
| --- | --- | --- |
| 0 | `hs stats` in any repository, with no configuration | your register read in its own words, flow from git, what hs would set up (`hs init`) |
| 1 | `hs init --apply` | a `.haystack` that names your register and support script, and `hs verify` wired first into your fast check and CI |
| 2 | `hs verify` on every push | the register can't rot: duplicate ids, unknown states and broken references fail fast; every pin still names a real test |
| 3 | one `[ratchet.*]`, adopted at today's value | one thing that can only get better from today |
| 4 | an atlas with a few `- pin:` lines | your feature list checks itself: a renamed or deleted test fails verify |
| 5 | a `[boundary.*]`, adopted with `hs boundaries --adopt` | the architecture you mean, held: known crossings may only shrink |
| 6 | a `[gate.*]`, `[stream.*]` and `hs sprint plan --apply` | one policy for landing, and a sprint planned by severity × prevalence |
| 7 | needle and pals | agents working items in lanes, and company that reads your sheets |

The everyday commands:

```sh
hs stats              # where things stand: the meter, the sprint, flow, next best, last gates
hs verify             # register + pins + ratchets + boundaries: the cheap first gate
hs register --where "facet = defects and pri <= P1"    # the register, by a selector
hs atlas --items      # the feature map with the register rolled up onto it
hs boundaries         # imports that cross a line, files that knot together
hs validate NS-12     # run the proofs one item claims: is it still true?
hs baselines          # every held number already checked in, and whether a ratchet gates it
hs doctor             # what to fix now, and what to look at
hs test · hs land X   # your own support tasks by name
```

`hs` with no arguments prints the journey, `hs ideas` prints the ideas, and
`hs help all` prints every command.

## needle: the project front door

```sh
needle                        # orient: in flight, attention, recent, plan, schedules, runners
needle report --pilot local   # a short brief; the model summary is marked as inference
needle plan | needle next     # initiatives and the next best work, with reasons
needle sessions               # agents at work; MCP and hs sessions with their last call
needle messages --follow      # the project room
needle support test           # trigger a support task as a durable job
needle serve --actor          # daemon: page on :7427, schedules (steer, report), a local agent actor
needle steer --follow         # dispatch the next agent-owned item; needle patch / apply --close --commit
needle mcp --grant read,message                                   # the same, for any agent harness
```

## pals: small friends that read and post

Pals are named characters (🐸 jolly-frog) that wake on a cron, read the local
[postbox](docs/rfc/0001-postbox.md), and post. They take no actions.

```sh
pals new --animal frog --voice jokes --cron "0 * * * *"         # a cute frog that tells jokes
pals new --animal owl --voice digest --reads "haystack/*"       # summarises what Haystack published
pals new --animal otter --voice model --endpoint http://127.0.0.1:1234/v1 \
  --model openai/gpt-oss-20b --reads "*" --brief "Say the one thing that deserves my attention."
pals room                     # everyone at once: /news, /news 3 (they talk that story over), /review, /help
pals review                   # they look over the backlog; READY: ID — why goes to Haystack (hs intake --apply)
pals names --apply            # each pal picks its own name
pals daemon &                 # wake whoever is due
pals                          # who lives here, and your inbox
pals post --to jolly-frog "hello"
hs publish                    # Haystack's reports onto the shelf (or a needle `publish` schedule)
```

Outlets: `postbox` (default), `stdout`, `notify` (macOS notifications),
`slack` (a webhook URL you put in `PALS_SLACK_WEBHOOK`).

## Try the loop

[`examples/widget-repo`](examples/widget-repo) is a tiny Bun library with real
tests, a Markdown register, a pin, a ratchet and an inert landing script.
`bun run test:live-agent` stages its defect WG-1 and has needle get it fixed by
Claude Code end to end; without the flag, `bun test` runs the same loop with a
scripted fixer.

## Needlestack manages itself

This repository is a needlestack project: see [`.haystack`](.haystack),
[`Needlefile`](Needlefile) and the register in [`docs/register.md`](docs/register.md).

```sh
bun run needle                          # orient on needlestack itself
bun run hs register --state open        # the backlog
bun run needle serve --actor            # tower + page on :7427 + a local agent actor
bun run needle dispatch --item NS-15     # work, not a model: the worker's profile decides (NS-125)
bun run needle patch 14 && bun run needle apply 14
bun run needle mcp --grant read,message # Space Needle as an MCP server for any agent harness
```

Today each agent job runs in a disposable copy and returns a patch that a person
applies (or `hs land` lands). The accepted replacement is a few leased
[workstations](docs/design/2026-12-01-workstations.md) per repository (NS-145).
Read [the security posture](docs/decisions/2026-11-30-agents-and-dogfooding.md#security-posture)
before pointing this at goals you did not write.

## Tests

```sh
bun run verify        # unit + end-to-end (real CLIs, git fixture, no network) + typecheck
bun run test:live     # the same loop piloted by a local model; needs LM Studio on :1234
```

The end-to-end suite lives in [`e2e/`](e2e). Each scenario copies the fixture
into a fresh git repository and drives only the `needle` and `hs` CLIs.

## Configuration

[`examples/widget-repo/.haystack`](examples/widget-repo/.haystack) defines
repository-local executable capability. [`examples/widget-repo/Needlefile`](examples/widget-repo/Needlefile)
defines the repository identity and the connections Space Needle may observe.

Both files use TOML in this first sketch. The formats are separate by design:
Haystack can work without Space Needle, and Space Needle need not own local
execution.

## Repository shape

```text
apps/haystack/       `hs`: register, pins, ratchets, boundaries, gates, health, sprints, the steward
apps/needle/         `needle`: the operator (jobs, agents, lanes, schedules, the fleet, the page)
apps/pals/           `pals`: the household, the room, the page
packages/postbox/    the shared runtime: postbox, lobby, names, cron
packages/protocol/   configuration and runner-protocol types
packages/lang/       the needle language (selectors today)
examples/            orchard (every widget), kestrel (adoption), widget-repo (the agent loop)
e2e/                 end-to-end tests over the real CLIs
docs/                product and protocol notes
```

Start at [the documentation home](docs/index.md). It says which documents
govern when they disagree, and separates product intent, invariants, sketches
and open research. What to build next is not written here: run `needle next`,
or read the register.

## Licence

MIT. See [LICENSE](LICENSE).
