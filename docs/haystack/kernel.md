# The kernel contract

Haystack's plumbing as a few questions over one snapshot (NS-339, NS-341). Porcelain, models and other
tools build on it. Any implementation, the TypeScript `hs kernel` or a Rust `hsr kernel`, must
give the same answers.

**The answers are written down** (NS-384): [conformance/cases.json](../../conformance/cases.json) holds what is asked of a small repository
([conformance/repo](../../conformance/repo)) and the exact answer, with its exit code. It covers every native command, each of their filters and every
operation below; a test fails when one has no case. An implementation passes when `bun scripts/conformance.ts --bin PATH` says so. A change to an
answer is a change to this file: make it with `--update` and read the diff. [scripts/parity.ts](../../scripts/parity.ts) then asks both
implementations the same questions of many other repositories and compares them with each other.

**So are the judgements** (NS-398). A case with `judge` says how that repository is changed (`given`: a text added to a file, put in place of
another, or the file gone) and what `verify` then answers, rule by rule: a pin renamed or skipped, a number that rose, one that could not be read,
a gate that stops at its first failure and one that collects them all. Judging stays inside the implementation. No operation takes readings from its
caller: a verdict must cite what was read, and a caller could hand in what was not.

## The wire

`hs kernel` reads one compact JSON request per line on stdin, and writes one response per line on
stdout, in the order the requests came in.

```text
→ {"id": 1, "op": "items", "args": {"state": "open", "limit": 20}}
← {"id": 1, "ok": true, "snapshot": "8e6c1f1:3f2a9c0d11ab", "result": {"total": 69, "offset": 0, "items": [...]}}
← {"id": 2, "ok": false, "error": {"code": "not_found", "message": "no item NS-999"}}
```

- `id` is echoed back as it was sent (any JSON value; `null` when the line was not JSON).
- `snapshot` is `REVISION:STAMP`. The revision is git's (with `+dirty`). The stamp changes whenever a
  file the snapshot read changes: `.haystack`, the register sources, the atlas. A kernel keeps its
  snapshot warm and rebuilds it only when the stamp moves, so repeated questions are cheap.
- Error codes: `bad_request` (the request or its arguments are malformed), `unknown_op`,
  `not_found`, `failed` (the kernel could not answer). A kernel never exits because of a bad request.
- `hs kernel OP '{"arg": …}'` answers one request and exits: 0 when ok, 1 for a refused request, 2 when it failed.

## The rules

1. **Bounded answers.** Lists have a `limit` (at most 500) and an `offset`, and say their `total`.
   The atlas has a `depth`. Neither a process nor a model receives the whole register by accident.
2. **Items are sent once.** Only `items` and `item` send item fields. Everywhere else an item is its id.
3. **One snapshot.** Every answer in a session reads the same snapshot, until its inputs change.
4. **Questions, not commands.** Only `verify` runs anything, and only the checks `.haystack`
   declares. With `pure` (the default), it reads no local state and writes none.

## Operations

| op | args | result |
| --- | --- | --- |
| `hello` | | `protocol` (1), `tool`, `revision`, `ops` |
| `summary` | | work-item counts `items`, `initiatives`, `by_state`, `by_kind`, `capabilities`, `pins`, `providers` (name, fault count) |
| `items` | `state`, `kind`, `pri`, `capability`, `initiative`, `ids`, `where`, `by`, `limit` (50), `offset` | `total`, `offset`, `items`: every register row that matches, initiatives included. A row's `state` is the effective one, as in `hs register`: one its initiative holds is `held` (`item` gives the row's own). `where` is a selector ([packages/lang](../../packages/lang/src/select.ts)) read as `hs register --where` reads it; a selector that does not parse is `bad_request`. `by` is a field or a list of fields (`pri`, `["capability", "state"]`, or `"capability,state"`): the answer is then `total`, `by` and `counts` (`[{key: {FIELD: value}, n}]`, the same as `hs register --by --json`) of every match, with no `items`. A multi-valued field (tag) counts each value, a missing one is `(none)`, an unknown field is `bad_request` |
| `item` | `id` | the item, plus `blocks`: ids of the items that need it |
| `atlas` | `depth` (1), `path` | `source`, `totals`, `unmapped` (ids), `nodes`. Each node has `path`, `title`, `key`, `rollup`; nodes within `depth` also have `direct` (ids), `capabilities` (id, title, pins, rollup, items as ids) and `children`. Deeper nodes give only the number of children |
| `pins` | `capability`, `limit` (100), `offset` | `total`, `offset`, `pins` (id, capability, claim, proofs, item) |
| `providers` | | each provider's name, revision, pin count and faults |
| `verify` | `pure` (true), `run` (false), `observations` (false), `tasks` (true; false leaves out ratchets that read a support task, `from`, so asking runs no task; scripts/parity.ts asks this and names them) | `outcome` (holds, fails, unknown), `verdicts` (rule, outcome, explanation, causes), and the observations when asked for |
| `config` | `section` | without a section, `sections`: the names `.haystack` declares; with one, `{section, value}` as hs reads it (old names such as `[metric.*]` appear as `measure`, defaults filled in) |
| `sprint` | | `sprint`: the running sprint's `id`, `path`, `start`, `end` and `streams` (stream, done, total, open ids), or `null` |
| `notes` | `all` (false), `limit` (50), `offset` | `total`, `untriaged`, `offset`, `notes` (line, at, author, text, triaged?). Untriaged only unless `all` |
| `readings` | `name`, `kind` (pin, ratchet, measure), `limit` (30) | with a name, `{name, total, readings}`, the last `limit`; without, `latest`: the last reading of each check |
| `nominations` | | `nominations`: item id → this week's nominations (by, why, at), one per pal |
| `mission` | | `mission`: the active mission as `hs mission --json` gives it, without its `hs` key (id, name, phase, goal, targets judged without running commands, scope, velocity, ETA, status), or `null` when none or several are active; `not_found` when `.haystack` has no `[missions]` |

An item is `{id, what, kind, state, pri, capability?, initiative?, needs, owner?, tags?, source, line}`.
Placement in the atlas follows `hs atlas` (aliases, families, hashtags), so counts agree with the
porcelain.

## What warm buys

At 10k items, the first answer builds the snapshot (about 130 ms). After that, an `item` lookup takes
about 0.13 ms and an atlas at depth 0 about 0.6 ms. Before each answer a kernel checks only file
sizes and times: its inputs, plus git's HEAD, branch ref, packed refs and index. It starts no
process. Starting git costs about 15 ms on macOS, so a kernel that asked git on every request would
spend nearly all its time there. A test holds this.

When a repository declares `[gate.verify]`, or asks for its `mission`, the standalone Rust kernel asks the
TypeScript implementation. It uses the companion `hs-ts`, the
configured `HS_FALLBACK`, or the source launcher in a development build.

`verify` always reads the working tree as it is now, not the snapshot's revision. It judges the verify gate, the
same one `hs verify` runs (NS-395): `[gate.verify]` when `.haystack` configures one, else the built-in checks
(`register`, `pins`, `ratchets`, `boundaries`). Verdicts are named by requirement. `run` (default false here, because agents
need the cheap answer) changes how a requirement is observed, not which are judged: with `run: false` one that
needs a command (`repo:test`) is not run and is `unknown`, and says which command would observe it. Recorded
observations are not read yet, so it never passes such a requirement. With `run: true` the command runs, as in
`hs verify`. `pure` is a different thing: it keeps no local state, and `hs verify --pure` still runs every command.

The snapshot's files are `.haystack`, the register sources, the atlas, the notes file, the sprint
files and every provider's inputs. Readings and nominations are local evidence under git's
directory, not repository files: `readings` and `nominations` read them when asked, and they are
never part of the stamp.

## What the porcelain is made of

Each hs command records in the registry (`apps/haystack/src/commands`) which operations it reads,
and what it reads beyond the kernel (`hs help COMMAND` shows both). A command that reads nothing
beyond the kernel can run on any implementation that passes parity.

## Parity

```sh
bun scripts/parity.ts --b "hsr kernel"                    # on a synthetic 1k register
bun scripts/parity.ts --b "hsr kernel" --root ../kyrie   # on a real one
bun scripts/parity.ts --b "hsr kernel" --suite           # the bar: synthetic, every example as adopted, this repository
```

A kernel command is run with `--root PATH` inserted before the word `kernel`. Only the stamp half
of `snapshot`, and `hello`'s `tool`, may differ. Every other difference is reported by its JSON path.
