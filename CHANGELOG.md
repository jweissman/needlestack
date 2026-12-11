# Changelog

Each release, newest first. `release.yml` writes these; a tag is never moved, so a fix is a new version.

## v0.3.0 (2026-12-11)

Colour by default; a failure names the claim and the reason; reading commands no longer run the suite; adoption: parity needs a passing baseline, init proposes the gate a repository wires; a sprint closes on a release.

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.0/install.sh | sh`

Closed in the register:

- NS-95: Register merge driver: docs/register.md merges by row id, so a state change and a new row never conflict
- NS-258: hs land leaves the lanes it landed (apps/haystack/src/land.ts): after a rebase-ff landing the lane still shows +1 (new commits on trunk), so hs warden proposes landing it again; landing should remove the lane, as hs work does, or mark it landed
- NS-285: An agent's lane cannot read node_modules/bun-types, so the API docs CLAUDE.md points to are unreachable, and probing a Bun API needs approval for bun -e or a heredoc script; give lanes a read-only path to the installed type docs (note from job 187)
- NS-320: Measure hs stats on Kyrie's clone: the 2026-12-07 retrial took 41.5 s unconfigured (14 guessed sources, before NS-330's incremental, cached history); on 2026-12-10 a Kyrie-shaped synthetic (2,800 rows, 1 MB, 200 register commits, 5,201 commits) takes 2.3 s cold and 0.19 s warm, so re-measure on the real clone with its explicit config; the target is under 3 s cold (mission m1)
- NS-333: Providers supply numeric ratchets: a manifest's held values (Kyrie keeps 1,019 in 26 files) gate like .haystack ratchets, fail closed, and tighten by hs ratchets --update; confirm the gap on Magpie first (docs/decisions/2026-12-07-surfaces-registry-and-scale.md)
- NS-335: The plumbing contract: every plumbing command's --json carries a schema number and documented exit codes, proved by contract tests; prose output is never parsed by hs's own porcelain (docs/decisions/2026-12-07-surfaces-registry-and-scale.md)
- NS-359: Support permissions are never guessed down (issue #7): init gives a support task it cannot prove read-only permissions = ["unknown"], which no agent, MCP, steward or warden grant reaches; high-risk verbs and shell constructs (push, rebase, cherry-pick, >>, rm, gh, curl) only raise it; hs support explain says per task whether its permissions are authored, inferred or unknown, and why
- NS-360: An effects vocabulary for support tasks (issue #7): repository read, working-tree write, history write, remote read, remote write, external state write, delegation; declared beside the wrapper without duplicating it; receipts record the declared effects and the definition used; existing coarse grants keep their meaning until migrated explicitly (relates NS-301)
- NS-361: Gates choose fail-fast or collect (issue #9): [gate.NAME] mode = "fail-fast" | "collect" (collect stays the default); declared order in both; a requirement after the first failure is not run, with cause "blocked by REQ", in JSON, terminal, CI comment and receipts; skipped work never makes a gate pass; providers still hydrate once
- NS-362: A durable landing queue (issue #8): hs landing queue|enqueue|hold|resume with stable entry IDs, exact SHAs, batches and append-only state transitions (queued, held, gating, landing, waiting-for-CI, landed, failed, remote-red); read-only through CLI, JSON, MCP read and stats; enqueue, run and land are separate grants
- NS-363: hs landing run [--watch] (issue #8): one active landing per trunk under a lease; a declared trunk-status capability stops the queue when main is red, except entries explicitly marked mend; a candidate's gate failure fails that entry and continues, a landing that turns the remote red stops the queue; execution delegates to declared support or hs land; resumes from evidence without pushing twice
- NS-364: The landing-queue acceptance journey (issue #8): a fixture with a fake remote CI and a repository gate-land capability walks enqueue, hold/resume, land, a gate failure that continues, an exact batch gated before landing, remote red stopping the queue, a mend entry allowed while red, a restart mid-CI, and a read-only grant refused
- NS-367: A support task with no permissions key reaches every grant (found landing NS-359): absent should mean unknown to agents, MCP, steward and warden, with hs lint naming each such task and an explicit migration, since today's configs rely on it
- NS-368: Not run shows everywhere a gate is read (rest of issue #9): the CI comment's tally, hs stats' GATES and attention show requirements a fail-fast gate did not run as not run, blocked by REQ; prior evidence for them is shown apart, as prior
- NS-369: An operator briefing (issue #10): hs attention gains what it cannot see today: the remote trunk's CI state, lanes and their landing state, the landing queue and its lock holder, and gates stale at HEAD; one line names the smallest safe next action and the rows, evidence and queue position that put it first; runs nothing heavy
- NS-370: hs assess respects the repository's test lanes (issue #10): it reads declared lanes and recorded timings (a [assess] lanes map or the repository's own file, e.g. test/timings.json) and proposes the cheapest sufficient local commands, never a spec the policy gives to CI; specs with no timing are named, with the command that measures them
- NS-372: A support run's receipt is usable by a person (issue #10): the task's definition digest, the revision run at, inputs, duration, retry, exit disposition, the failure's tail and the next command; hs support NAME --last shows it
- NS-373: init proposes a curated support shortlist (issue #10): the few tasks a gate or a person needs (test, check, lint, the landing procedure), each with why, and lists the rest as found but not proposed, instead of every package script and wrapper arm
- NS-378: Reconcile the health meter with 'no single score from unlike evidence' (issue #10 guardrail): hs health's 0-100 meter folds defects, features, debt and cold together; decide whether it stays a convenience beside the dimensions, or goes
- NS-382: Commands are added linearly: each hs command is one file under apps/haystack/src/commands/<group>/ that exports its registry entry (words, group, mode, summary, help, handler); the registry is the directory, so adding a command touches one new file and nothing else (no switch, no import list, no help table), and a test proves a new file appears in help, MCP and the registry
- NS-383: Where Rust saves time, measured: per command and per phase (startup, config, register parse, atlas, providers, report), cold and warm, at examples, needlestack and 10k/100k synthetic scale, hs (Bun) against hsr; plus what share of real invocations (from receipts) hsr answers today; a report in docs/design that recommends keep, grow (e.g. silver compilation, report generation, gold queries) or drop hsr
- NS-385: A formal model of haystack: its entities (item, capability, pin, proof, ratchet, measure, gate, provider, receipt), their relations and invariants, the lifecycle of each, what is source, derived and cached (bronze, silver, gold), checked against the code and the ontology; written as docs/design, naming contradictions and missing ideas
- NS-386: Consolidate the docs around hs alone: one map from docs/index.md, superseded designs marked, needle- and pals-era pages moved under a frozen heading, the original gists and briefs reviewed for ideas the register has lost
- NS-387: Freeze needle and pals in this repository (docs/decisions/2026-12-09-haystack-alone.md): bun test and the gates skip them, their ratchets and gates leave .haystack, their open items are held, their code stays runnable by explicit path; hs's own dependence on packages/postbox stays
- NS-388: hs land judges a lane by trunk's .haystack, so a lane that changes the gate cannot land (NS-387's lane removed the needle ratchets; trunk's gate still ran them and failed). Keep the property that a lane cannot loosen its own gate: run trunk's gate and the lane's, require both, or show the config diff in the receipt for a person to approve with --accept-config
- NS-389: A failed repo:test in a landing receipt keeps only bun's summary lines (327 pass, 1 fail), never the failing test's name or output, so a flaky failure under load (NS-387's landing, with seven suites on the machine) cannot be told from a real one without rerunning everything; keep the (fail) lines and their tails
- NS-390: A missing thing counts as passing: a ratchet whose committed baseline is gone is 'unbaselined' and holds (execute.ts:324), and --update then adopts today's value however bad; a moved Markdown register only warns; a deleted pin line is never noticed. Missing evidence is unknown, never held; --update refuses to re-adopt a lost baseline (docs/design/2026-12-09-a-formal-model-of-haystack.md)
- NS-391: One census for every set of identities: Markdown items, atlas capabilities and atlas pins get what provider IDs have (a census that only grows without a person, configured means required, a source that has ever been read is an error when missing) (docs/design/2026-12-09-a-formal-model-of-haystack.md)
- NS-392: A verdict over a set must cite that the whole set was read: a held value with no command to read it (held.ts:79), a pin whose test never ran (pins.ts:189) and a register: gate rule over a provider that faulted (gate.ts:120) all count as holding; each becomes unknown with its cause (docs/design/2026-12-09-a-formal-model-of-haystack.md)
- NS-393: Causes by default are wrong causes: a typo in a gate requirement (pin:nosuch/*, ratchet:todoz) is reported as cause product (gate.ts:157,168); a test runner that left no report records the test failed (pins.ts:274); receipts call unknown failed. A misconfigured requirement is cause config, lint checks every gate's requirements, and one outcome table maps outcome and cause to receipt, exit code, CI line and kernel answer (docs/design/2026-12-09-a-formal-model-of-haystack.md)
- NS-394: Three commands accept a provider snapshot by three tests (verify, any passing gate, pins: gate.ts:173, execute.ts:684), and a pin's verdict reads recorded runs from any revision (pins.ts:173); one acceptance rule (only the verify gate's passing verdict accepts) and runs that count only at their revision or inputs (docs/design/2026-12-09-a-formal-model-of-haystack.md)
- NS-395: verify is one gate (docs/decisions/2026-12-09-verify-is-one-gate.md): one resolver from config to the verify gate ([gate.verify], else the built-in checks written as a default gate); hs verify, the kernel's verify op and receipts all use it and name verdicts by requirement; in pure mode a requirement that needs a command is judged from the latest recorded observation at this revision, else unknown naming the command; blocks NS-384
- NS-397: Landing publishes a revision its own gate did not judge (external review, 2026-12-09, reproduced: a [gate.land] check sensitive to register state passed on the stacked commit, then land wrote a closure commit and moved main to it; hs gate land on that published commit fails): stage the register transitions in the candidate before the final gate and publish exactly that candidate, bisect subsets carry only their own closures, and the receipt's judged revision equals the published one #review
- NS-399: hs measure and hs ratchets print their own status words and exit logic (✓ for an observed value hs never read), apart from the evidence verdicts verify and gates use, so two views of the same ratchet can disagree (found landing NS-392); render both from one verdict
- NS-404: The identity census (NS-391) is complete: hs offboard removes the census file, the new-ID notice appears in verify and stats, and needlestack configures [register] census for itself so a lost item, capability or pin fails here
- NS-407: A command's boolean flags are declared in its own command file and the parser's BOOLEAN set is derived from the generated index, so two lanes adding flags no longer conflict in kit.ts (it conflicted twice today)
- NS-408: hs land checks the main worktree is clean before gating, and exits non-zero when the final fast-forward fails (today a dirty docs/register.md aborted the merge after the gate passed, and land exited 0 with only git's error)
- NS-409: Load-sensitive tests: landed-lanes.test.ts ('a new commit on a landed lane shows it ahead again') and others fail when bun test runs beside hs verify --pure or other lanes' suites; find the timing assumptions and make them load-proof
- NS-410: A selector over a field items do not have matches nothing in silence (hs register --where 'stream = landing' says 0 items): an unknown field is an error naming the fields there are, and stream (with unsorted) becomes a field #utilities
- NS-411: hs register show A B shows A and drops B in silence; show takes several IDs, and add warns when --capability names none in the atlas (add accepted 'nosuch') #utilities
- NS-412: Counts without a script: hs register --by FIELD[,FIELD] (state, pri, kind, capability, stream, facet, tag, owner) counts the selected items, and the kernel's items op takes the same where and by, so CLI, JSON, kernel and MCP give one answer #utilities
- NS-413: Register lists that read in a terminal: --fields id,pri,what picks columns, lines are cut to the terminal's width when it is one (never in --json or a pipe), and the usage names --where and that add assigns the next ID when --id is left out #utilities
- NS-414: hs register history ID: when the item was added and each change to its state, priority or words, at which commit and why, the landing that closed it, its lanes, and where code, docs and commits cite it (today: grep -rn plus git log -S) #utilities
- NS-415: hs lane list shows each lane's item and its state, and marks lanes whose item is closed or whose commits have landed, the ones lane rm can take #utilities
- NS-416: hs landing history [--days N | --since REF]: each landing with the items it closed, the lanes it stacked, the gate's time and the result, from the landing receipts (what landed today, without git log | grep Land) #utilities
- NS-417: hs register similar TEXT names the items most like TEXT (tidy's overlap) so a person checks before filing, and add says so when the new item looks like an open one #utilities
- NS-418: docs/haystack/questions.md: the twenty questions a maintainer asks (where things stand, what waits on me, what traces to issue N, what landed today, …), each answered by one hs line, each line pinned by a test that runs it on a fixture #utilities
- NS-419: hs land closes only the lane's own item: a lane commit that does several ('NS-411, NS-412, NS-413: …', 'NS-388 …; NS-389 …') leaves the others open, closed by hand three times on 2026-12-09; land closes every item the lane's commit subjects lead with, and says which #utilities
- NS-420: main was red in CI for 16 landings (8ad8e2c..14d31e7) and nothing local said so: hsr's porcelain parity ran only in CI, and the identity census made hs lint --json differ from hsr's; the landing gate runs parity when hsr sources or the outputs it mirrors change (or the director's loop reads CI after each push), and a red remote trunk stops the next landing (NS-363's trunk status)
- NS-421: A required register rule passes when a source disappears (external review, reproduced): with [gate.verify] = ['register:no open P0'] and the P0 in a second committed register file, deleting that file makes hs register report 0 P0s, verify pass and attention say nothing; the register result carries source completeness (never-created vs once-committed-now-missing), an absence claim over partial data is unknown, read-only counts say they are partial; test that exact gate without lint #review
- NS-422: A failed landing reports items as closed (external review, reproduced): an ff-failed landing's receipt lists closed: TK-1, so hs landing history and hs register history say closed while the register says open; receipts record proposed closures on the candidate apart from applied closures on trunk, applied derived only after trunk moves, old failed receipts read as attempts #review
- NS-423: Two successful register writes can lose one (external review, reproduced with a barrier at the similarity lookup): two add --apply processes both planned ITEM-2 and both exited 0; only the second survived. Writes are conditional on the file version the planner read (fresh read under a lock, atomic replace, stale plan rejected or retried), optional similarity work moves out of the write window, and notes capture and triage get the same discipline #review
- NS-424: Register writes lose or reinterpret fields (external review): add on a table without needs/kind/initiative/capability columns accepts and drops them; --section Parser picks 'Parser cleanup' (last substring match); front matter drops --needs and accepts a nonexistent one; a checklist reads 'Pick @scope/pkg and P0 wording' back as P0, owner scope; close --reason on a checklist saves only the checkbox. Preview and apply parse the proposed file and verify every requested field survives and other items are intact; refuse what a format cannot hold; exact section match, refuse ambiguity; dry run shows the diff #review
- NS-425: hs note -m 'Tokenizer → EOF' is read back as triaged to EOF with its text cut (external review): the trailing arrow in a note body is taken for triage metadata; give triage an unambiguous form with a reader for old notes, and test capture-then-readback for punctuation, repeats and real targets #review
- NS-426: Closure is not delivery (external review): an item can be closed as a duplicate of itself, set active with a duplicate-of reason, and health and sprint count wontfix and duplicate as delivered; reject self-duplicates and contradictory overrides, keep the four states and add a closure disposition where the source says it, count a bare closed row as closed without inventing delivery #review
- NS-427: Effective status differs across views (external review): stats says 166 open while kanban splits 60 open and 106 held; punchlist ranks a held item first; plan blocks a child on its initiative's prerequisite but omits that prerequisite from blockers; attention stops the line on a P0 under a held initiative and sprint cycle carries it. Compute effective status and dependency edges once (inherited holds and prerequisites) and share them across plan, punchlist, attention and sprint; one fixture tested across all four (with NS-369, NS-304) #review
- NS-428: The history window invents and hides work (external review): after 201 prose-only commits, stats reports the window's first snapshot as new items and a closure, median open age 0; an item edited today shows unchanged for 38 days; a closing-reason edit never appears in per-item history. Rows at the window boundary are pre-existing with a before-window age bound, throughput counts only observed transitions, one event model for creation, material edits, state and disposition #review
- NS-429: Daily views mix evidence for HEAD with an edited worktree (external review): after verify passes on a clean commit and the register is edited, stats shows the passing receipt and attention says nothing needs you; and a fresh clone's hs landing history is empty because receipts are local. Show committed-revision evidence apart from evidence for current inputs (input digest), say unknown on a changed worktree, label landing history as local and recover closures from git (with NS-394) #review
- NS-430: Cross-command contracts, in text and JSON (external review): two writers keep both items or get an explicit conflict; a missing source makes absence unknown; a held initiative's child stays parked in every view; a landing's published commit is the revision whose evidence is shown afterwards. These are the acceptance tests for NS-421, NS-397, NS-422, NS-423 and NS-427 #review
- NS-433: Missions (docs/design/2026-12-09-ways-of-working.md) §1: [missions] register and dir, ids m<N>-<phase>-r<k> with optional adjective-animal names, exactly one active (lint), a brief per revision (goal, targets as gate requirements, epics, initiatives), hs mission [list|show|new|advance] and hs gate mission, status and ETA from observed velocity as a range or unknown; kernel and MCP read op #ways
- NS-434: hs news (docs/design/2026-12-09-ways-of-working.md) §6: eight lines at most, most important first: the mission and its ETA, the riskiest architectural piece, missed initiatives, what landed since, what needs a decision, trunk status; --json and --since; the mission line also heads stats, attention, health and publish when missions are configured #ways
- NS-435: hs domains [--boundary B] [--mermaid] (docs/design/2026-12-09-ways-of-working.md) §4: a boundary's modules as domains, items placed by cited files then capability, per domain open work, violations, churn and lines with a stated risk score; Mermaid draws modules, allowed edges, violated edges red and nodes classed by risk #ways
- NS-436: Epics (docs/design/2026-12-09-ways-of-working.md) §2: [epic.NAME] where selectors plus the register's initiative rows read as epics; hs epics gives each epic's completeness by effective state, register totals, uncovered items and overlaps; uncovered items warn in lint once an epic is declared #ways
- NS-437: Initiatives as standing deltas (docs/design/2026-12-09-ways-of-working.md) §3: [initiative.NAME] measure and per_sprint ('-2%', '-50', '+1'); hs sprint cycle refuses to close a sprint whose initiatives missed, naming start, now and needed (--force with a recorded reason); deltas in health and news, two misses running count against health #ways
- NS-438: Item-ID leases (docs/design/2026-12-09-ways-of-working.md) §5: hs lease ids --lane L [--count N] reserves a range in <git common dir>/haystack/id-leases.ndjson; register add in that lane allocates from it; land warns on an id outside the lane's lease and refuses one inside another's; released with the lane, used ids never reissued #ways
- NS-440: hs land reads any change to a [boundary.*] table as loosening it (NS-388): adding an informational capabilities map to [boundary.architecture] was refused as 'boundaries (architecture) loosened', and adding files to a layers module (which tightens it) would be too; judge loosening by what the gate enforces (allow edges, modules' globs shrinking, baseline growing, ignore growing), not by table equality
- NS-441: Support tasks cache by declared inputs: a [support.NAME] with inputs globs records its result against the digest of those files and the command, and a gate reuses a passing result at the same digest (repo:parity costs ~95 s per landing when nothing it reads changed; repo:test would gain too); an unknown or failed result is never reused
- NS-442: Item ids in hs text output are links to their register line: an OSC 8 hyperlink on a terminal (the text stays NS-363, a click opens docs/register.md:440), plain when piped or --json, and --markdown prints [NS-363](docs/register.md#L440) for Claude Code, PR comments and published pages; news, register, attention, punchlist and history first, from each item's source and line
- NS-444: hs landing hold ID without --reason does nothing and says nothing (found by NS-364's journey); hold should require a reason loudly, or record 'no reason given', never exit quietly having changed nothing
- NS-445: Two processes breaking the same stale lock can both end up holding it (lock.ts: P1 renames the stale lock away and creates its own, then P2's rename succeeds on P1's new lock); break by renaming to a unique name and checking the renamed file still holds the stale pid before unlinking, or take the lock by rename-over-stale
- NS-446: The tests_haystack ratchet's command names every e2e file, so each new e2e test edits that .haystack line: lanes adding tests conflict with each other (three times on 2026-12-10) and every such landing needs --accept-config; count by glob (./e2e minus the frozen apps' tests) so a new test file needs no config change
- NS-447: hs sprint retro: the sprint's report computed (plan done/carried/left, unplanned work and how it came in, intake, landings and refusals, evidence freshness, defects found from outside, new nouns, decisions and the last retro's actions), five questions answered on a TTY or from --answers FILE, recorded under ## Retro in the sprint file; actions become #retro items (docs/design/2026-12-10-sprint-retro-and-funnel.md)
- NS-448: hs sprint cycle --apply refuses until the closing sprint's ## Retro answers every question; --force --reason R records 'closed without a retro: R'; [sprint.retro] required = false turns it off (docs/design/2026-12-10-sprint-retro-and-funnel.md)
- NS-449: The funnel: [sprint] scope = strict|warn|off (default warn; needlestack strict); hs lane new --item, hs land and a delivered close by hs register set refuse an item not in the running sprint unless it carries #hotfix; hs sprint add ID --reason R lists it under ## Added; grooming closures (duplicate, wontfix) are not checked (docs/design/2026-12-10-sprint-retro-and-funnel.md)
- NS-450: A landing runs the tests once: the land gate's test-count ratchets read repo:test's run instead of running the suite again; a landing takes 5-8 minutes and runs every test twice, and landing was the bottleneck of S-6 (retro 2026-12-10; note 2026-12-08)
- NS-451: A lane can run the landing gate's exact checks before asking to land (hs gate land --lane NAME, or the exact command printed): agents ran a subset and missed e2e tests the land gate then caught (NS-392; note 2026-12-09)
- NS-452: Lane worktrees live under a steady root ([lanes] root, default under the git common dir) instead of $TMPDIR, which macOS may clean while an agent works and whose path is hard to hand to a person (note 2026-12-08)
- NS-453: hs lane rm --delete-branch refuses a branch whose last landing did not land (refused by config, failed its gate) unless --force: a refused lane's branch was deleted once and recovered from the receipt (note 2026-12-09)
- NS-459: A landing whose batch changes both .haystack and hs code is judged by the old hs: on 2026-12-10 NS-450 changed tests_haystack to from = "repo:test", main hs land ran the gate and said "tests_haystack could not be measured"; it landed with the lane hs (bun LANE/bin/hs land). When the batch changes hs own code, land runs the gate with the integration head hs, or says so and prints that command (note 2026-12-08)
- NS-460: hsr stats re-parses register history on every run: about 1.0 s on a 1 MB register with 200 register commits, where warm hs takes 0.19 s (2.3 s cold); hsr reads hs's history cache or stops answering stats (with NS-350, NS-384; measured 2026-12-10)
- NS-462: hs sprint retro's window is whole days: a sprint opened the day its predecessor closed counts the predecessor's same-day closures as its own unplanned work. Reproduction (2026-12-10): after hs sprint cycle S-6 → S-7 at about 16:31, 'hs sprint retro' printed 'RETRO S-7 2026-12-10 → 2026-12-10' and 'unplanned: 14 closed that the plan did not list: NS-427 … NS-285', all closed by S-6 earlier that day. Start the window at the cycle that opened the sprint (the closed sprint's sprint/S-N tag, or the sprint file's first commit)
- NS-463: A landing runs the test suite three times: [support.parity] makes hs and hsr each evaluate the tests_haystack ratchet, whose from = "repo:test" reruns the suite on the live repo (NS-450 lane note, 2026-12-10). Parity compares kernels, so it should compare a from-ratchet over one shared captured output, or skip support tasks: a landing runs the suite once
- NS-464: hs land, failing on repo:test, prints "gate: repo:test: " and the summary counts, not the failing test: on 2026-12-10 NS-335 failed on plumbing.test.ts and the (fail) line and its error block were only in the landing receipt JSON (gate.requirements[].detail). The summary leads with the (fail) lines, as hs gate does (NS-389)
- NS-465: An e2e journey takes the last line of `hs lane new` output as the lane path and runs git add -A and commit there: when NS-451 added one line to that output, the test committed "OR-5" and "OR-6" into the lane it ran from. A test never writes to the repository it runs in: read the path from --json or lanes.json and assert it is under the test temp dir before writing
- NS-466: bin/hs run from source inside another repository loads that repository bunfig.toml preload: `cd kyrie && bun ~/Work/research/needlestack/bin/hs stats` fails with "error: Cannot find module ../../data/catalog/orsino/abilities.json from kyrie/src/canon/canon.ts" (2026-12-10); `bun bin/hs --root kyrie stats` works. hs runs with its own config wherever it is called from
- NS-467: hs accepts flags it does not know: `hs verify --bogus --json` exits 0 (NS-335 acceptance, 2026-12-10). A command refuses an unknown flag with exit 2, naming the nearest known flag
- NS-472: hs verify on needlestack runs the whole test suite since NS-450: [gate.haystack] requires ratchet: *_haystack and tests_haystack reads repo:test, which has no cache_inputs. On 2026-12-10 hs verify took 6 min 46 s and failed "tests_haystack regressed 740 → 739" under load without naming the failing test; hs mission took over 5 min. The cheap gate stays cheap (repo:test caches by inputs, or the quick gate leaves the suite ratchet out), and a ratchet read from a failing task names its (fail) lines
- NS-475: A sprint closes on a release: hs sprint retro reports the release tag cut from the closed sprint (its release workflow run succeeded, the tag points at a commit containing the sprint last landing), and hs sprint cycle refuses without one unless [sprint.retro] release = "optional" or --no-release --reason R. The owner reads the tag before the next sprint starts (owner, 2026-12-10)
- NS-476: hs adopt parity says "no disagreement" when the unchanged case fails on both sides: on Kyrie (rehearsal 2026-12-10) the throwaway worktree has no node_modules, so the native gate and the provider both fail ("Cannot find package deem from packages/kyr-lang/src/parse.ts") and every mutation "agrees". Parity refuses to judge unless the unchanged case passes on both, names why it failed, and a worktree gets the repository setup it needs ([adopt] setup, e.g. linking node_modules or bun install)
- NS-477: hs init proposes the wrong provider on Kyrie: "bun scripts/feature-map-page.tsx provide" (guessed from its name; the file renders HTML and has no provide or verify mode) while package.json script "haystack" runs bun scripts/haystack.ts verify, whose verify --json and issues --json are the real control plane (rehearsal 2026-12-10). Prefer the script package.json wires as the gate, and never propose a mode hs has not seen the script declare
- NS-481: The front door: a README about hs, a docs site built mechanically (scripts/site.ts: the README, docs/haystack, and one page per command from the registry, so a command advertises itself) published to gh-pages, and a short terminal scene rendered to mp4 (scripts/scene.ts, ffmpeg only); a nightly workflow rebuilds and publishes them (owner, 2026-12-10)
- NS-482: A command that reads runs the test suite: since NS-450, hs stats and hs news start `bun test` (4-5 min) to read the tests_haystack ratchet, because a ratchet that reads a support task (from) ignores run: false (judge only, NS-395) and stats has no such flag at all (owner, 2026-12-11: "hs news is seemingly hanging"; watched: hs stats spawned bun test for 40 s). A reading command never runs a task: it judges the last recorded reading, says how old it is, and names the command that refreshes it; every command says how long it took
- NS-483: Colour by default (docs/design/2026-12-11-output.md §1): one palette of roles (pass, fail, unknown, heading, id, command, aside) in style.ts, applied at the edge to every line a command prints; on at a terminal, off under NO_COLOR, forced by FORCE_COLOR, which hs reads once and does not pass to the commands it runs; marks stay, so a log without colour reads the same (owner, 2026-12-11: "we definitely need color-coded output by default")
- NS-484: A failure says the claim, the reason and where (docs/design/2026-12-11-output.md §2): verify, gate, pins, ratchets and land lead with a verdict that counts what broke; each failure leads with the claim in the repository words ("a dozen is a tenth off"), then one clause of reason ("its test is gone: test/basket.test.ts › ..."), the ID as an aside; why: only when the cause is not the product; the trailer (revision, runner, version) on one dim last line; progress lines only when slow or --verbose
- NS-486: Tests time out under load: with several suites on one machine, git-heavy tests (landed-lanes, lane list, NS-429, plumbing contract exit codes) fail at the 5000 ms default; on 2026-12-11 this failed the NS-481 landing and showed in the NS-475 and NS-482 lanes. The suite default timeout allows a loaded machine

Commits since v0.2.2:

- 26aef67 Release gate: source_lines budget 20000 → 26000 (owner, 2026-12-11), and the release job gets the git identity CI has
- f53ba7c Ratchets: tests_haystack 751 → 796, census identities +16
- 5eea05a Land NS-484: close its register item
- d146563 NS-484: a ratchet read from a failed task still names what failed (NS-472) in the new layout; tests follow the new words
- 9fc060d NS-484: a failure says the claim, the reason and where: a counted verdict, claim then reason then (ID), one trailer line, progress only when slow or --verbose
- 15dff6e Land NS-475: close its register item
- 0cf06bb NS-475: a sprint closes on a release: retro reports the release, cycle requires it ([sprint.retro] release)
- 6c80919 Land NS-472: close its register item
- 02ec647 NS-472: repo:test caches by inputs (the whole worktree, tests included), so hs verify reuses a passing suite run
- 373df8f NS-472: a ratchet read from a failed support task names the task's (fail) lines in verify, gates, hs ratchets and hs measure
- 3376123 Land NS-483: close its register item
- c18c8ee NS-483: colour by default, at the edge: one palette in style.ts, every console line styled at a terminal; NO_COLOR off, FORCE_COLOR on and not passed on; --json plain; marks unchanged
- 31bbbae Land NS-477: close its register item
- ba48c14 NS-477: acceptance tests (second-hand)
- bb3d75e NS-477: hs init ranks control-plane candidates by evidence and proposes only modes the script declares
- c74672f Land NS-476: close its register item
- 794114a NS-476: acceptance tests (second-hand)
- c2e33e9 NS-476: the adopt e2e fixture has a lockfile, so adoption writes [adopt] link (a worktree no longer borrows node_modules silently)
- 6286cd9 NS-476: hs adopt parity refuses to judge unless the unchanged case passes on both sides; [adopt] link and setup prepare the throwaway worktree
- 2c1d70e Land NS-482: close its register item
- ba37a40 NS-482: a command that reads runs nothing: under run: false a ratchet judges its last recorded reading and says how old it is (hs stats, hs news, hs mission ran the whole suite since NS-450); every command says how long it took; a ratchet that does run a task says so first
- 42f8b44 Land NS-481: close its register item
- 6cf315c NS-481: README.md names the version to install, so a release moves its pin too
- eaa7c76 NS-481: the front door: a README about hs, a docs site built from the docs and the command registry (scripts/site.ts), a terminal scene rendered to mp4 (scripts/scene.ts), published nightly to gh-pages (.github/workflows/site.yml)
- f705510 Land NS-486: close its register item
- a0c72e9 NS-486: tests allow a loaded machine: default timeout 20 s, set in the preload (bunfig has no timeout key)
- 37dc2b7 Output design (docs/design/2026-12-11-output.md): colour at the edge, a failure says the claim and the reason, a scene that shows the value; file NS-483 NS-484 NS-485 (and NS-486, load timeouts), added to S-7
- c4c8034 File NS-482 (reading commands run the test suite since NS-450), added to S-7
- 157d181 File NS-481 (README about hs, a generated docs site on gh-pages, a terminal scene), added to S-7
- b70ec8d Kyrie adoption rehearsal 1 (NS-471): the gate is ready (0.6 s, catches a deleted row Kyrie's own gate misses), the path to it is not; file NS-476..480 and add them to S-7
- 397f093 File NS-475 (a sprint closes on a release, shown in the retro), added to S-7
- 50b367f Review 2026-12-10: m1 gains the Kyrie adoption rehearsal (NS-471, a target: no open P1 in adopt); file NS-471..474; NS-471/472 added to S-7; NS-310 held behind m1; docs name only commands that exist
- 0160ca5 Ratchets: tests_haystack 740 → 751 after NS-463/464/459/465/466/467; census +8
- 8b9a109 Land NS-465 NS-466: close their register items
- b32da63 NS-466: hs runs with its own bunfig wherever it is called from: bin launchers re-exec bun --config, compiled binary skips bunfig autoload
- e14ae87 NS-465: a test never writes outside the test temp dir: safeGit/assertUnderTmp helper, lane path read from lane new --json
- f75dacc Land NS-467: close its register item
- 47e6e2c NS-467: a command refuses a flag it does not declare (exit 2, naming the nearest known flag)
- 5694d13 Land NS-463: close its register item
- 5178d8e NS-463: parity leaves out ratchets that read a support task, so a landing runs the suite once
- 0c3438c Land NS-464 NS-459: close their register items
- 43fbc36 NS-459: a failed landing that changes hs's own source and .haystack says the trunk's hs judged it and prints the command for the batch's hs
- b5d0f96 NS-464: a failed landing gate leads with its (fail) lines and the culprit names the failing test
- d13750b File NS-463..NS-470 from today's landings and the Kyrie measurement; NS-459 restated from the NS-450 landing and raised to P2; six P2s added to S-7 with reasons
- 936f192 Ratchets: tests_haystack 593 → 740 after NS-449/462, NS-460, NS-450, NS-372, NS-370, NS-451, NS-335, NS-320; census +2
- b72ce54 Land NS-320: close its register item
- 15a1ebd NS-320: a near-miss state check is bounded by length, so a paragraph in a state column costs no edit-distance table
- fe51c90 Land NS-335: close its register item
- 5883bf7 NS-335: support NAME --last --json is plumbing (schema 1, exits 0 and 2): NS-372 gave it --json, and the contract test caught the missing declaration
- 69a5f63 NS-335: exit 1 names refused too (a receipt for a capability that may not run is refused, not failed)
- 2f9c708 NS-335: acceptance tests from a second hand: schema on every plumbing --json, exits in the help table, doc names all nine
- 845f513 NS-335: the plumbing contract: schema number and declared exits on plumbing --json, proved by contract tests
- b69a223 Land NS-451: close its register item
- 944c9a6 NS-451: hs land --dry-run in a lane is the prediction of its landing: no name means this lane, uncommitted work is named, no receipt is written; hs lane new points at it
- 4745dfa Land NS-370: close its register item
- 9a558fa NS-370: keep the timings reader in lint so layers stay acyclic
- 07d711a NS-370: hs assess respects the repository's test lanes: [assess] timings, ceiling and lanes; local, deferred and untimed specs
- 7006b95 Land NS-372: close its register item
- 5ea249f NS-372: a support run's receipt is usable by a person: hs support NAME --last
- 4d3b0e0 Land NS-450: close its register item
- d3d84e3 NS-450: acceptance tests from a second hand: gate runs the task once, regression/unknown/failing task, shared run, lint, cache_inputs
- da9561c NS-450: a ratchet may read a support task's output (from + pattern); a gate runs the task once, so a landing runs the suite once
- 143a4bc Land NS-460: close its register item
- 4ba7afd NS-460: hsr stats is not native; hs answers it with its history cache
- 46318f6 Land NS-449 NS-462: close their register items
- 0ea2e57 NS-449: acceptance tests from a second hand: funnel refusals, sprint add, land-before-gate, grooming, warn/off, retro, bypasses
- a767494 NS-449: the funnel: [sprint] scope, hs sprint add, and the check at lane new, land and a delivered close
- 197a026 NS-462: the retro window starts at the cycle that opened the sprint (the predecessor's tag), and a closed sprint ends at its own tag
- 05718c6 S-7: the Added line names NS-462, not NS-447 (the look-alike warning's first id was taken for the new one)
- e9fbb04 File NS-447 (retro window is whole days), added to S-7 with its reason
- 55b5753 Ratchets: tests_haystack after NS-452/453 and NS-447/448
- a05607e Land NS-447 NS-448: close their register items
- 36f1577 NS-448: the design says --no-retro --reason (as built); --force keeps its meaning
- d3bf037 NS-447: acceptance tests from a second hand: hs sprint retro report, answers, apply, and cycle's retro requirement (NS-448), driven through the CLI
- c085d3a NS-447: sprint-retro.ts sits in the workflow layer
- 4922e53 NS-448: hs sprint cycle --apply refuses until the closing sprint's ## Retro has a section for every question (hs sprint retro --apply first); --no-retro --reason R closes without one and records it (--force keeps its meaning: verify and initiatives); [sprint.retro] required = false turns the check off; fixtures that cycle sprints now carry a retro
- e48cb51 NS-447: hs sprint retro [S-N] [--answers FILE] [--apply] [--json]: the sprint's report computed from the register history, notes, landing receipts, ledger and git; five questions ([sprint.retro] questions replaces them); answers from a person or a file, never generated; --apply records ## Retro in the sprint file and files the last answer's actions as #retro items; [sprint.retro] support appends a declared support task's output
- c7d7ae1 Note: hs boundaries passes a module that no layer lists (from the NS-447 lane)
- aa69ad3 Land NS-453 NS-452: close their register items
- 9ba3454 NS-453: lane rm --delete-branch refuses a branch no landing took (--discard overrides); NS-452: new lanes default to <repo>.lanes beside the repository, [lanes] root wired through lane new, work and evolve
- 012f44c NS-452: [lanes] root config key, docs, and tests keep lanes in their temp dir (HAYSTACK_LANES)
- ca63d74 Sprint cycle: S-6 frozen with its review (tag sprint/S-6); S-7 is mission m1's first sprint, planned by hand from its scope (14 items) with an ## Added section for unplanned work
- f328db1 S-6 retro and housekeeping: mission m1 (steady-heron, Kyrie on a release) is active; the sprint retro and funnel design; file NS-447..NS-461; hold NS-146, NS-337, NS-255 (frozen); triage all 19 notes; NS-320 re-measured; ratchets tests_haystack 531 → 546, census +18
- 72dab10 Land NS-285: close its register item
- c3dc202 NS-429 follow-up: landing history applies its window to closures recovered from git (git's --since is whole seconds, so a same-second closure leaked into --days 0) and checks every local receipt, not only the window's, before calling a closure recovered (found by the NS-285 landing gate)
- 67409cc NS-285: point CLAUDE.md at the Bun API docs where bun's isolated install puts them (node_modules/.bun/bun-types@*/…); lanes reach them through their node_modules link
- 4be3e7a Land NS-428: close its register item
- b8f4962 NS-428: one history event model (created, edited, state, disposition); a capped window's first snapshot is pre-existing, with ages as lower bounds
- a654e6d Land NS-444 NS-446 NS-445: close their register items
- 04253f6 NS-446: the tests_haystack ratchet counts ./e2e as a directory; bunfig's pathIgnorePatterns leave the frozen apps' tests out, so a new e2e test needs no .haystack change (same set: 532 pass)
- de65ad9 NS-445: break a stale lock only under a .break guard and only if it still holds the contents judged stale, so a late breaker cannot take the new holder's lock
- 367311a NS-444: holding a queue entry needs a non-blank reason at the library, not only the CLI; a blank or missing reason refuses loudly and writes nothing
- d64049b Land NS-429: close its register item
- 2e0e21e NS-429: receipts record a worktree input digest; stats and attention say unknown once the worktree changed; landing history says it is local and recovers closures from git
- 150858d Land NS-399: close its register item
- 85cee80 NS-399: hs measure, hs ratchets and hs ratchet --run render the verdict the gate judges (one ratchetOutcome: ✓ only for a value read and holding, ? unknown, exit by OUTCOME_TABLE); --json adds verdict
- 0554f4e Ratchets: tests_haystack 457 → 531; file NS-444 (landing hold without a reason), NS-445 (stale-lock break race), NS-446 (count e2e tests by glob)
- ff37c7a Land NS-430: close its register item
- ceb1f9c NS-430: register add/set --apply plans only under the lock, so a writer that commits between a plan's reads cannot split them (found by the two-writers contract under load: an id from one read, the row inserted into another)
- 2ae75bc NS-430: cross-command contract tests (two writers, absence unknown, held child parked, published == judged); stats says partial when a committed register source is gone
- 707fc84 Land NS-369: close its register item
- 413e86e NS-369: hs attention opens with an operator briefing: trunk CI as last recorded, lanes, queue and lease holder, stale gates, and one next line by fixed precedence; runs nothing heavy
- fef8743 Land NS-394: close its register item
- 924602e NS-394: one acceptance rule (only verify's passing verdict accepts a snapshot); a pin's recorded run counts only at its revision
- 32b2cc1 Land NS-364: close its register item
- ee6f97e NS-364: the landing-queue acceptance journey (fake remote CI, repo gate-land), and waiting-for-ci is entered before CI is read
- 3017ecb Land NS-373: close its register item
- 158a8b9 NS-373: init proposes a curated support shortlist (test, check, verify, lint, landing), each with why; the rest found, not proposed; --all-support keeps every task
- ff97134 Land NS-393: close its register item
- 4275f11 NS-393: a misconfigured gate requirement is cause config; one outcome table; unknown is not failed
- 5cad80f Land NS-427: close its register item
- 9a1ff77 NS-427: one effective status (inherited holds and prerequisites) shared by plan, punchlist, attention, sprint, stats and kanban
- b82ed04 Land NS-333: close its register item
- 9c63a59 NS-333: providers supply numeric ratchets that gate, fail closed and tighten
- 498836b Land NS-363: close its register item
- 4c848e8 NS-363: hs landing run: one runner per trunk under a lease, trunk status before each entry (mend proceeds on red), failure continues, a red landing stops, resume from evidence, --watch
- c6a1eb1 Land NS-426: close its register item
- ab212fd NS-426: closure is not delivery: refuse self-duplicates and contradictory reasons; closure disposition on items; health and sprint count only delivered or bare closed
- c7c9a10 Land NS-360: close its register item
- 7c16583 NS-360: effects vocabulary for support tasks (repo:read ... delegate), declared beside the command, grant-covered, in receipts and explain
- 882dacb Land NS-440: close its register item
- e8535cf NS-440: hs land judges boundary loosening by what the gate enforces, not table equality
- 875feb8 NS-434 follow-up: hs news judges initiatives over the running sprint (met, missed, unknown so far) instead of the seam's 'not judged yet'
- 240269a Ratchets: tests_haystack 413 → 457, census +3
- f749920 Land NS-442: close its register item
- 2e90ea7 NS-442: register ids in hs text output are OSC 8 links to their row (vscode://file/…:LINE) on a terminal; plain when piped or --json; HAYSTACK_LINKS=off|on|SCHEME
- b33d142 Land NS-441: close its register item
- bf26da9 news.test: compare stats text without its relative ages (a flake when a second ticks between the two runs)
- c092d4f NS-441: the parity cache key is the whole worktree (the suite reads this repository's register, ratchets and docs)
- 5b15fae NS-441: support tasks cache a passing result by the digest of cache_inputs; repo:parity declares it
- fabc3dc Land NS-424: close its register item
- 83e6337 NS-424: register writes keep every requested field or refuse; exact sections; checklist escapes; dry-run diff
- f9d9e7b Land NS-425: close its register item
- f8fb6a3 NS-425: a trailing arrow in a note's words is no longer read as triage
- c0fa5cc NS-433 follow-up: hs mission new mints an adjective-animal name (packages/postbox names, as pals are named) when --name is left out
- 48d791c Land NS-436 NS-437: close their register items
- 3251608 NS-436, NS-437: epics with coverage, initiatives as standing deltas that gate sprint close
- 32825f2 NS-442, NS-443: register ids as links in hs output and a VS Code extension
- 42510b2 Land NS-438: close its register item
- ccbad54 NS-438: item-ID leases: hs lease ids/list, register add allocates from a lane's range, land refuses ids inside another lane's lease and warns outside its own, lane rm releases
- 0b140e3 Land NS-434: close its register item
- 7b926f4 NS-434: hs news, and the mission line at the head of stats, attention, health and publish
- 333f413 NS-441: support tasks cache by declared inputs (parity adds ~95 s to every landing)
- 7e26046 Land NS-420: close its register item
- 08a1eff NS-420: the landing gate requires hs/hsr parity (repo:parity builds hsr and runs both parity suites)
- 467462c hsr kernel lists mission: not_found without [missions], an honest unsupported with it (kernel parity broke at 0612bf0, NS-420 again)
- c76e0eb After landing NS-435, NS-433: ratchet
- 0612bf0 Land NS-433: close its register item
- bbc38e5 NS-433: missions: [missions] config, mission register and briefs, hs mission and hs gate mission, status and ETA from observed velocity, kernel op
- 0710f70 NS-440: boundary config changes read as loosening by table equality; note on a lane removed after a refused landing
- a39e97c Land NS-435: close its register item
- 7e1f05d NS-435: hs domains: a boundary's modules as domains, with placed items, violations, churn, lines, stated risk and a Mermaid map
- 6d560af NS-439 grows a components boundary: architecture puts all of haystack in one domain
- 178390b Locks outside git go to the temp dir, not under .haystack (the config file); ratchet after NS-397, NS-421, NS-422, NS-423
- 2006955 Land NS-423: close its register item
- fbfe0cc NS-423: serialize same-checkout register and note writes (lock, re-read, atomic write); an add re-plans to the next id, a set on a changed row is refused
- f109249 Land NS-421 NS-397 NS-422: close their register items
- f9784b1 NS-397, NS-422: land gates the candidate it publishes (closures staged before the gate, per bisect trial); receipts keep proposed apart from closed; histories read non-landed closures as proposed; untracked files in the way are refused
- bedbc53 NS-421: a committed register source that is gone makes absence claims unknown, and read-only views say they are partial
- 9a9017d Ways of working: missions, news, epics, initiatives as sprint gates, domains and the architecture map, id leases (docs/design/2026-12-09-ways-of-working.md); NS-433..NS-439 tagged #ways, stream ways
- ff53eed Enforce [gate.release] in release.yml before pins, tag or push (it was only declared); source_lines counts what ships, not the frozen needle and pals (18,825 of 20,000)
- 178d4c4 Triage the external review (2026-12-09): NS-421..NS-432 tagged #review; NS-397 to P0 (landing publishes what its gate did not judge)
- 07b3279 hsr hands over when [register] census is set: the identity census is hs's, so lint --json parity holds again (CI red since 8ad8e2c); NS-420
- 14d31e7 After landing NS-418: ratchet
- 639ae86 Land NS-418: close its register item
- 68ff715 NS-418: every line in docs/haystack/questions.md runs on a fixture, read from the doc; a new row must run or be allow-listed with its reason
- e1dbb49 After landing NS-414, NS-419, NS-409: ratchet
- 391b4bb Land NS-409: close its register item
- 6473078 NS-409: land starts a landed lane after its landed tip, so a rebased copy with a different SHA is not picked again
- fb5dd0a Land NS-419: close its register item
- c1a8826 NS-419: land closes every register item a stacked commit's subject leads with
- 80885f2 Close NS-417 (landed with NS-414)
- 5b98be8 Land NS-414: close its register item
- dd2442b NS-414, NS-417: hs register history ID and hs register similar TEXT; add warns on an open look-alike
- 35c6307 Land NS-410: close its register item
- b902f93 NS-410: an unknown selector field is an error naming the fields; stream is a field
- e995637 After landing NS-412, NS-415, NS-395: close NS-416; NS-409 to P1 (the flake hit three lanes); NS-419 (land closes every item a lane did); ratchet 362 → 372
- 78d9adb Land NS-415 NS-395: close their register items
- 0196ff3 NS-395: verify is one gate: hs verify, its receipts and the kernel op share one resolver; the kernel's run:false judges command requirements unknown
- 0ad0079 NS-415, NS-416: hs lane list shows each lane's item, its state and a done mark; hs landing history reads the landing receipts
- 7a1e388 Close NS-411, NS-413 (landed in ca2ad75 with NS-412)
- 8ac5265 Land NS-412: close its register item
- ca2ad75 NS-411, NS-412, NS-413: register show takes several ids, add warns on an unplaced capability, --by counts, --fields and TTY width, kernel items where/by
- d751b70 Correct the verify decision: --pure (no local state) still observes; judge-only is the kernel's run:false
- 4e20f0d The utilities stream: twenty maintainer questions (docs/haystack/questions.md) and NS-410..NS-418 for the gaps; decide verify is one gate (NS-395)
- 119718c After landing NS-404, NS-407, NS-408: NS-409 (load-sensitive tests); ratchet
- 303a53f Land NS-408: close its register item
- b6770bf NS-408: hs land refuses a main worktree with tracked changes before gating, and a failed final fast-forward exits non-zero naming the batch head
- c2f90d3 Land NS-407: close its register item
- e980157 NS-407: a command declares its own boolean flags; the parser's set is derived from the registry
- 8ad8e2c Land NS-404: close its register item
- ae31237 NS-404: the identity census is offboarded, noticed in verify and stats, and dogfooded
- 81b15ab After landing NS-362, NS-388, NS-389, NS-391: close NS-389; ratchet tests_haystack 346 → 359; note
- 5e4b0c8 Land NS-388 NS-391: close their register items
- ef577f2 NS-391: one census for Markdown identities: register items, atlas capabilities and atlas pins
- 7483a92 NS-388: hs land judges a batch that changes .haystack by the integration head's gate, refusing a loosening without --accept-config; NS-389: a failed repo:test keeps its (fail) lines and error blocks
- 74d6b6c NS-403..NS-408 from the queue, landfix and census landings and the lost ideas
- 97ddf03 Land NS-362: close its register item
- 4348e80 NS-362: a durable landing queue: hs landing queue|enqueue|hold|resume over an append-only log; read through CLI, JSON, MCP and stats
- 542ecc7 Land NS-386: close its register item
- 8458ec7 NS-386: consolidate the docs around hs alone
- 2c783dd After landing NS-390, NS-392, NS-383: NS-401 and NS-402 from the Rust report; NS-350 profiles first; ratchet
- 325bf6a Land NS-383: close its register item
- 5103d6b NS-383: where Rust saves time, measured: hs against hsr per command, scale and phase; keep, grow narrowly, do not grow into reports or landing
- 728ce38 Land NS-392: close its register item
- 31146fd NS-392: a held value with no command is observed beside the ratchets verdict, not in it
- cbb5800 NS-392: a verdict over a set cites that the whole set was read
- 2d28165 NS-399, NS-400 from today's landings; a note on lanes predicting the landing gate
- 960181e Land NS-390: close its register item
- 2dadbce NS-390: move lostAt to its own module (breaks a new import knot)
- 523dbc6 NS-390: a missing thing is unknown, never held: a lost committed baseline or register fails; --update will not re-adopt a lost baseline (hs ratchet NAME --adopt does)
- a16eafe Ratchet: tests_haystack 314 → 341 after today's landings
- 38d3518 Land NS-382: close its register item
- fba863d NS-382: one file per hs command; the registry is the directory, with a generated index the compiled binary can follow
- c4da576 Triage the formal model's findings: NS-390..NS-398
- b591c08 Land NS-367 NS-95 NS-368 NS-385: close their register items
- 189a47d NS-385: a formal model of haystack (entities, layers, lifecycles, invariants), checked against the ontology and code
- f4ec960 NS-368: not run shows wherever a gate is read: CI tally, stats GATES and attention say hold, fail, unknown and not run apart; earlier evidence is labelled prior
- a5afc00 NS-95: register merge driver: hs register merge merges docs/register.md by row id; hs land uses it
- 011b4bd NS-367: a support task with no permissions key is unknown, not granted everything
- c7950bc NS-387 landed; NS-388 and NS-389 found landing it
- 25bce6a NS-387: freeze needle and pals; hs is the product until it integrates
- ae8498e Prune the backlog toward integration: 34 needle, pals and agent-driving items held; 4 closed; workstreams as streams
- b38fcfd Triage issue #10 (the Kyrie wishlist): NS-369..NS-381 for what is new; the rest maps to what exists
- 711010e release: name the tag once (v0.2.20.2.2 broke every build), stop in prepare if it does not exist, and resume a tag that was pushed but never published
- 76df9a9 After landing NS-361, NS-359, NS-258: tests ratchet 304 → 314; NS-367 and NS-368 found in review; agents' friction
- e637bbc Land NS-361 NS-359 NS-258: close their register items
- 7ed779a NS-258: hs land marks the lanes it landed, so lane list shows +0 landed and the warden does not land them again
- 39033b8 NS-359: support permissions are never guessed down; unknown is reached by no grant
- 7fc2c06 NS-361: gates choose fail-fast or collect; later requirements are not run, blocked by the first failure

## v0.2.2 (2026-12-08)

provider adoption

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.2.2/install.sh | sh`

Closed in the register:

- NS-343: hs's kernel must not start a provider on a read (contract rule 4; hsr already does not): reads use the accepted results, and the contract fixes where they are kept and the fault a read reports when there are none, so both kernels agree on magpie (docs/design/2026-12-08-hsr-parity-brief.md)
- NS-344: hsr lives in this repository as crates/hsr, and CI runs the parity suite (scripts/parity.ts --suite) against both kernels on every change to either (docs/design/2026-12-08-fast-hs-by-default.md)
- NS-345: The parity suite compares porcelain output (bytes and exit codes) for the native commands; the front door's list is fixed in code and tested against the suite's, so no registry export was needed (docs/design/2026-12-08-fast-hs-by-default.md)
- NS-347: hs accelerate: a Bun-installed hs downloads its own tag's native front door for this platform, checked against the release's SHA256SUMS; no other command uses the network (docs/design/2026-12-08-fast-hs-by-default.md)
- NS-351: hs provider check: run a provider as hs will (twice, and from a linked worktree) and report schema, revision, IDs, summary and digests, references, proofs, determinism, stdout contamination, truncation, exit and timeout by identity, with the smallest next step; accepts nothing (issue #5)
- NS-352: packages/provider: schema-1 types, revision(), manifest() (sorted lists, summary, set digests), validate(), canonical(), emit() and note(), with no hs imports and an add-only promise, so a provider never re-implements the protocol (issue #5)
- NS-353: hs adopt provider --command CMD [--oracle CMD]: a dry-run plan of every file it would write (a .haystack with the provider as register and atlas authority, the census path, a parity test skeleton, an informational CI job pinned to this hs) and why; --apply writes only those, never the repository's own planning files (issue #5)
- NS-354: Native-oracle parity: run the repository's own gate and hs verify over the same mutations (a missing item, pin and capability; provider failure; malformed and truncated output; changed input; cold and warm; a linked worktree; recovery) and compare exit and the identities each names, restoring every mutation even when a case fails (issue #5)
- NS-355: hs init detects an existing control plane (a haystack script or package command, a native verify with JSON, a feature-map generator) and offers provider adoption first; candidate sources are labelled with confidence, and a sprint, nightly report, archive or generated file is never proposed as an equal register (issue #5)
- NS-356: hs shadow report --gate-readiness: over a window, revisions observed and missing, oracle disagreements, false failures and passes, nondeterminism, provider failures, stale snapshots, identity changes, version and config changes, and acceptance cases never seen; a factual disposition, never a score (issue #5)
- NS-357: The promotion patch: once readiness holds, a dry-run change making the pinned hs verify job required, keeping or retiring the oracle as directed, with an adoption receipt; never widens a census (issue #5)
- NS-358: A release is one run: release.yml on workflow_dispatch with a version refuses an old version, an existing tag or red CI, moves every pin and writes CHANGELOG.md notes (scripts/release.ts), commits, tags and pushes together, then builds and publishes with those notes; a hand-pushed tag is refused before any build unless package.json names it

Commits since v0.2.1:

- 0a26b75 Two friction notes from walking the lane-and-land flow
- af64c1b release: wait for main's CI still running at the commit, and say which case refused
- 98e2af9 Triage issues #6-#9 into the register; a landing gate that includes the whole suite and typecheck
- a2df2b2 NS-358: a release is one run, with notes
- 65675e3 NS-353..NS-357: provider adoption over an existing control plane (issue #5)
- 17d9b3b NS-351, NS-352: hs provider check, and packages/provider (issue #5)
- e872f1d NS-347: closed by install.sh; a second download path would only duplicate it
- 92a6b4c NS-346: release builds the native front door per platform; install.sh installs it with the TypeScript hs beside it
- ed0b5ff NS-343, NS-344, NS-345: hsr in this repository, a native front door, and parity that compares bytes

## v0.2.1 (2026-12-08)

The adoption candidate for a provider-backed gate ([provider-gate.md](docs/haystack/provider-gate.md)), at
`c3e1512`. A release names itself: binaries and source installs print `hs 0.2.1 (c3e1512)` (NS-349, issue #4).

## v0.2.0 (2026-12-08)

At `dffa495`. **Misnames itself:** it says `hs 0.1.0`, and its source install says `unknown` (issue #4). Don't pin it.

## v0.1.0 (2026-12-07)

At `cad522e`. The first candidate (NS-276).
