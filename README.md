# Needlestack

Needlestack is an experimental engineering air-traffic-control platform. Its
first two tools are:

- **Haystack (`hs`)** — a local repository appliance that gives people and
  agents one stable way to inspect pins and ratchets, run support operations,
  and land changes.
- **Space Needle** — an always-on repository observer and coordinator. It will
  track incoming work, accumulate repository intelligence, and dispatch work
  through local or cloud runners.

The early design keeps execution close to the repository. Space Needle should
coordinate; Haystack should resolve and execute the repository's own procedure.

## Install

```sh
bun install && bun link        # puts bin/hs and bin/needle on your PATH
```

Both find their repository by walking up to `.haystack` / `Needlefile`, so they work
from any subdirectory. `hs init` / `needle init` propose configuration for a new repo.

## hs: the repository appliance (works without needle)

```sh
hs stats                      # what is happening: register, flow, initiatives, blockers, gates, metrics
hs recon                      # repository portrait: areas, tests, hotspots, largest files, agent authorship
hs atlas --open --items       # the feature map (docs/atlas.md) with the register rolled up onto it
hs punchlist --why            # open defects in work order: P0s first, then severity × impact
hs lint                       # can every downstream tool read the register and atlas? (verify gates on it)
hs register --state open      # the Markdown register; add/set edit it (dry run unless --apply)
hs verify                     # register + pins + ratchets: the cheap first gate
hs measure                    # pins, ratchets and metrics, cached by declared inputs, with trends
hs trend tests                # one measure by revision
hs metric add NAME --command "..." --inputs "src/**" --apply      # also: pin add, ratchet add
hs repo:test                  # run a support task (hs capabilities lists them)
```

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
bun run needle dispatch --agent claude --follow "fix NS-15 ..."
bun run needle patch 14 && bun run needle apply 14
bun run needle mcp --grant read,message # Space Needle as an MCP server for any agent harness
```

Agents run in a disposable copy and return patches; a person applies them.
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
apps/space-needle/   `needle`: store, coordinator, pilots, schedules, serve, page
packages/haystack/   `hs`: register, capabilities, pins, ratchets, runner mode
packages/protocol/   configuration and runner-protocol types
examples/            the widget-repo fixture
e2e/                 end-to-end tests over the real CLIs
docs/                product and protocol notes
```

Start at [the documentation home](docs/index.md). It separates product intent,
current invariants, interface sketches, and open research. The immediate build
target is [the local control loop](docs/roadmap.md), followed by the first
end-to-end [orderly landing](docs/vertical-slice.md).
