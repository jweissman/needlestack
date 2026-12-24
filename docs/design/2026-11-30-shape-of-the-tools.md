# The shape of the tools: haystack, needle, pals

> Historical: the first three-tool design. Superseded in part by docs/decisions/2026-12-03-each-tool-alone.md, docs/decisions/2026-12-04-hs-owns-local-work.md and docs/decisions/2026-12-09-haystack-alone.md (needle and pals are frozen).

_Status: design. Captures the direction given on 2026-11-30, says what exists today,
and orders what is missing. Decisions that are a person's to make are marked
**decide**. They are also in the register as `owner = human`._

## Vocabulary

| Term | Meaning |
| --- | --- |
| **capability** | A named, declared operation a repository supports (`repo:test`, `land`, `verify`). The only thing anyone can ask Haystack to run. |
| **worker** | A Haystack process that executes capabilities: `hs`, `hs serve`, `hs listen`. It has no model, or at most a simple, typed completion. |
| **agent** | A language-model session started and tracked by needle. This is purely a needle concept. |
| **pal** | A named character that wakes, reads, and posts. It takes no actions. |
| **probe** | _(proposed)_ A declared, read-only check against a running system. |

**Change implied:** today needle names its runner and pilot identities
"agents" (🐌 frank-snail is a runner). Those should become **workers**. They
keep pals names and faces, but only model-backed sessions are called agents.

---

## pals: checked against the original brief

| The brief | Where it stands |
| --- | --- |
| Peel the naming/emoji system into a tiny utility | Done: `apps/pals` (`names.ts`). needle uses it, and pals imports nothing from needle or Haystack. |
| Adjective-animal pals that wake on a cron | Done: `pals new --cron`, `pals tick`, `pals daemon`. |
| Messages through system notes, Slack, or the CLI | Done: outlets `notify` (macOS), `slack` (webhook you set), `stdout`, `postbox`. |
| They take no actions | Done. Nothing in the package can run a command, and a model voice has no tools. |
| A standard post office or forum | Done: the postbox forum (`posts/`) with boards. |
| A cute frog that sends jokes | Done: 🐸 `jokes` voice. |
| Read Haystack output easily | Done: `hs publish` puts standardized reports on the shelf, and a `digest` or `model` pal reads them. |
| A canonical local exchange, with an inbox and outbox for the user | Drafted as [RFC 0001](../rfc/0001-postbox.md). The inbox is real. The outbox is thin: posts you write, but nothing yet delivers them anywhere. |
| Aggregating and orchestrating behaviour | Partly: a digest pal aggregates across publishers. Orchestration stays needle's job. |
| Claude and Codex talking in a room | Not started (NS-59). |

**Tension to resolve, decide:** `haystack pal`, a repository mascot that can run
Haystack commands, conflicts with "pals take no actions". The proposal is to
keep pals action-free and model the mascot as a *pal identity fronting a
lane*. The mascot has a name and a face, and it speaks through
`haystack mcp`, so whatever it does is Haystack acting under Haystack's
grants. The pal gains no power; the lane is granted explicitly per repository.

---

## haystack: one coherent tool, from nothing

`haystack` and `hs` are the same command.

| Command | What it should do | Today |
| --- | --- | --- |
| `haystack init` | Bootstrap: discover scripts, tests and CI, write `.haystack`, register, atlas | `hs init` (scripts/tests/CI). No register or atlas scaffolding yet. |
| `haystack ratchet NAME` | Define, show, re-run or tighten one ratchet. At zero it becomes an existence test. | `hs ratchet add`, `hs ratchets [--update]`. Per-name verbs and zero-becomes-existence are missing. |
| `haystack pin NAME` | Establish a behavioural pin: a claim bound to the test(s) that prove it | Pins are commands. Behavioural pins wait on the format decision (NS-19). |
| `haystack measure NAME` | A numeric quantity tied to product value, with history | `hs metric add`, `hs measure`, `hs trend`. Rename metric to measure. |
| `haystack note -m "…"` | Ingest a raw complaint for triage (bronze) | **New today** (see below). |
| `haystack stats [QUERY]` | Bronze to silver to gold: build the warehouse, answer a query, or show the big picture | Big picture exists (`hs stats`). No warehouse or query yet. |
| `haystack health` | Second-order "trendcast": discovery, triage, investigation and resolution rates, estimation, velocities | Missing. The register's git history already holds the raw events (`history.ts`). |
| `haystack triage` | Organize and groom: notes become items, items get kind, priority, capability, owner | Missing. |
| `haystack lint --fix` | Repair register problems: static fixes first, then model-assisted for the rest | Lint exists; `--fix` is missing. |
| `haystack solve ID` | A local agent process investigates one issue end to end | needle can do it (`needle dispatch --item`). Haystack-local is missing. |
| `haystack spike EPIC` | Which changes would close the most tickets in a group, ordered by impact, with prototypes | Missing. Atlas and punchlist provide the grouping and ordering. |
| `haystack mcp` | Stdio interface for agents; a viable way to build and order a project | Missing in Haystack; needle has one. |
| `haystack pal` | The repository mascot (see the tension above) | Missing. |
| `haystack web` | A small heads-up page: running tasks and workers, buttons for support tasks | Missing; needle's dashboard does this today. |
| `haystack run TASK` | The bread and butter: do something in the repository context | `hs run`, `hs repo:NAME`. |
| intrinsics `land`, `batch`, `stack` | Landing procedures | `land` is basic. `batch` and `stack` wait on the landing format (NS-24). |
| **gates** | Named combinations of ratchets, pins, measures, the atlas, and hs's own health ("no P0", "no P1 tagged X", "register lints clean") | `verify` is one fixed gate. Named, composable gates are missing. |

### Layers

The medallion stays the organizing idea:

- **Bronze:** what people and tools wrote. The register, notes, test
  declarations, readings and receipts.
- **Silver:** normalized facts. Items, events from git history, readings by
  revision, proof edges.
- **Gold:** answers. Gates, stats, health, the punchlist, spikes.

Gold is never written back as truth.

---

## needle: coordination for workers and agents

Needle's job is to help Haystack coordinate, and to coordinate Haystack workers.

- **Remote support operations, rigorously separate from general commands.**
  A worker advertises named capabilities and runs only those. There is no
  "run this command" method in the runner protocol, and there must never be
  one. Agents may have general tools inside their own sandbox. Workers do not.
- **Coordination media for workers and agents:**
  - Forum and chat: the room exists, and the postbox forum exists.
  - **Pinned notes**, **extracts of vision docs** and **register digests**:
    some exist as shelf documents, but the room has no pinning yet.
  - **Single-bit flags**: typed and owned, with expiry, such as `hold-landing`
    or `main-frozen`. Missing.
  - **Cron** for standing support tasks (exists) and **wake notices**: a
    scheduled nudge to a worker, agent or pal. Missing as a first-class kind.
- **Agents**: start long-running agent sessions, follow them, and review what
  they produce (exists). Agents coordinate through the forum, chat and flags.
- **Workers**: needle sees every Haystack worker and routes capabilities to
  them (exists for one local worker).
- **Local and cloud**: a local needle can call up to its cloud instance and
  wrangle local workers (not started; NS-1, NS-2, NS-35).

Needle is not mainly a place to read code or prose. When it shows text, the
text should be distilled: digests, extracts, summaries with sources.

---

## Intelligence in running systems: probes

Asking "does this hold true in the deployed system right now?" is the most
interesting question, and the most dangerous. Proposal (**decide** before any
code):

1. **Probes are declared, like capabilities**, in the repository:
   ```toml
   [probe.signup-latency]
   environment = "production"
   kind = "metrics-query"            # or http-get, sql-read (replica), log-count
   query = "p95(signup_ms[1h])"
   reduces_to = "number"             # number | boolean | count: raw payloads never leave
   credential = "prod-metrics-ro"    # a name; the secret lives only with the worker in that environment
   budget = "60/hour"
   ```
2. **Workers that run probes live where the credentials live.** A probe worker
   advertises probes for one environment. No laptop or agent holds
   production credentials.
3. **Agents request probes by name. They never compose queries.** New or
   changed probes arrive as reviewed changes to `.haystack`, approved by an
   owner of that environment.
4. **Results are reduced and receipted.** Each result is a number, a boolean
   or a count, with the probe version, environment, time and requester.
   Results go on the shelf as evidence, and an approved probe can be bound to
   a pin ("signup p95 < 400ms in production").
5. **Never writes.** A probe kind that can change state is not a probe.
6. **Per-environment authority**: posture `observe` (probes only) by default.
   Anything else is outside this design.

Open questions:

- Who owns approval per environment? — ruled 2026-12-24: closed with the question of how long receipts are kept: hs has no environments; a change to .haystack is approved in review, by the repository's own people
- Should probe results ever reach a cloud needle, or stay inside the
  environment's own needle? — ruled 2026-12-24: closed with the question of how long receipts are kept: there is no needle to reach
- How long are probe receipts kept? — ruled 2026-12-24: closed, not built: no probe exists, and needle, which was to run them, is retired. A measure with observed and stale_after (NS-794) reads a number an environment publishes; ask again when an adopter wants more

---

## Order of work

| # | Work | Owner |
| --- | --- | --- |
| 1 | `haystack` as a name for `hs`; `haystack note`; per-name `ratchet`, `pin` and `measure` verbs; zero-ratchets become existence tests | agent |
| 2 | Named, composable **gates** (`[gate.release]` combining ratchets, pins, measures and register rules); `verify` becomes the default gate | agent, after the gate format is agreed |
| 3 | `haystack mcp` (stdio), the same small surface as needle's MCP, minus orchestration | agent |
| 4 | `haystack health` trendcast from register history and readings | agent |
| 5 | `haystack triage` and `lint --fix` (static first, model-assisted second) | agent |
| 6 | Workers versus agents in needle's vocabulary and UI; single-bit flags; pinned notes; wake notices | agent |
| 7 | `haystack solve`, `haystack spike` | agent, after 4–5 |
| 8 | Probes RFC, then a read-only probe worker for one environment | **decide** first |
| 9 | `haystack pal` as an identity over the mcp lane; `haystack web` | **decide** the mascot model first |
| 10 | Claude and Codex in one forum board | experiment |
