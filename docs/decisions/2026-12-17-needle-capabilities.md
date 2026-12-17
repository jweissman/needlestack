# What of needle comes into hs

**Decided** 2026-12-17 (NS-637). The owner asked to move some of needle's capabilities into hs. This record is the
map that answers it, drafted by a lane agent and reviewed. The one change from the draft is that `report` does not
come in (see Decision).

Line counts are the needle source that would have to be written or moved, counted with `wc -l` on 2026-12-17, less
what hs already shares. They are estimates, not measures. hs's release bound for shipped lines is 29,100
(NS-549); anything brought in spends it.

## Decision

One capability comes into hs: **`observe github`** (item 2 below, about 80 lines), once NS-635 has made room under
the bound. **`report` does not come in as a command.** `hs news` already gives the short brief (the mission, what
landed, what needs a decision), and a second brief command would break one-word-one-idea. If someone wants a window,
`hs news --days N` is the place for it, filed when someone asks. The draft's case for `report` follows, kept for the
record:

1. **`report`** becomes `hs stats report [--days N]`: a short brief over a window (what shipped, how the ratchets and
   measures moved, where the plan stands, what to watch). About 80 lines. hs already holds the inputs (`stats`,
   `recon`, the register's history); needle's `buildReport` and `renderReport` only join and print them. The agent,
   cost and pilot-summary parts do not come.
2. **`observe github`** becomes a read of open pull requests, their checks and reviews, kept as a cached
   observation with its source and age, and shown by `hs next` and `hs ci`. About 80 lines (needle's `github.ts` is
   93, less the store). It reads only, and it needs a token the adopter already has. It is the one thing a single
   repository has on GitHub that hs cannot yet see.

Everything else either is in hs already, or is agent orchestration that stays out of hs under
[agent commands leave hs](2026-12-16-agent-commands-leave-hs.md), or has no adopter asking for it.

**What this does not decide.** needle stays frozen. Once these two have moved, what is left of it is the agent
operator and a server (about 10,000 lines with tests). Whether that stays here, moves to its own repository or is
retired is a separate call for you. I lean to its own repository, later, because nothing in hs imports it any more.

## The table

hs-adopter means a person working in one repository. "Evidence" is what tells us they would want it; where it says
none, no Kyrie issue, atlas item or adopter note asks for it.

| Needle | What it does | Closest hs today | hs adopter wants it? (evidence) | Agent orchestration? | Lines if moved | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| orient (`needle`) | One page: what needs you, who works, what failed, each line with source and time (`orient.ts`) | `hs` (status), `hs next`, `hs stats` | Already served: the status page is hs's front door | No | 0 (243 stay) | already in hs |
| task, ask | A durable job a pilot (model) directs; ask is read-only | none (`hs run` runs named capabilities, no model) | Not asked for; needs a model pilot | Yes | n/a (pilots 298, coordinator 406) | stays in needle |
| run | Run a named capability as a job with a receipt | `hs run`, `hs support NAME`, `support NAME --last` | Already served | No | 0 | already in hs |
| jobs, job | Durable job list and trace, `--follow` | `hs support NAME --last` (receipt of the last run) | Only for agent jobs; hs keeps receipts, not a job store | Yes (store 468) | n/a | stays in needle |
| report | Brief over a window: shipped, agents, movement, plan, watch | `hs stats`, `hs stats news`, `hs recon` (the parts, not the brief) | Yes, plausibly: a Friday brief for a team or a PR comment. Evidence is thin: atlas pin "hs stats reports the register, its flow and last gates", and `needle` vision "trends, reports". No adopter issue | Partly: its agent and cost lines are; the rest is a join | about 80 | bring into hs |
| sessions | MCP clients and hs runs that identified themselves, agents at work | none; `hs handoffs` is a different thing | Marginal: one repository rarely has several clients to tell apart. No issue asks | Mostly (agents at work) | about 60 plus a session table | stays in needle |
| agents, agent | Named agents and workers, one agent's card, follow | none (removed from hs 2026-12-16) | No | Yes | 19 + 87 tests, plus store | stays in needle |
| support | List or trigger the repository's support tasks | `hs support`, `hs run`, `hs NAME` | Already served | No | 0 | already in hs |
| plan | Initiatives, progress, ready and blocked | `hs plan`, `hs sprint initiatives`, `hs register epics` | Already served: needle's `plan.ts` is 23 lines over hs's plan | No | 0 | already in hs |
| next | The next best items with reasons | `hs next`, `hs punchlist --why` | Already served | No | 0 | already in hs |
| wake-up | Morning routine: start services, publish sheets, pals huddle, put free staff to work | none | No; its pals part is already dropped by the retirement, and the rest is `steer` | Yes | 109 | retire |
| steer | Dispatch the next best agent-owned item if there is room | none | No | Yes | n/a | stays in needle |
| fleet | Repositories side by side | `hs fleet`, `hs fleet next` | Already served: needle prints hs's own view and adds a posture column | No | 0 | already in hs |
| fleet work | Put agents on urgent items across the fleet, where posture is dispatch | none | No | Yes | n/a (96 for fleet.ts) | stays in needle |
| dispatch, patch, apply, reject, cancel, clear | Queue a coding agent, review its patch, apply (close the item, commit), reject, cancel, clear failed attempts | `hs lane`, `hs land` do the human half for a person's own work | A person landing their own patch is served by lanes. Reviewing an agent's patch is not asked for | Yes | n/a | stays in needle |
| mcp | Space Needle as an MCP server with grants (read, message, register, dispatch) | `hs mcp` (read, register, note) | Already served; the extra tools (jobs, ask, dispatch, fleet_work) are agent tools | Partly | 0 | already in hs |
| message, messages | A room: text attached to jobs, read by agents | `hs note` (raw intake for a person) | No: notes cover a single repository's friction | Yes (agents talking) | 0 | retire |
| schedule, tick | Needlefile cron schedules that run capabilities or tasks | `hs ci --workflow` (GitHub Actions cron), support tasks | Possibly, but CI cron already does this and an adopter keeps it in their own workflow. No issue asks | No (it runs support tasks), but it needs a daemon or a tick | 78 + 2 + due-state store | stays in needle |
| ingest | Take in hs telemetry (receipts) into the store, by spool or HTTP | none, and hs stopped sending receipts (2026-12-16 addendum) | No | Yes (feeds the store) | 47 | retire |
| observe github | Open PRs, checks, reviews, as a snapshot that goes stale | `hs ci` posts a PR comment; `[land] ci_status` reads trunk's CI. Neither lists open PRs | Yes: the operator briefing (NS-369) already wants remote CI; PR state is what a person checks first. Evidence: briefing, atlas `observe` pins, no outside issue yet | No | about 80 | bring into hs |
| serve, page | Daemon: schedules, telemetry, a page | `hs site --serve` (read-only live pages: status, sprint, landing, lanes, register) | Already served; needle's page adds a "run a support task" button and chat | Partly (actor) | 0 (413 + 178 stay) | already in hs |
| inspect, init, drydock | Config as seen; write a Needlefile; a disposable git copy | `hs init`, `hs lane add`, `hs state` | Already served (drydock's job is a lane) | No | 0 | already in hs |

### Count

- already in hs: orient, run, support, plan, next, fleet, mcp, serve and page, inspect and init and drydock (8 rows, 0 lines)
- bring into hs: report, observe github (2 rows, about 160 lines)
- stays in needle: task and ask, jobs, sessions, agents, steer, fleet work, the dispatch family, schedule and tick (8 rows)
- retire: wake-up, message and messages, ingest (3 rows; about 160 lines of needle source go when needle goes)

## Why

- **Most of the moving is already done.** hs took local work in 2026-12-04 and the read side of the fleet,
  plan, next, mcp and support since. needle's `plan.ts` is 23 lines because it calls hs's. The honest answer to
  "what of needle should come into hs" is: not much, and that is a good sign.
- **Orchestration stays out.** The 2026-12-16 decision holds. A job store, a pilot, a coordinator and an actor are
  all there to drive agents, which no adopter uses. They are about 70 percent of needle's 12,600 lines.
- **The two that come in serve a person on one repository.** A brief over a week, and the state of open pull
  requests. Neither needs a store, a daemon or a model. Both are reads, so they fit "hs reads, observations carry
  their source and age" ([reads are observations](2026-12-16-reads-are-observations.md)).
- **No new standing process.** schedule and tick need something running. A repository that wants a cadence already
  has CI, and `hs ci --workflow` writes the workflow. Moving a scheduler into hs would add a daemon to a tool that has
  none.
- **Cost is held against the bound.** About 160 lines is 0.5 percent of 29,100. If the retirement of pals (NS-635) frees
  room first, they fit. If not, I would ask for them to wait, not to raise the bound (NS-549).
- **Evidence is thin, and I say so.** No Kyrie issue asks for either. The case for `report` is the vision's "reports"
  line and the owner's wish to move something. The case for `observe github` is stronger (the operator briefing
  already lacks PR state). If you would rather wait for an adopter to ask, take neither, and the table is the same
  with two more rows in "stays in needle".

## Proposed register items

For you to file. Each is one item, one capability, with its line cost against the bound.

1. **hs stats report** (kind requirement, P2, capability `report`, owner agent): `hs stats report [--days N] [--json]`
   prints a short brief over a window: items closed and commits, ratchet and measure movement, initiatives' progress,
   and what to watch (hotspots, stale items, faults), each with its source. Built from `stats` and `recon`; no agent,
   cost, session or pilot fields. Needs a test that the brief equals the sum of its sources. About 80 lines against the
   bound; lands only when `source_lines` has room (NS-549), and needle's `report` then calls it.
2. **hs reads open pull requests** (kind requirement, P2, capability `ci`, owner agent): `hs next` and `hs ci` show
   open PRs with their checks and reviews, from GitHub with a token in the environment, as a cached observation
   that says where it came from and how old it is, and goes stale after ten minutes. Read only; with no token or no
   network it says so and does nothing else. Tier-0 tests use a recorded response, never the network. Cached under
   `<git-dir>/haystack` as cache, so `hs state` lists it. About 80 lines against the bound; needle's `observe`
   then imports it.

No item is proposed for the retire rows. Retiring wake-up, message and ingest is part of whatever you decide for
needle itself, and filing them first would ask an agent to edit frozen code.
