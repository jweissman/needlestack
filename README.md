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

## Try the loop

[`examples/widget-repo`](examples/widget-repo) is a tiny Bun library with real
tests, a Markdown register, a pin, a ratchet and an inert landing script.

```sh
R="--root examples/widget-repo"

# Haystack alone: no Space Needle needed
bun run hs -- $R capabilities
bun run hs -- $R explain register
bun run hs -- $R register --state open
bun run hs -- $R verify                 # register + pins + ratchets

# Space Needle: durable jobs over the runner protocol
bun run needle -- $R                    # orient
bun run needle -- $R task "run the tests"
bun run needle -- $R run land           # held: needs write authority
bun run needle -- $R run verify
bun run needle -- $R job 1
bun run needle -- $R tick               # run due Needlefile schedules
bun run needle -- $R serve              # daemon + project page on :7427

# A local model as pilot (LM Studio or any OpenAI-compatible endpoint)
bun run needle -- $R task --pilot local "check the tests and list open P1 defects"
```

`needle` keeps its store in `.needle/` beside the repository. Once that exists,
direct `hs` runs phone home through `.needle/spool.ndjson`, or over HTTP when
`HAYSTACK_TELEMETRY` points at a running `needle serve`.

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
