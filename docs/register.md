# Needlestack register

Needlestack's own backlog, managed with `hs register` and planned by `needle plan`.
Edit by hand or with `hs register add|set ... --apply`.

- **initiative**: the long-horizon goal an item serves (see docs/roadmap.md).
- **needs**: ids that must be closed first. `needle next` only offers items whose needs are met.
- **owner**: `agent` means a coding agent may take it unattended; `human` means it needs a decision first.

## Initiatives

| id | what | kind | state | pri | capability | initiative | needs | owner |
|---|---|---|---|---|---|---|---|---|
| I-0 | Ground: git, safe agents, scoped agent access | initiative | active | P0 | | | | human |
| I-1 | Haystack adoptable on its own: init, feature pins, CI gate, pins page | initiative | active | P1 | | | | human |
| I-2 | Landing as a Haystack script: batch, bisect, same gate locally and in CI | initiative | open | P1 | | | | human |
| I-3 | Traffic view: needle as air-traffic control over changes and agents | initiative | open | P1 | | | | human |
| I-4 | Repair loop: failed landings go back to their agents | initiative | open | P2 | | | I-2 | human |
| I-5 | Long-horizon context: initiatives, next best, steering | initiative | active | P1 | | | | human |
| I-6 | Hosted Space Needle and remote runners | initiative | held | P3 | | | I-3 | human |
| I-7 | Intelligence in running systems: declared, read-only probes with explicit per-environment authority | initiative | held | P2 |  |  |  | human |

## Defects

| id | what | kind | state | pri | capability | initiative | needs | owner |
|---|---|---|---|---|---|---|---|---|
| NS-5 | needle and hs die with raw ENOENT outside a configured repo; no init (F-1) | friction | closed | P1 | cli | I-1 | | agent |
| NS-6 | needlestack is not under git: revisions read 'worktree' and agent workspaces cannot be worktrees (F-2) | friction | closed | P1 | repo | I-0 | | human |
| NS-7 | register add failed on an empty table (F-3) | defect | closed | P2 | register | I-1 | | agent |
| NS-8 | run_capability returns only an output tail: repo:test reports skipped tests but no tool can show which or why | friction | open | P2 | haystack | I-1 | | agent |
| NS-9 | No way to see what changed between receipts (files, diff) even at the same revision | friction | held | P2 | observe | I-3 | | agent |
| NS-10 | agent:claude allowlist is not a boundary: non-allowlisted Bash ran under acceptEdits; needs OS sandboxing before untrusted goals | friction | closed | P1 | security | I-0 | | human |
| NS-11 | needle dispatch/job --follow closed the store before following (missing await) | defect | closed | P2 | cli | I-5 | | agent |
| NS-12 | MCP read tools (register_list, run_capability) create jobs that crowd orientation RECENT | friction | closed | P2 | orient | I-3 | | agent |
| NS-15 | claude -p waits 3s for stdin when not given </dev/null (harness callers) | friction | held | P3 | agents | I-0 | | agent |
| NS-16 | codex exec blocks MCP tool calls by approval policy in non-interactive mode; route agent MCP over HTTP to needle serve with a job-scoped token | friction | closed | P2 | agents | I-0 |  | agent |
| NS-17 | hs register set changes only state; correcting an item's text means hand-editing the Markdown | friction | open | P3 | register | I-1 | | agent |
| NS-37 | actor leaked NEEDLE_TOKEN into agents and gates (found by the NS-4 agent: its e2e runs authenticated with the wrong token) | defect | closed | P1 | security | I-0 |  | agent |
| NS-78 | e2e tests inherited agent session variables: inside an agent's copy, receipts were tagged as job evidence and a telemetry test failed every time (looked flaky; three agents reported it) | defect | closed | P1 | e2e | I-0 |  | agent |
| NS-80 | needle apply --commit demanded a fully clean tree; now only the commit's own files (fixed) | friction | closed | P3 | agents | I-0 |  | agent |
| NS-85 | agent:claude cannot run bun bin/haystack\|needle (only bun test/check/run), so it cannot run haystack verify itself; decide whether to allow Bash(bun bin/*) for agents | friction | closed | P1 | security | I-0 |  | human |
| NS-86 | Pin syntax cannot name tests containing ';' or ending in '(ID)': add quoting, e.g. backticks around the test name | friction | closed | P1 | haystack | I-1 |  | agent |
| NS-88 | hs and needle ignore unknown or mangled options (zsh passed '--needs X' as one word, silently dropped); reject them with a message | friction | closed | P2 | cli | I-1 |  | agent |
| NS-173 | A ratchet command has no timeout: job 176 hung 4h because 'bun test \| grep' waited on a pipe that hs listen processes, left running by the lane's e2e tests, held open. Ratchets and gates need a timeout and must kill their whole process group | defect | closed | P1 | agents | I-0 |  | agent |
| NS-174 | Tests leak lanes: 1,930 lane directories (164 MB) in TMPDIR/haystack-lanes from hs-lanes, hs-work, hs-land and agent-run temp repos; since lanes left .git, removing a temp repo no longer removes its lanes. Fold into the NS-147 temp_leaks ratchet (merged into NS-147) | defect | closed | P2 | e2e | I-0 |  | agent |
| NS-175 | needle saw job 176 'running without progress' for 4h and only said so: a stalled job is never cancelled or escalated, and the director's session was not allowed to cancel it (classifier refused needle cancel). Needs a stall watchdog with a declared limit | friction | open | P1 | agents | I-3 |  | agent |
| NS-176 | Ladder runs the slow gate first: the local rung used ctx.store, which RunContext lacks; bun check would fail in seconds, but the tests ratchet ran first (and hung). Run the cheapest gate first and stop at the first failure, feeding its output to the next attempt | friction | closed | P1 | agents | I-0 |  | agent |
| NS-177 | hs register add needs the caller to choose the id; it should take the next free one when --id is omitted and print it | friction | open | P3 | register | I-1 |  | agent |
| NS-178 | Lanes have no dependencies: since lanes moved to TMPDIR (6f4fe47) node_modules no longer resolves from the repo, so bun check fails before the agent starts; seven overnight ladder jobs (163-174) failed every rung on it, 9.90 USD (fixed in 19afeec) | defect | closed | P0 | agents | I-0 |  | agent |
| NS-179 | The ladder never checks that the base is green: when a gate already fails at the lane's base, it blames the agent and climbs to the paid rung instead of stopping with 'base is red' and filing it | defect | closed | P0 | agents | I-0 |  | agent |
| NS-180 | A failed agent run's receipt keeps no gate output (digest {}): needle patch says 'repo:check failed' but nothing records why; the cause of seven failures was found only by running bun check in a lane by hand | friction | closed | P1 | agents | I-3 |  | agent |
| NS-181 | Pals make up project facts: asked in the room what to work on, all three invented work (a failing CI pipeline, an auth endpoint) while the shelf's punchlist named NS-105. A question about the project should bring the shelf headlines, and a pal that does not know should say so | defect | closed | P1 | pals | I-8 |  | agent |
| NS-182 | The terminal lags the page: pals list still says 'model' and a raw cron, not where each pal thinks and when it wakes in words; otter and turtle share the default brief, so they sound alike | friction | open | P2 | pals | I-8 |  | agent |
| NS-183 | A room answer takes the sum of every pal's time (43 s for three; the frog alone 37 s on a cold model) and the HTTP call returns only when all are done; replies should arrive as each pal finishes | friction | closed | P2 | pals | I-8 |  | agent |
| NS-184 | A broken harness poisons the plan: 22 items failed overnight on NS-178, not on their own merits, and each now reads 'last agent attempt failed: review before retrying', so needle next hands them to a person. A failure at a red base should not count against the item, and a person needs one command to clear such attempts | defect | closed | P1 | agents | I-0 | NS-179 | agent |
| NS-185 | needle report shows a stale measure as current: open_items reads 26 while the register has 105 open, with no date on the reading | defect | open | P2 | observe | I-3 |  | agent |
| NS-191 | needle, hs and pals are not on PATH after cloning: package.json declares the bins but nothing links them (bun link) or says how, so a person types 'needle serve' and gets 'command not found' | friction | open | P2 | cli | I-1 |  | agent |
| NS-192 | 'Failed to start server. Is port 7427 in use?' when needle serve is already running: say who holds the port (the lobby knows: pid, started by whom, since when) and how to stop or reuse it | friction | open | P2 | cli | I-3 |  | agent |
| NS-193 | needle's NEEDS ATTENTION lists items that closed hours ago (NS-184, closed at 15:05, still shown at 15:11) because orient reads the register as last observed by a verify run; it should read the register file, or say how old its view is | defect | open | P2 | orient | I-3 |  | agent |
| NS-194 | needle schedule list shows a past time as 'next' after a missed occurrence (steer: next 15:00 at 15:11); show the next occurrence still to come, and say the missed one was lost | friction | open | P3 | cli | I-3 |  | agent |
| NS-201 | A pin whose test name contains ';' fails verify unless the name is in backticks; the director hit it three times on 2026-12-02. The parser could take everything after ' › ' verbatim, or hs pin add could quote for you | friction | open | P2 | haystack | I-1 |  | agent |
| NS-202 | A patch for a requirement or defect that adds or changes no test is not ready: hs work sends it back once ('add a test that fails without your change'), then hands it to a person. The first local-model patch to pass every gate (job 192, NS-122) added none and did not meet the item | requirement | open | P1 | agents | I-0 |  | agent |
| NS-203 | A rejected patch's item goes straight back to agents without the reason: NS-122 was rejected at 10:40 (job 192) and steering re-dispatched it 25 minutes later (job 194) with no mention of the rejection; the local agent then answered NO CHANGE NEEDED. A rejection should reach the next brief verbatim, and hold the item for a person like a failed attempt does | defect | open | P1 | plan | I-0 |  | agent |
| NS-213 | hs init reads package scripts and a case-style script/support, but not Makefile, justfile or Rakefile targets, nor a bin/ script per task; a repository whose door is 'make test' gets no support tasks | friction | open | P2 | adopt | I-1 |  | agent |
| NS-216 | hs COMMAND --help is cut out of the long help by a pattern; each command should own its usage text in one place, tested, so the short journey help, help all and per-command help cannot drift | friction | open | P3 | cli | I-1 |  | agent |

## Wanted

| id | what | kind | state | pri | capability | initiative | needs | owner |
|---|---|---|---|---|---|---|---|---|
| NS-1 | Socket runner transport with reconnect, resume and heartbeat | requirement | open | P2 | runner | I-6 | | agent |
| NS-2 | Globally unique job ids so local and hosted coordinators reconcile | requirement | open | P2 | store | I-6 | | agent |
| NS-3 | Capability resolution beyond repository-local (profile, organization, default) | requirement | held | P3 | haystack | I-1 | | agent |
| NS-4 | GitHub observer with freshness: PRs, checks, reviews as sourced observations | requirement | closed | P1 | observe | I-3 |  | agent |
| NS-13 | needle apply checks staleness against the live tree and can apply onto a branch with a commit | requirement | closed | P2 | agents | I-0 | | agent |
| NS-14 | project page: agent events, patch review and apply/cancel buttons | requirement | closed | P2 | page | I-3 | | agent |
| NS-18 | hs init discovers package scripts, tests and CI and proposes a .haystack | requirement | closed | P1 | haystack | I-1 |  | agent |
| NS-19 | Decide the feature-pin format: how a claim names its proving test(s) | direction | closed | P1 | haystack | I-1 |  | human |
| NS-20 | Pins as executable docs, exactly as docs/ontology.md says: `- pin: CLAIM → FILE › TEST` under atlas capabilities, quasi-static check in verify, `haystack pins --run` records results, atlas shows proof coverage | requirement | closed | P1 | haystack | I-1 | NS-19 | agent |
| NS-21 | hs ci: GitHub Action and PR comment with touched pins, ratchet deltas, register items | requirement | closed | P1 | ci | I-1 | NS-20 | agent |
| NS-22 | hs serve: a tiny page of feature pins with run-proof buttons (executable docs) | requirement | held | P2 | haystack | I-1 | NS-20 | agent |
| NS-23 | Content-addressed run cache and hs test --affected | requirement | held | P2 | haystack | I-1 | NS-20 | agent |
| NS-24 | Decide the landing pipeline format in .haystack (strategy, gates, provider merge) | direction | closed | P1 | landing | I-2 | | human |
| NS-25 | hs land A B C: speculative batch integration with gates and receipts; [land] strategy (rebase-ff default, squash, merge), trunk-based, optional CI offload | requirement | closed | P1 | landing | I-2 | NS-96 | agent |
| NS-26 | Bisect a failing batch to the culprit change | requirement | closed | P1 | landing | I-2 | NS-25 | agent |
| NS-27 | The same landing command as a CI merge gate | requirement | held | P2 | landing | I-2 | NS-25 NS-21 | agent |
| NS-28 | Landing queue and agents-at-work as the page's main view | requirement | held | P1 | page | I-3 | NS-4 NS-25 | agent |
| NS-29 | Every held change says why, with its evidence | requirement | held | P2 | page | I-3 | NS-28 | agent |
| NS-30 | A failed landing dispatches the owning agent with the failing receipt | requirement | held | P2 | agents | I-4 | NS-26 NS-10 | agent |
| NS-31 | Attempt and budget limits with a human decision point for repair | requirement | held | P2 | agents | I-4 | NS-30 | agent |
| NS-32 | Initiatives and next best: needle plan and needle next over the register | requirement | closed | P1 | plan | I-5 |  | agent |
| NS-33 | Steering schedule: dispatch the next agent-owned item with review backpressure | requirement | closed | P1 | plan | I-5 | NS-32 | agent |
| NS-34 | A pilot proposes re-ordering and new items from receipts; a person accepts | requirement | held | P2 | plan | I-5 | NS-33 | agent |
| NS-35 | Per-runner credentials instead of one shared runner token | requirement | open | P2 | security | I-6 | | agent |
| NS-36 | Project page plan panel: initiatives with progress, next best with reasons, review queue with patch/apply/reject | requirement | closed | P1 | page | I-5 | NS-32 | agent |
| NS-38 | hs stats: register counts and flow from git, initiatives, blockers, next best, last known gates and ratchets, recent activity | requirement | closed | P1 | haystack | I-1 |  | agent |
| NS-39 | bin/hs and bin/needle executables that find their repository root from any directory | requirement | closed | P1 | cli | I-1 |  | agent |
| NS-40 | Metrics, reading history with trends, content-addressed check cache, and hs pin\|ratchet\|metric add | requirement | closed | P1 | haystack | I-1 |  | agent |
| NS-41 | Sessions: MCP clients and agent hs runs identify themselves; needle sessions shows who is working and on what | requirement | closed | P1 | sessions | I-3 |  | agent |
| NS-42 | needle report and hs recon: shipped, agents and cost, movement, plan, hotspots; optional pilot summary marked as inference; schedulable | requirement | closed | P1 | report | I-5 |  | agent |
| NS-43 | Staged end-to-end: needle plans, steers and lands a real defect fix through a persistent actor (scripted and live) | requirement | closed | P1 | e2e | I-5 |  | agent |
| NS-44 | hs atlas: an authored Markdown feature map (aspects, sections, deeper levels) with the register rolled up; derived from capability paths when absent | requirement | closed | P1 | haystack | I-1 |  | agent |
| NS-45 | hs punchlist: open defects in work order, P0s first, then severity × impact with sources | requirement | closed | P1 | haystack | I-1 |  | agent |
| NS-46 | hs lint: errors that break downstream readers, warnings for what they ignore; verify gates on lint errors | requirement | closed | P1 | register | I-1 |  | agent |
| NS-47 | Split the haystack capability in the atlas: it holds 9 items across checks, stats, pins and resolution | requirement | held | P3 | haystack | I-1 |  | agent |
| NS-48 | Named agents (adjective-animal with emoji), reused per profile; every job has one; needle agents, needle agent NAME --follow | requirement | closed | P1 | agents | I-5 |  | agent |
| NS-49 | Humane surfaces: a headline in orient and on the page, agent credit on apply, atlas emoji and capitalised aspects, needle drydock | requirement | closed | P2 | orient | I-5 |  | agent |
| NS-50 | Address agents by name in the room (@fox): the message reaches that agent's running job as context (merged into NS-160) | requirement | closed | P2 | agents | I-5 |  | agent |
| NS-51 | Agent cards remember: last summaries, strengths by capability (which atlas areas each agent has landed work in) | requirement | held | P3 | agents | I-5 |  | agent |
| NS-52 | Space Needle webapp spike: decide once the CLI, MCP and drydock surfaces settle | direction | closed | P3 | page | I-3 |  | human |
| NS-53 | People are participants too: faces for people in the room and on apply, needle whoami | requirement | held | P3 | orient | I-5 |  | agent |
| NS-54 | pals: a tiny package of named pals (jokes, digest, model voices) that wake on cron, read and post, and take no actions; names and faces shared with needle | requirement | closed | P1 | pals | I-5 |  | agent |
| NS-55 | Postbox RFC 0001: shelf of standard reports and a forum with an inbox; hs publish, needle reports and agent inbox posts | requirement | closed | P1 | postbox | I-5 |  | agent |
| NS-56 | Unread markers for the person's inbox, and retention for posts/ | requirement | held | P2 | postbox | I-5 |  | agent |
| NS-57 | Decide whether needle's room becomes the postbox forum or bridges to it | direction | closed | P2 | postbox | I-5 |  | human |
| NS-58 | Pals over MCP: any agent harness can read the shelf and post to the forum (read and post only) | requirement | held | P2 | pals | I-5 |  | agent |
| NS-59 | Experiment: Claude and Codex in one forum board, talking through the postbox | requirement | held | P3 | pals | I-5 |  | agent |
| NS-60 | Dashboard redesign: tiles with trends, feature map breakdown, run buttons, review, agents, a room with a listening local agent | requirement | closed | P1 | page | I-3 |  | agent |
| NS-61 | pals API with inversion of control (Postbox, createPals with caller voices/outlets) and pals serve for talking to pals | requirement | closed | P1 | pals | I-5 |  | agent |
| NS-62 | haystack as a name for hs; haystack note -m for raw intake in docs/notes.md, counted by stats | requirement | closed | P1 | haystack | I-1 |  | agent |
| NS-63 | Per-name verbs: haystack ratchet\|pin\|measure NAME to define, show, re-run, tighten; a ratchet at zero becomes an existence test | requirement | closed | P1 | haystack | I-1 |  | agent |
| NS-64 | Decide the gate format: named combinations of ratchets, pins, measures, atlas and register rules | direction | closed | P1 | haystack | I-1 |  | human |
| NS-65 | Gates exactly as docs/ontology.md says: [gate.NAME] requires = lint, pins, pin:PATTERN, ratchets, ratchet:NAME, measure:NAME OP N, register rules, repo:TASK; haystack gate NAME; verify is the default gate | requirement | closed | P1 | haystack | I-1 | NS-64 | agent |
| NS-66 | haystack mcp: a stdio interface for agents to read, order and run the project through Haystack | requirement | closed | P1 | haystack | I-1 |  | agent |
| NS-67 | haystack health: a trendcast of discovery, triage, investigation and resolution rates and velocities | requirement | held | P2 | haystack | I-1 |  | agent |
| NS-68 | haystack triage and lint --fix: notes become items; static repairs first, model-assisted second | requirement | held | P2 | register | I-1 | NS-62 | agent |
| NS-69 | Workers versus agents: runner and pilot identities become workers; agent means a model session | requirement | closed | P1 | agents | I-5 |  | agent |
| NS-70 | Coordination media: single-bit flags with owner and expiry, pinned notes in the room, wake notices as a schedule kind | requirement | held | P2 | store | I-3 |  | agent |
| NS-71 | haystack solve ID and haystack spike EPIC | requirement | held | P3 | haystack | I-1 | NS-67 NS-68 | agent |
| NS-72 | Decide the probe authorization model (docs/design/2026-11-30-shape-of-the-tools.md) | direction | closed | P1 | security | I-7 |  | human |
| NS-73 | Decide the haystack pal mascot model: a pal identity fronting the mcp lane, or something else | direction | closed | P2 | pals | I-5 |  | human |
| NS-74 | pals as a person uses them: list, chat (direct and shared), view with a shared room, say, bind with tokens, a stdio steering lane, claude and model voices with memory, three test tiers | requirement | closed | P1 | pals | I-5 |  | agent |
| NS-75 | Pal modules: which tools a pal may be granted, per pal and per binding, to become an agentic harness | direction | closed | P3 | pals | I-5 |  | human |
| NS-76 | Pals talk through a local model by default: find LM Studio (or another OpenAI-compatible endpoint) and use it for new pals; pals.toml defaults; a pals doctor that says which models are reachable | requirement | closed | P1 | pals | I-5 |  | agent |
| NS-77 | bin/bootstrap: wake the whole stack (needle serve with its actor, pals view, publish) and have every pal and agent step forward and say who it is | requirement | closed | P2 | pals | I-5 | NS-76 | agent |
| NS-79 | The actor runs the gates on the untouched baseline too, so an agent's report can say a failure is pre-existing (merged into NS-179) | requirement | closed | P2 | agents | I-0 |  | agent |
| NS-81 | Rename metric to measure everywhere (config [measure.NAME], hs measure add, stats, dashboard), keeping [metric.NAME] and 'metric add' as accepted aliases, per docs/ontology.md | requirement | closed | P1 | haystack | I-1 |  | agent |
| NS-82 | Cold-agent onboarding: CLAUDE.md 'Working in needlestack' and AGENTS.md; docs/ontology.md governs checks and roles | requirement | closed | P1 | repo | I-0 |  | agent |
| NS-83 | Pin needlestack's own features: for each atlas capability, 2-4 claims bound to the existing tests that prove them (executable docs), so coverage is visible and verify guards them | requirement | closed | P1 | haystack | I-1 |  | agent |
| NS-84 | Command pins in .haystack take an optional capability so they count toward atlas coverage | requirement | held | P3 | haystack | I-1 |  | agent |
| NS-87 | Dashboard: measures in their own compact strip so tiles stay one row | requirement | held | P3 | page | I-3 |  | agent |
| NS-89 | The lobby: every running service, worker, agent session and puppeted pal registers its presence in the postbox (who, what it runs, why, for whom) with a heartbeat; dead ones drop out | requirement | closed | P1 | pals | I-3 |  | human |
| NS-90 | Pals know the machine: a wake includes the lobby, the pals and their bindings (labels, never tokens), so asking the frog who is up gets a true answer | requirement | closed | P1 | pals | I-3 | NS-89 | human |
| NS-91 | needle serve, hs listen and each agent session enter the lobby with their intent (job, item); the dashboard shows the lobby | requirement | closed | P2 | pals | I-3 | NS-89 | agent |
| NS-92 | Product shape: haystack (free dev tool), needle (free dev tool), needle cloud (paid service: the lobby and register across machines and teams) | direction | closed | P2 | pals |  |  | human |
| NS-93 | The needle dashboard shows the lobby (GET from the postbox): services, workers, agent sessions with their job, puppeted pals | requirement | held | P2 | page | I-3 |  | agent |
| NS-94 | Agents can read the lobby over needle MCP (who else is working, on what) so they coordinate instead of colliding | requirement | held | P2 | lobby | I-3 |  | agent |
| NS-95 | Register merge driver: docs/register.md merges by row id, so a state change and a new row never conflict | requirement | open | P1 | landing | I-2 |  | agent |
| NS-96 | hs lane list\|new\|adopt\|rm: adopt existing worktrees as lanes; new lanes are isolated clones under 10 MB, worktrees above | requirement | closed | P1 | landing | I-2 |  | agent |
| NS-97 | hs agent run --lane ID: start an agent profile in a lane without needle, fetch its commits back, gate, receipt; hs listen calls it | requirement | closed | P1 | agents | I-2 | NS-96 | agent |
| NS-98 | Ladder rung 1: local-model trials (classify, small conflicts, summaries) recorded as measures; shadow until a task kind graduates | requirement | held | P2 | landing | I-4 | NS-25 | agent |
| NS-99 | Ladder rung 2: a rebasing agent in a conflicted lane, under a daily frontier budget measure | requirement | held | P2 | landing | I-4 | NS-98 NS-97 | agent |
| NS-100 | Landing scenarios as drydock fixtures (clean batch, culprit lane, register-row, lockfile, true conflict): tier-0 tests and the local model's answer key | requirement | held | P1 | landing | I-2 |  | agent |
| NS-101 | Agent job copies are never cleaned up: ~1000 needle-job-* entries in TMPDIR (including .mcp.json files) | defect | closed | P2 | agents |  |  | agent |
| NS-102 | Hayfile: Haystack's configuration under a name that matches Needlefile; .haystack is still read | requirement | held | P3 | haystack |  |  | agent |
| NS-103 | Brief enrichment: a pure step adds the files, functions and pinned tests an item likely touches (item words, atlas capability, grep) before an agent starts; weak agents need pointers | requirement | closed | P1 | agents | I-4 |  | agent |
| NS-104 | Continue-nudge: when an agent stops with no diff or no test, the actor resumes its session (bounded, e.g. twice) with what is missing; profiles declare a resume command (codex: drop --ephemeral so the session can be resumed with `codex exec resume ID PROMPT`; claude: `--resume ID`) | requirement | closed | P1 | agents | I-4 |  | agent |
| NS-105 | An agent that ends with no changes, or claims edits that are not in its diff, is gave-up (to a person), not done | defect | open | P1 | agents |  |  | agent |
| NS-106 | needle job N shows the agent's run events (commands, messages, friction); --json includes runs for agent jobs | defect | open | P2 | agents |  |  | agent |
| NS-107 | Staffing: a pure function routes each ready item to the cheapest agent likely to land it (task shape × measured success per agent per kind), local first where trials say so | requirement | held | P2 | plan | I-4 | NS-98 | agent |
| NS-108 | Lanes get the repository's dependencies (link node_modules or run the install support task) so gates run in a fresh lane (fixed in 19afeec as NS-178) | defect | closed | P2 | landing | I-2 |  | agent |
| NS-109 | pals chat enters the lobby while a chat is open | requirement | held | P3 | lobby |  |  | agent |
| I-8 | Pals-out: pals name themselves, gather in one shared room, and help design the system around themselves; the person reviews and understands rather than codes | initiative | open | P2 |  |  |  | human |
| I-9 | Stories and sprints: a product view over the same register; tickets gather into stories, stories into sprints, with repo evidence for what moves the most at once | initiative | held | P2 |  |  |  | human |
| NS-110 | Pal slash-commands in chat (/name, /emoji, /brief, /who, /help) | requirement | closed | P2 | pals | I-8 |  | agent |
| NS-111 | Adoption is meeting someone: a new pal proposes its display name, face, colour and a one-line self-description (from its animal, brief, the household and what company the person wants); the person keeps it, asks again or chooses; the id stays for messaging; /introduce /reconsider | requirement | open | P2 | pals | I-8 | NS-110 | agent |
| NS-112 | pals with no command opens the shared room: speak to all your pals at once | requirement | closed | P2 | pals | I-8 |  | agent |
| NS-113 | pals view redesign: light theme, elemental-chromatic (pure red, green, blue), geometric forms and emoji fading into a cloudy white background (shipped in 61c436b) | requirement | closed | P3 | pals | I-8 |  | agent |
| NS-114 | Spec needle-to-pal messaging: needle can puppet or message pals adopted by a haystack worker, and any two pals that see the same needle can talk both ways | direction | closed | P2 | pals | I-8 | NS-75 | human |
| NS-115 | Spec a haystack service as a local agent forum and flag board (one machine), with needle coordinating across projects and machines | direction | closed | P2 | haystack | I-3 |  | human |
| NS-116 | Write needle's user stories as the paid flagship: the GitHub repo page for the 2030s, agentic at its core, explorable graphs, immersive from the foundations up | requirement | open | P1 | page | I-6 |  | agent |
| NS-117 | Stories: gather related register items into stories (same register, a story column or rows), and organise stories into sprints | requirement | open | P2 | plan | I-9 | NS-116 | agent |
| NS-118 | Story evidence: from repo context, find which architectural change would close the most tickets at once (grows from NS-71 spike) | requirement | open | P3 | plan | I-9 | NS-117 | agent |
| NS-119 | Build strategy settings: how work is chosen (feature map depth- or breadth-first; defects by severity, pervasiveness, or other), read by next and steer | requirement | held | P2 | plan | I-5 |  | agent |
| NS-120 | A query language over the register: quick expressions to read different views off it (punchlist, atlas, stories are queries) | requirement | held | P2 | register | I-1 |  | agent |
| NS-121 | Support scripts in .haystack/support (shell, python, ts) that run like an hs repl: call intrinsics and other support tasks, query the register, list and manage running processes | requirement | held | P2 | repo | I-1 |  | agent |
| NS-122 | Handoff friction: track every time a person has to nudge, re-brief, correct or rewrite an agent's work, per agent and task kind (a measure), separately from the friction agents hit | requirement | closed | P1 | agents | I-0 |  | agent |
| NS-123 | Experiment: a slim agent loop for small local models (read, search, edit in the lane, run named tests: capabilities, no shell) instead of codex's ~77k-token prompt; compare on the landing scenarios | requirement | open | P2 | agents | I-4 | NS-100 | agent |
| NS-125 | The agent substrate (claude, codex, local model) belongs to the worker, not the dispatch: workers advertise what they run, and work is sent to a worker | requirement | held | P1 | runner | I-3 |  | agent |
| NS-126 | Decide how far pals sit underneath: identity, presence, messaging and ordering for workers and agents built on pals, with needle and haystack as clients | direction | closed | P1 | pals | I-8 |  | human |
| NS-124 | needle point: one pass that orients every haystack, lists the fleet, finds idle workers, takes the top item of a global punchlist and dispatches it to a free worker in that repo; otherwise cleans up and makes sure every active worker has a task | requirement | held | P1 | plan | I-5 | NS-125 NS-133 | agent |
| NS-127 | Pointers weight words by rarity across the repo (IDF), so common words (needle, json, message) stop outranking distinctive ones; NS-101 currently misses prepareWorkspace in actor.ts | defect | held | P2 | agents | I-4 |  | agent |
| NS-128 | The agent brief gives exact command forms: run from the copy's root, one command at a time, no pipes, ';' or redirects (e.g. `bun bin/hs verify`, not `bun ../../bin/hs verify 2>&1 \| tail`); edit with the Edit tool, not shell scripts | friction | open | P2 | agents | I-0 |  | agent |
| NS-129 | The claude agent profile runs inside Claude Code's OS sandbox in its lane (goals not from the register require it) | requirement | closed | P1 | security | I-0 |  | agent |
| NS-130 | Pals talk both ways through posts addressed by pal id; needle relays posts between postboxes so pals that see the same needle can talk | requirement | held | P2 | pals | I-8 |  | agent |
| NS-131 | needle's room becomes a board on the postbox (one store); needle bridges it between machines | requirement | held | P2 | postbox | I-3 |  | agent |
| NS-132 | Flags: single-bit shelf documents with owner and expiry (e.g. flags/hold-landing) that hs, needle and pals read | requirement | held | P2 | postbox | I-3 |  | agent |
| NS-133 | hs work: Haystack runs its own repository's agent lifecycle: next item, free worker, brief from its own knowledge (pointers, design docs, notes), land, send back on failure, escalate within budget | requirement | closed | P0 | agents | I-5 | NS-97 NS-25 | agent |
| NS-134 | One allowlist per agent profile, shared by its command and its resume command (today they are two copies that drift; the resume copy lacks the gate commands, and syncing it by hand was refused by the safety classifier, so a person must) | friction | open | P2 | security | I-0 |  | human |
| NS-135 | hs land closes the landed lanes' register items in the landing commit (Haystack owns the lifecycle; needle stops closing them) | requirement | open | P1 | landing | I-2 |  | agent |
| NS-136 | Agents can try the CLI they are building inside their sandboxed lane (e.g. allow bun packages/*/src/cli.ts and bun bin/hs read-only subcommands); a permission change for a person to approve | friction | open | P2 | security | I-0 |  | human |
| NS-137 | Opt-in live check (test:live) that Claude Code's sandbox confines an agent: a sandboxed write outside the lane must fail | requirement | open | P2 | security | I-0 |  | agent |
| I-10 | Products: vibecraft (the DX face, recipes, vibecraft home) and needle cloud (the technical flagship), around always-free local tools | initiative | held | P2 |  |  |  | human |
| NS-138 | vibecraft: one command that starts, connects and stops the stack (needle serve with actor, hs listen per repo, pals view) and opens the shared room; vibecraft status shows the lobby, what waits on you and frontier spend | requirement | open | P2 | cli | I-10 |  | agent |
| NS-139 | Recipe format: a shareable bundle of support scripts, agent profiles, pin/ratchet templates, build strategy and pal personalities that lands as reviewed changes under .haystack/, never running code at install | requirement | open | P2 | repo | I-10 | NS-121 | agent |
| NS-140 | vibecraft home: publish and fork recipes and feature maps; opt-in aggregated landing and handoff-friction numbers rank them | direction | open | P3 | page | I-10 | NS-139 | human |
| NS-141 | Check the vibecraft name (trademark, npm and domain) before anything ships under it | support | open | P2 | cli | I-10 |  | human |
| NS-142 | Pals voice controls: a house style in pals.toml shared by every pal (/style), per-pal brief on top; measure how pals sound (repetition, self-description) on a fixed set of chat prompts with the local model | requirement | open | P2 | pals | I-8 |  | agent |
| NS-143 | Claude Code's sandbox (NS-129) blocks bun launched through a shell, so 18 e2e tests and the bun pin fail inside agents' lanes and they cannot check their own work; allow the bun toolchain in the sandbox settings, then prove it with NS-137 | defect | closed | P1 | security | I-0 |  | agent |
| NS-144 | hs work's frontier budget is per run; make it the $5/day cap from the direction decision, measured across runs from receipts | defect | closed | P1 | agents | I-0 |  | agent |
| NS-146 | hs sweep: reclaim expired leases, extra stations, legacy needle-job copies and their .mcp.json files, and stray Haystack temp dirs; print bytes reclaimed; run from the daily support schedule; workspace_bytes measure | requirement | open | P1 | repo | I-2 |  | agent |
| NS-147 | Test hygiene: the nine test files that leave temp repos behind clean them up, and a temp_leaks ratchet at zero fails the gate if a test run leaves any | defect | closed | P1 | e2e | I-0 |  | agent |
| NS-145 | Workstations: a fixed number of persistent, reset-not-recreated working copies per repo ([work] stations), leased to a builder for one item and given back on land, return or expiry; hs agent run and hs work lease one; the per-job copy is retired | requirement | held | P1 | agents | I-2 | NS-146 | agent |
| NS-148 | Name populations honestly: punchlist, stats and needle label 'defects' vs 'defects and friction' the same way, and 'items' means work items (not initiatives) everywhere, or says rows | defect | open | P1 | register | I-1 |  | agent |
| NS-149 | The atlas shows proof density, not just coverage: claims per capability beside open items, so '20/20 pinned' cannot read as feature completeness | requirement | held | P2 | register | I-1 |  | agent |
| NS-150 | Ontology words in code: 'worker' means a Haystack process; hs work and needle call an agent profile a profile, not a worker (until NS-125 lands) | defect | held | P2 | agents | I-5 |  | agent |
| NS-151 | Structural test: no pal voice receives a tool or execution interface, and pal code paths cannot spawn processes except the declared outlets | requirement | open | P1 | pals | I-8 |  | agent |
| NS-152 | Provenance in pal messages: show sources (shelf refs, freshness) and mark speech through a binding ('Pip · via ci') apart from the pal's own view | requirement | open | P2 | pals | I-8 |  | agent |
| NS-155 | Pal notebooks: a bounded, human-readable notebook per pal in the postbox, written only by that pal, non-authoritative; /notes /remember /forget /clear-notes | requirement | held | P2 | pals | I-8 | NS-111 | agent |
| NS-156 | Room participation: mentions answer; @all suppresses repeats across pals; unaddressed at most one or two interested pals; silence is tested | requirement | open | P2 | pals | I-8 |  | agent |
| NS-159 | Feedback bridge: Haystack or needle may read selected pal observations as labelled, non-authoritative context, and a brief shows exactly which it included; never a command | requirement | held | P3 | pals | I-8 | NS-155 | agent |
| NS-153 | A failing pin, ratchet or measure shows its command's stderr tail, not only 'does not hold' (agents blamed bun for days because the real error, diff: Operation not permitted, was hidden) | friction | open | P1 | haystack | I-1 |  | agent |
| NS-160 | Agents are addressable in the room: @butterfly reaches needle; while it works, the message joins its job and is delivered at its next resume; when idle, it is answered from its record (last jobs, summaries, receipts) | requirement | open | P1 | agents | I-8 |  | agent |
| NS-161 | Conversation mode: receipts keep the agent's session id, so needle can resume a finished session with no tools to answer questions about its work (frontier cost counted against the daily cap) | requirement | held | P1 | agents | I-8 | NS-160 | agent |
| NS-162 | Builder continuity: each agent identity keeps a notebook of what it learned about the repository, written by the agent, reviewable, and included in its next brief as labelled context, so 'the same butterfly' means something | requirement | held | P2 | agents | I-5 | NS-155 | agent |
| NS-163 | hs mcp drives work under a 'work' grant: hs work (the ladder, review mode by default), lane list, land --dry-run and sweep, so an agent can run the lifecycle without needle | requirement | open | P1 | haystack | I-5 |  | agent |
| NS-164 | MCP answers are sized for a model: plan, stats and verify have a short form by default (plan is 16 KB of JSON, a verify receipt 14 KB) and a full form on request | friction | open | P2 | haystack | I-1 |  | agent |
| NS-165 | A note tool on both MCP servers (haystack note: raw intake), so friction goes where it belongs instead of a register_add with kind=friction | requirement | open | P2 | register | I-1 |  | agent |
| NS-166 | Haystack owns its tasks: hs run TASK runs a declared task; a task may carry a cron; hs wake runs the tasks due now (missed is lost); needle's Needlefile schedules shrink to cluster-level ones | requirement | open | P1 | repo | I-1 |  | agent |
| NS-167 | needle wakes a cluster: for each registered haystack (repos, later machines) nudge hs wake and pals wake-up, gather what the pals said, then put free staff to work (with NS-124 needle point) | requirement | open | P2 | plan | I-3 | NS-166 | agent |
| NS-168 | One small language, two scopes: hacksaw (Haystack's expressions for gates, register rules, measure bounds, task conditions) and needle-lang (queries and operations over the haystack network; docs/needle-cli.md 'Needle language'); write the design | direction | held | P2 | register | I-1 |  | human |
| NS-169 | Audit the historical docs (product, architecture, roadmap, configuration, haystack, space-needle, needle-cli, vertical-slice, local-first, repository-intelligence, project-faq): give each a status line (current, stale, superseded by …) per the precedence | support | held | P2 | cli | I-1 |  | agent |
| NS-170 | A health meter worth glancing at: hs stats opens with one clean line (verify, open P0/P1, flow, trend) and every measure and ratchet with a sparkline; the same line on the shelf, the dashboard and from the pals | requirement | open | P1 | haystack | I-1 |  | agent |
| NS-171 | Pals as a product from the ground up: the names library alone (alliterative names, emoji, colours) is publishable; one shared terminal style (ink, boxes, shimmer, typing) for hs, needle and pals, with clear rendering rules | requirement | held | P2 | pals | I-8 |  | agent |
| NS-172 | Ladder inner runs report to their job, and their events show under it (they posted to job:0, and needle job showed none) | defect | open | P2 | agents | I-0 |  | agent |
| NS-186 | Standing knowledge: a pal that reads the shelf gets the current summary of every document it reads on every turn (and in the room), not only what changed since it last looked; 'news' is a marker on top, not the whole of what it knows | requirement | closed | P1 | pals | I-8 |  | agent |
| NS-187 | Grounding check: a pal reply that names a register id, file, job or number not present in what it was given is flagged before posting (retried once, then marked 'unverified'); a live eval (test:pals:local) asks fixed project questions and records the grounded rate as a measure | requirement | open | P1 | pals | I-8 | NS-186 | agent |
| NS-188 | Two kinds of pal: readers (they read the shelf and answer about the project) and company (no reads; asked about the project, they say so and point to a reader). Adoption asks which; the room sends project questions to readers first | requirement | open | P2 | pals | I-8 |  | agent |
| NS-189 | Each pal's colour is a hex value written to pals.toml at adoption and shown in pals list and the profile; it is an accent (token, name, card edge, terminal name), never the colour of body text | requirement | open | P3 | pals | I-8 |  | agent |
| NS-190 | Grooming is hand-editing: the register has no command to change an item's priority or text, no 'duplicate of' or reason for a state change, and held had no effect on next until 2026-12-02 | friction | open | P2 | register | I-1 |  | agent |
| NS-195 | A fresh hs init leaves a repo whose first hs verify fails ('[register] sources is empty') with no next step. Init should scaffold docs/register.md, docs/notes.md and an atlas stub, a test task that passes with no tests yet (bun test --pass-with-no-tests), a check task and a land gate, so verify passes and says what to do next (found adopting examples/mdlinks) | friction | closed | P1 | haystack | I-1 |  | agent |
| NS-196 | Agent profiles are 25 lines of opaque argv copied by hand from another repo; offer named presets (claude-sandboxed, codex-lmstudio, ...) that hs init can add and .haystack can name, with overrides | friction | open | P2 | agents | I-1 |  | agent |
| NS-197 | One package (needlestack) installs hs, haystack, needle and pals together, so haystack cannot be installed alone though the product says each tool is useful alone; bun link also prints advice about package.json dependencies that does not apply | friction | open | P2 | cli | I-10 |  | human |
| NS-198 | README drift: it still documents hs metric add (renamed to measure in NS-81); the README's commands should be checked by a pin that runs each one's --help | defect | open | P3 | cli | I-1 |  | agent |
| NS-199 | hs register add and hs note warn of near-duplicates with local embeddings: the three most similar items at or above 0.82 cosine (nomic-embed-text), so the writer merges or writes it differently; it says so and carries on when no embedding model answers. In the 2026-12-02 sweep all four known duplicates scored 0.82-0.88, ranking 11th-179th of 17,766 pairs | requirement | open | P1 | register | I-1 |  | agent |
| NS-200 | Suggested stories: group the register by embedding similarity (single link at 0.86 gave 14 readable groups on 2026-12-02, e.g. the lobby NS-89/91/93/94, pins and atlas NS-20/47/83/84/149) as a starting point a person names and edits | requirement | open | P2 | register | I-9 |  | agent |
| NS-204 | The keeper: 'pals' with no arguments opens a chat with 🏡 the keeper, who answers about the household from read-only data (characters, reads, schedules, outlets, binding labels, the lobby, doctor) and proposes household commands it never runs; 'pals room' is the lounge (docs/design/2026-12-02-the-keeper.md) | requirement | open | P2 | pals | I-8 |  | agent |
| NS-205 | Confirmed household commands: the keeper's proposals (/adopt, /rename, /update, /bind, /unbind, /wake, /play, /doctor; /forget with the name typed back) run through the pals CLI's named commands after the person says y; the model's text is parsed against that fixed list, never executed | requirement | open | P2 | pals | I-8 | NS-204 | agent |
| NS-206 | Dreaming: nightly (or /dream) the keeper reads the day's rooms, playground and chats and writes each pal's notebook and a household journal (what fell flat, what joe cares about); notebooks are bounded, editable, context never authority; measured with pals-talk scenes (does a pal stop repeating what fell flat) | requirement | open | P3 | pals | I-8 | NS-155 NS-204 | agent |
| NS-207 | Characters hold: the dragon asked about the project gave statistics instead of a 'what if' (2026-12-02). Add a pals-talk scene per character (mouse sums up and names a next step, dragon proposes one ambitious what-if, donkey names a weak spot) and measure adherence on gpt-oss-20b; tune the briefs from the numbers | requirement | closed | P2 | pals | I-8 |  | agent |
| NS-208 | hs validate ITEM\|capability\|all runs the proofs of one item or capability (the gists' dynamic truth): the pins its atlas entry names, with receipts that the next hs verify reads, so 'is NS-12 still true?' is one command | requirement | open | P1 | haystack | I-1 |  | agent |
| NS-209 | Held numbers already in a repository (*baseline*.json, *ratchet*.json, *census*.json) are ratchet sources as they are: hs ratchets reads each numeric value with its direction, reading, slack and freshness, without writing a command per value (the gists' ratchetSources) | requirement | open | P2 | haystack | I-1 |  | agent |
| NS-210 | Pins say what kind of question they ask (presence, absence, causality, contrast, continuity, parity, invariant, budget, editorial), and hs atlas names capabilities held up only by shallow presence pins; human acceptance is its own dimension whose honest value may be 'not read' | direction | open | P2 | haystack | I-1 |  | agent |
| NS-211 | From a diff, the cheapest relevant test plan: the pins, capabilities and items its files touch, the few tests to run first, then the broader gates it cannot replace (the gists' 'cheapest relevant test plan') | requirement | open | P2 | ci | I-1 |  | agent |
| NS-212 | Evidence health: tests that prove several claims (fragile bottlenecks), claims whose test is gone or renamed, open items with no executable path, owner or recent evidence; one report, every number linked to its rows | requirement | open | P2 | haystack | I-1 |  | agent |
| NS-214 | hs register show ID explains itself the way the gists ask every verdict to: the row as written (its words, file and line), the item as read (its state), and where it lands in each view (punchlist rank and why, atlas place, next best reason) | requirement | open | P2 | register | I-1 |  | agent |
| NS-215 | A register may be more than tables: wanted behaviour as scenarios in feature files beside the code (the Kyrie shape, where a met scenario names its spec and test), read as items and pins without moving them | direction | open | P3 | adopt | I-1 |  | agent |
| NS-217 | Words after a support task reach the repository's wrapper as "$@" only from the terminal; decide whether needle jobs and MCP calls may pass them too (as a declared args input), or only named inputs | direction | open | P3 | adopt | I-1 |  | agent |
