# Needlestack atlas

The feature map. `hs atlas` rolls the register onto it; `hs lint` checks that
every register capability is placed here. Aspects (##) and sections (###) can
nest further (####); a capability is a list line naming its id in backticks.

## I. Haystack — the repository appliance, useful without needle

### A. Register
- `register` The Markdown register — parse, edit, lint, history
  - pin: structural faults are reported, not repaired → apps/haystack/src/register.test.ts › register > structural faults are reported, not repaired
  - pin: initiatives and needs resolve and never loop → apps/haystack/src/register.test.ts › register > initiatives and needs must resolve and must not loop
  - pin: mutations patch the Markdown in place → apps/haystack/src/register.test.ts › register > mutations patch the Markdown in place
  - pin: grooming is a command: reword, close with a reason, or as a duplicate → apps/haystack/src/register.test.ts › `grooming by command: reword an item, close it with a reason, or as a duplicate of another (NS-190)`
  - pin: new words that read like an existing item are named for the writer, and a silent model never stops the write → apps/haystack/src/nearby.test.ts › near-duplicates: the three most similar items at or above 0.82, initiatives left out; apps/haystack/src/nearby.test.ts › near-duplicates: no embedding model answering says so and carries on
  - pin: a narrative status cell is read by its leading state → apps/haystack/src/register.test.ts › the register's own words for states > a narrative cell is read by its deliberate leading state
  - pin: closing a narrative cell keeps its evidence → apps/haystack/src/register.test.ts › the register's own words for states > closing a narrative cell changes only its leading word and keeps the evidence
  - pin: history turns versions into opened, changed and closed events → apps/haystack/src/register.test.ts › register history > transitions turn versions into opened, changed and closed events

### B. Checks and measures
- `haystack` Capabilities, pins, ratchets, metrics, cache, stats, atlas, punchlist
  - pin: a verdict over a set cites that the whole set was read: an unread held value is observed beside the ratchets verdict, not in it, a register read with faults and (by pins:ran) a never-run pin are unknown with their cause → apps/haystack/src/wholeset.test.ts › `a held value with no command is observed beside the ratchets verdict, never in it; with a command it is judged as before`; apps/haystack/src/wholeset.test.ts › `a register rule over a register hs could not wholly read is unknown; over a whole one it is as before`; apps/haystack/src/wholeset.test.ts › `a pin held by reference is labelled reference and holds; pins:ran makes it unknown, cause never run; a passing run is runner`
  - pin: atlas pins are checked quasi-statically → apps/haystack/src/pins.test.ts › pins > quasi-static check: file exists, test declared and enabled (NS-20)
  - pin: ratchets move only in their permitted direction → apps/haystack/src/register.test.ts › capabilities > ratchets move only in their permitted direction
  - pin: a check runs again only when its inputs change → apps/haystack/src/measure.test.ts › a check runs again only when its inputs change, or when fresh
  - pin: a missing thing is unknown, never held: a committed baseline or register that is gone fails with its last commit, and --update will not re-adopt it → apps/haystack/src/lost.test.ts › a committed ratchet baseline that is deleted is lost: it fails with the restore hint and --update refuses; adopt replaces it; apps/haystack/src/lost.test.ts › a committed Markdown register that moved is a lint error naming its last commit; one never committed is a warning
  - pin: the atlas as a projection of the register's feature items, by hashtag → apps/haystack/src/atlas.test.ts › the atlas as a projection of the register: feature items by hashtag, in the order the register uses them
  - pin: a pin may name its own id → apps/haystack/src/pins.test.ts › pins > a pin may name its own id, so a claim can repeat and rewording keeps its history
  - pin: a broad family files against a node itself → apps/haystack/src/atlas.test.ts › atlas > a broad family files against a node itself: by a heading's key or an alias, counted once, never guessed
  - pin: without an authored atlas, capability paths become the hierarchy → apps/haystack/src/atlas.test.ts › atlas > without an authored atlas, capability paths become the hierarchy (NS-44)
  - pin: a gate chooses fail-fast or collect; fail-fast never runs a requirement after the first failure, reports it as not run (blocked by REQ), and never passes → apps/haystack/src/gate.test.ts › `gate mode: fail-fast never runs what follows the first failure; collect runs all (NS-361)`
  - pin: not run is its own word wherever a gate is read: the CI tally, hs stats' GATES and attention show hold, fail, unknown and not run apart, and earlier evidence for a requirement not run now is labelled prior → apps/haystack/src/evidence.test.ts › `a fail-fast gate's receipt reads as hold, fail and not run in the CI tally, hs stats and attention; earlier evidence is labelled prior (NS-368)`
- `ci` The CI gate — the same verify locally and in CI, with a PR comment
  - pin: verify is the default gate, run requirement by requirement → apps/haystack/src/gate.test.ts › haystack gate lists gates, runs one requirement by requirement, and verify is the default gate (NS-65)
  - pin: verify gates on lint errors → e2e/needle.e2e.test.ts › hs lint, atlas and punchlist > lint names what would break downstream tools, and verify gates on it (NS-46)
  - pin: every view counts work items and defects-and-friction the same way → apps/haystack/src/populations.test.ts › `verify, the punchlist and the shelf count the same populations and say which (NS-148)`
  - pin: a pure verify reuses nothing and leaves nothing; all local state is declared by class → apps/haystack/src/state.test.ts › `hs verify --pure reuses nothing and leaves nothing: no local state, no spool; a plain run keeps and declares it (NS-297)`
  - pin: the PR comment shows touched pins, ratchet deltas and register items → apps/haystack/src/ci.test.ts › hs ci > the comment carries a marker, pins, ratchet deltas and items, and fails on a broken pin or regression (NS-21)
  - pin: the GitHub Action gates on verify and keeps one comment per PR → apps/haystack/src/ci.test.ts › hs ci > the workflow gates on verify and keeps one comment per pull request (NS-21)

### C. Landing
- `landing` Batch, bisect and land changes as a repository-defined procedure
  - pin: the register merges by row id, so a state change and a new row never conflict, and `hs land` stacks lanes that touch different rows → apps/haystack/src/register-merge.test.ts › `hs register merge (NS-95) > a state change on one side and a new row on the other merge by row id, in place`; apps/haystack/src/register-merge.test.ts › `the driver under git > hs land stacks two lanes that each touch a different register row without conflict`
  - pin: the landing queue keeps entries in order at exact SHAs, with an ordered batch, through the CLI, JSON and the MCP read tool, which cannot enqueue → apps/haystack/src/landing-queue.test.ts › the landing queue (NS-362) > two changes and an ordered batch queue in order with exact SHAs, through text, JSON and the MCP read tool
  - pin: hold and resume change one queue entry through append-only transitions; a dry run writes nothing → apps/haystack/src/landing-queue.test.ts › the landing queue (NS-362) > hold and resume change one entry and leave the others, with append-only transitions; apps/haystack/src/landing-queue.test.ts › the landing queue (NS-362) > a dry run writes nothing, and a ref that names nothing is refused
  - pin: a hand-edited or truncated queue line is a reported fault, never dropped → apps/haystack/src/landing-queue.test.ts › the landing queue (NS-362) > a hand-edited or truncated line is a reported fault, not dropped, and the next write starts a clean line
  - pin: a linked worktree sees the same landing queue → apps/haystack/src/landing-queue.test.ts › the landing queue (NS-362) > a linked worktree sees the same queue
  - pin: landing needs granted write authority → e2e/needle.e2e.test.ts › authority > landing needs granted write authority, through needle run or a pilot
  - pin: the repository's own landing procedure runs with its inputs → e2e/needle.e2e.test.ts › authority > granted, the repository's own landing procedure runs with its inputs
  - pin: a lane that hs land took onto trunk shows +0 landed and the warden does not propose it again → apps/haystack/src/landed-lanes.test.ts › landed lanes (NS-258) > two lanes landed with rebase-ff show +0 landed, and the warden proposes neither
  - pin: a culprit, a deferred lane, a dry run and a failed gate leave a lane un-landed → apps/haystack/src/landed-lanes.test.ts › landed lanes (NS-258) > a culprit from a bisected batch, a dry run and a deferred lane stay un-landed
  - pin: a lane that removes a requirement from .haystack is refused without --accept-config, its removal and diff shown, and lands with it, the acceptance in the receipt → apps/haystack/src/land.test.ts › `hs land, a lane that changes the gate (NS-388) > a lane that removes a requirement is refused without --accept-config, shown with its diff, and lands with it, recorded in the receipt`
  - pin: a lane that adds a requirement lands without the flag and the new requirement ran; a lane that leaves .haystack alone carries no config note → apps/haystack/src/land.test.ts › `hs land, a lane that changes the gate (NS-388) > a lane that adds a requirement lands without the flag, and the new requirement ran; a lane that leaves .haystack alone carries no config note`
  - pin: a failed repo:test in a landing names the failing test with its error, not only bun's summary → apps/haystack/src/land.test.ts › `a failed repo:test names the failing test (NS-389) > the landing's output and receipt keep the (fail) line and its error, though the last lines are bun's summary`
  - pin: a new commit on a landed lane shows it ahead again → apps/haystack/src/landed-lanes.test.ts › landed lanes (NS-258) > a new commit on a landed lane shows it ahead again

### D. Adoption
- `adopt` An existing repository, read in its own words: its register, its states, its support door (docs/adopt.md)
  - pin: before init, hs reads the repository as init would and says so once → e2e/adopt.e2e.test.ts › adopting an existing repository > before init, hs reads the repository as init would and says so once
  - pin: init proposes the register in its own words, the support wrapper, its landing and its baselines → e2e/adopt.e2e.test.ts › adopting an existing repository > init proposes the register in its own words, the support wrapper, its landing and its baselines
  - pin: the register shows and writes the repository's words → e2e/adopt.e2e.test.ts › adopting an existing repository > the register shows and writes the repository's words
  - pin: the atlas is the register's own areas until someone authors one → e2e/adopt.e2e.test.ts › adopting an existing repository > the atlas is the register's own areas until someone authors one
  - pin: support runs through the repository's own door, with its words as data → e2e/adopt.e2e.test.ts › adopting an existing repository > support runs through the repository's own door, with its words as data
  - pin: with no register yet, verify passes and the first item starts one → e2e/adopt.e2e.test.ts › a repository with no register yet > verify passes, and the first item starts the register (NS-195)
  - pin: common state words mean one of the four states, shown as written → apps/haystack/src/register.test.ts › the register's own words for states > common words mean one of the four states, are shown as written, and keep their date
  - pin: a support wrapper's commands are its case arms → apps/haystack/src/init.test.ts › hs init > a support wrapper's commands are its case arms, without help and the catch-all
  - pin: init observes one authority first; history and generated files are listed with reasons, not read → apps/haystack/src/init.test.ts › hs init > one authority first: current registers chosen with reasons; history and generated files listed, not read
  - pin: a Makefile or justfile is wired like package.json, and make runs hs verify first → apps/haystack/src/init.test.ts › `a Makefile or justfile is wired like package.json: a haystack target, first in the check target, and make runs it first (NS-291)`
  - pin: a file that says it holds no live rows, a prose file named like a register, and a design document are not proposed → apps/haystack/src/init.test.ts › hs init > `Kyrie's first minute: a retired register, a prose doc named like one, and a design doc are not proposed (PR #2, item 2)`
  - pin: hs init recognises an existing control plane and proposes no table → apps/haystack/src/adopt.test.ts › `hs init recognises a control plane by its scripts and files, and guesses its gate only when nothing says (NS-355)`; e2e/adopt-provider.e2e.test.ts › adopting hs over an existing control plane > 1. hs init sees the control plane, proposes no table, and init --apply writes nothing
  - pin: provider adoption is a plan first, and never overwrites → apps/haystack/src/adopt.test.ts › `the adoption plan names every file and why, writes nothing, and --apply never overwrites (NS-353)`; e2e/adopt-provider.e2e.test.ts › adopting hs over an existing control plane > 2–3. the adoption plan writes nothing; the provider check passes; --apply writes the plan's files; e2e/adopt-provider.e2e.test.ts › adopting hs over an existing control plane > 4. a cold hs verify passes and the census is written by the ratchet, not by adoption
  - pin: hs and the native gate agree over the same mutations → e2e/adopt-provider.e2e.test.ts › adopting hs over an existing control plane > 5. parity: every acceptance case agrees between hs and the native gate
  - pin: readiness refuses until the evidence holds, and an explained disagreement stays in view → apps/haystack/src/adopt.test.ts › `readiness refuses while revisions are missing, a disagreement is unexplained, or a case never agreed; then names no blocker (NS-356)`; e2e/adopt-provider.e2e.test.ts › adopting hs over an existing control plane > 6–8. shadow observations accumulate; readiness refuses, names an unexplained disagreement, then holds
  - pin: promotion is refused until ready, and never touches a census → apps/haystack/src/adopt.test.ts › `promotion is refused with the blockers while any remains, and never plans a census change (NS-357)`; e2e/adopt-provider.e2e.test.ts › adopting hs over an existing control plane > 9–10. promotion plans the hs gate, retires the shadow workflow, writes a receipt, and leaves the census alone
  - pin: offboarding removes what adoption wrote and keeps the repository's appliance → apps/haystack/src/adopt.test.ts › `offboarding removes what adoption wrote and the provider's census, and keeps the repository's own appliance`
  - pin: a repository with history is adopted without rewriting it (magpie) → e2e/magpie.e2e.test.ts › adopting a repository with history > init observes one authority first, says why, and finds the feature map; e2e/magpie.e2e.test.ts › adopting a repository with history > lint is quiet about history and names what a person must decide; e2e/magpie.e2e.test.ts › adopting a repository with history > the atlas keeps broad families on their section, and shared claims as two pins; e2e/magpie.e2e.test.ts › adopting a repository with history > closing a narrative item changes its state word and keeps its evidence
  - pin: lint is quiet about history and groups repeated warnings → apps/haystack/src/lint.test.ts › lint on history: priority is checked only where it still ranks; legal prefixes are not typos; apps/haystack/src/lint.test.ts › the human view groups a repeated warning; JSON keeps every one
  - pin: a slow step says so, a quick one says nothing → apps/haystack/src/phase.test.ts › a phase speaks only when it runs long, and then says how long; a quick one says nothing
  - pin: a receipt tells a sandbox refusal and a signal from a failing test → apps/haystack/src/shell.test.ts › a receipt tells a sandbox refusal and a signal from a failing test
  - pin: pins read pytest, Go and RSpec declarations; pytest runs are read from its report → apps/haystack/src/languages.test.ts › pytest: test functions, Test classes' methods as Class > method, and skip marks; apps/haystack/src/languages.test.ts › Go: func TestX(t *testing.T); RSpec: describe, context and it, nested, with xit and xdescribe off; apps/haystack/src/languages.test.ts › pytest's JUnit report: passed, failed, skipped left out, parametrized cases by their function
  - pin: the proposed CI installs dependencies only as a lockfile names → apps/haystack/src/integration.test.ts › hs init wires hs verify into what the repository already runs: a script, first in the fast check, and CI
  - pin: a ratchet gain not held is said → apps/haystack/src/shell.test.ts › `a ratchet gain not held is said: the gate guards less than it seems (NS-290)`
  - pin: notes are triaged by what they say, to an item or to none → apps/haystack/src/notes.test.ts › triage marks the notes that say something as carried by an item, or by none with a reason; nothing is written
  - pin: a repeated note is counted on the first → apps/haystack/src/notes.test.ts › `the same note again, the same day and untriaged, is counted on the first, not added (NS-313)`
  - pin: a provider vouches for proofs hs cannot read, and fails closed → apps/haystack/src/providers.test.ts › a manifest's pins join the atlas's, with their proofs; one that fails says why; apps/haystack/src/providers.test.ts › a provider fails closed: nothing it says is dropped silently, and nothing doubtful holds; apps/haystack/src/providers.test.ts › one run for every reader: the result is saved for health, and a failed command is a fault; e2e/magpie.e2e.test.ts › adopting a repository with history > claims proved in magpie's own spec language are verified through its provider, and none is dropped
  - pin: items kept where they live are read through a provider → apps/haystack/src/providers.test.ts › the items verb: a provider keeps register items where they live; a malformed one is a fault, never dropped silently; e2e/magpie.e2e.test.ts › adopting a repository with history > wanted behaviour kept as scenarios is read as register items where it lives, and changed only through an adapter
  - pin: per-clone state lives in the real git dir, so a linked worktree keeps what a provider said → apps/haystack/src/ledger.test.ts › every local store in a linked worktree lives in the worktree's real git dir; apps/haystack/src/providers.test.ts › provider memory follows a linked worktree's real git dir
  - pin: one facts snapshot per command: a provider runs once and lint, pins and every gate read its items, in any order → apps/haystack/src/facts.test.ts › a cold gate reads a provider's items in lint without pins running first, and the provider runs once; apps/haystack/src/facts.test.ts › lint alone on a cold clone sees the provider's items, not 'no items yet'; apps/haystack/src/facts.test.ts › verify builds one snapshot: items and provided pins agree, and the provider ran once
  - pin: once an accepted snapshot held a provider's items, losing them is a lint error → apps/haystack/src/facts.test.ts › `a read-only lint, after a snapshot with items was accepted, calls the lost items an error, not a beginning (Kyrie, PR #2)`
  - pin: configured provider data fails closed: a summary, a census of IDs, and an accepted result a failed attempt never replaces → apps/haystack/src/facts.test.ts › a summary that disagrees with the lists fails: a count catches truncation, a digest catches a swap; apps/haystack/src/facts.test.ts › a census fails by name when an ID disappears; new IDs are a notice, and an update only adds; apps/haystack/src/facts.test.ts › a failed attempt never replaces the accepted result: read-only views keep the last good one, and the attempt says why; apps/haystack/src/facts.test.ts › a source naming a provider .haystack does not declare is an error, never an empty register
  - pin: a provider may own the capability map, and every reader names the same capabilities and pins → apps/haystack/src/facts.test.ts › a provider's capability tree is the atlas: verify, hs atlas, health and ci agree, and reading runs nothing; apps/haystack/src/facts.test.ts › a provider atlas that is empty or failed is an error in a command; a view says it is stale
  - pin: provider identity is authored and history is optional: missing history is unknown, never 0d → apps/haystack/src/facts.test.ts › a provider item's history is optional: a date gives an age, none gives 'unknown', never 0d; apps/haystack/src/facts.test.ts › a malformed history field is a fault, not a guess; apps/haystack/src/facts.test.ts › identity is authored: a pin whose claim and proof move keeps its ID, and its census holds
  - pin: a provider-backed gate holds from a fresh clone: cold, warm, reports, a missing ID, a failed provider, invalidation, a corrupt cache and a linked worktree → e2e/candidate.e2e.test.ts › the adoption candidate, from a fresh clone > cold: no local state; verify runs the provider, passes, and accepts one snapshot; e2e/candidate.e2e.test.ts › the adoption candidate, from a fresh clone > a failed provider fails closed; views keep the accepted snapshot and say the attempt failed; e2e/candidate.e2e.test.ts › the adoption candidate, from a fresh clone > a linked worktree keeps its own state in its real git dir, and every view sees every item
  - pin: an adapter files changes by the repository's rules and is never taken on trust → apps/haystack/src/adapters.test.ts › without an adapter hs edits in place; with one, the adapter files the change in normalized terms; apps/haystack/src/adapters.test.ts › an adapter is never taken on trust: refusals, escapes and answers that do not read back stop it, and nothing is written; e2e/magpie.e2e.test.ts › adopting a repository with history > with an adapter, changes follow magpie's own filing rules, and a destination hs cannot read is refused
  - pin: registers in other Markdown shapes are read and written in their own shape → apps/haystack/src/shapes.test.ts › a checklist: the box is the state, a P-token the priority, an @name the owner; written back as a checklist; apps/haystack/src/shapes.test.ts › a heading per issue: its field lines are its cells; a field is rewritten in place or added in the same style; apps/haystack/src/shapes.test.ts › one file per issue with front matter: a glob source; a new item is a new file
  - pin: held numbers already in a repository are ratchets as they are → apps/haystack/src/held.test.ts › every number in a held file is a value, named by its path; text is ignored; apps/haystack/src/held.test.ts › without a command each value is observed, with its freshness; nothing is judged or rewritten; apps/haystack/src/held.test.ts › with today's reading each value is judged in its own direction, with slack for noisy numbers
  - pin: init reads make, just and rake targets and task scripts → apps/haystack/src/init.test.ts › hs init > a repository's other doors: make, just and rake targets, and a script per task
  - pin: init never proposes repository:read for a support task that writes, pushes, rebases or reaches out; what it cannot prove is unknown → apps/haystack/src/permissions.test.ts › `init never proposes repository:read for a wrapper task that writes, pushes, rebases or reaches out; read is only for a proven check (NS-359)`; apps/haystack/src/permissions.test.ts › heuristics only raise authority: a risky word in a read-looking task makes it unknown, a landing name stays write
  - pin: no grant reaches an unknown task, a person's declared permissions make it run, and explain says authored, inferred or unknown → apps/haystack/src/permissions.test.ts › a read grant cannot run an unknown task; a person who declares permissions can, and explain says authored, inferred or unknown
  - pin: a support task with no permissions key is unknown, not granted everything: MCP and the coordinator refuse it naming the fix, lint warns, explain says absent, the terminal still runs it → apps/haystack/src/permissions.test.ts › `a support task with no permissions key is unknown to MCP and the coordinator, lints once, explains as absent, and still runs from the terminal (NS-367)`
  - pin: the workflow pins the hs that wrote it, and receipts name their hs → apps/haystack/src/ci.test.ts › hs ci > `the workflow installs the exact hs that wrote it; every receipt names its hs (NS-273)`
  - pin: hs builds as one binary that names its build and runs the gate without Bun → e2e/binary.e2e.test.ts › `the compiled hs prints the version and revision it was built from, and runs verify in a Python repository (NS-292)`
  - pin: the projected atlas takes chosen leaves, shows met or wanted, and places tagged items → apps/haystack/src/atlas.test.ts › the projected atlas grows up: chosen leaves, met or wanted, and items tagged with a group roll onto it

### F. Architecture and sprints
- `boundaries` The architecture as a check, streams as selectors, sprints by severity × prevalence (docs/design/2026-12-03-needle-language.md)
  - pin: imports are read from source, and cycles are found → apps/haystack/src/boundaries.test.ts › `imports are read from source: static, re-exports, dynamic and type-only; comments and packages are not ours`
  - pin: a boundary is a ratchet over the set of violations → apps/haystack/src/boundaries.test.ts › `a boundary is a ratchet over the set of violations: known ones hold, a new one fails, fixed ones tighten, cycles count`
  - pin: a boundary reads Python's imports through an adapter → apps/haystack/src/boundaries.test.ts › `boundaries read Python too: absolute, relative and from-imports resolve to files; packages are not ours (NS-293)`
  - pin: core imports nothing above it: capabilities and gate rules above core register themselves → apps/haystack/src/handlers.test.ts › capabilities above core answer by name once their layer has registered them; apps/haystack/src/handlers.test.ts › a gate rule above core (the meter) is judged through the registered rule
  - pin: one evidence envelope: a check that could not run is unknown, never false, and verify's failures are its verdicts' words → apps/haystack/src/evidence.test.ts › `verify: a ratchet that cannot run is unknown, one that regressed fails, and the failures are the verdicts' own words`; apps/haystack/src/evidence.test.ts › `a gate's requirements are verdicts citing their observations; a receipt keeps the outcome, stats says unknown`; apps/haystack/src/evidence.test.ts › `the CI comment reads the envelope: an unmeasured ratchet is '?', and the tally says what was run`; apps/haystack/src/evidence.test.ts › `health reads verify's kept evidence at a clean HEAD, and the sources otherwise`
  - pin: a verdict that does not hold says why (the product, a broken check, a refusing sandbox) and the smallest next command → apps/haystack/src/evidence.test.ts › `failure classes: the product, a broken check and a refusing sandbox are told apart, each with its next command (NS-324)`
  - pin: a failing check says why in its own stderr, not a tail buried under stdout → apps/haystack/src/evidence.test.ts › `a failing check says why in its own stderr, not a tail buried under stdout (NS-153)`
  - pin: a change is assessed in plain words: the promises it may affect through its imports, what ran at this revision, and the code no proof reaches → apps/haystack/src/assess.test.ts › a change is assessed: what it may affect, what proves it, what ran here, and what no proof reaches; apps/haystack/src/assess.test.ts › a provider's proof counts at its own revision, and a failed proof is listed first
  - pin: a shadow window reports recurring against once, drift and cost, and a first gate that starts green → apps/haystack/src/shadow.test.ts › `the window's report: recurring against once, drift, costly checks, and a first gate that starts green (NS-323)`
  - pin: hs shadow changes nothing, and its proposed .haystack verifies green → apps/haystack/src/shadow.test.ts › `hs shadow changes nothing in the repository; the report proposes a .haystack that --apply writes (NS-323)`
  - pin: upkeep counts haystack-only edits, pin churn and false gate failures → apps/haystack/src/upkeep.test.ts › `upkeep counts haystack-only commits and pin churn; a new pin with its new test is proof, not churn (NS-306)`
  - pin: a false gate failure is a failed verify that passed at the same clean revision → apps/haystack/src/upkeep.test.ts › `a false gate failure is a failed verify that later passed at the same clean revision (NS-306)`
  - pin: the scale bench's repositories are read whole, so its timings are real → e2e/scale.e2e.test.ts › `a synthetic register of N items reads whole: every item, a clean lint, every pin holding, an atlas rollup of all of them (NS-325)`
  - pin: generated atlas labels never repeat → apps/haystack/src/atlas.test.ts › `generated labels never repeat: a 27th section is AA, not a second A (NS-325)`
  - pin: the kernel answers queries over one warm snapshot, bounded, with items sent once → apps/haystack/src/kernel.test.ts › `the wire: one answer per line, in order, ids echoed; errors are codes, never crashes (NS-339)`; apps/haystack/src/kernel.test.ts › `answers are bounded and items are sent once: filters, pages, ids everywhere else (NS-339)`; apps/haystack/src/kernel.test.ts › `the snapshot stays warm until what it read changes; verify is pure and leaves no state (NS-339)`; apps/haystack/src/kernel.test.ts › `a warm kernel starts no process to answer: git is asked again only when HEAD, refs or the index move (NS-339)`
  - pin: the kernel agrees with the porcelain → apps/haystack/src/kernel.test.ts › `the kernel agrees with the porcelain: the same counts as hs stats and hs atlas (NS-339)`
  - pin: the kernel serves settings, the sprint, notes, readings and nominations → apps/haystack/src/kernel.test.ts › `the kernel serves what the porcelain read beside it: settings, the sprint, notes, readings, nominations (NS-341)`
  - pin: leaving Haystack leaves plain Markdown and tests that still pass → e2e/offboard.e2e.test.ts › leaving Haystack > `adopt, use, then offboard: plain Markdown and tests remain, and nothing calls hs (NS-306)`
  - pin: one feed says what needs a person, by rules, and that the rest is quiet; needle reads the same feed → apps/haystack/src/attention.test.ts › what needs a person: failing checks here, stop-the-line work, a failed provider, decisions, waiting work; the rest is watched; apps/haystack/src/attention.test.ts › a quiet repository says nothing needs you, in so many words; apps/needle/src/orient.test.ts › `NEEDS ATTENTION reads Haystack's feed when one was run, instead of every open P1 (NS-322)`
  - pin: a verify gate written by hand checks boundaries only by asking for them, lint says when it does not, and either verify gives needle its watch list → apps/haystack/src/gate.test.ts › a verify gate written by hand keeps boundaries only by asking, and lint says when it does not
  - pin: selectors pick items by their fields and are never run → apps/haystack/src/sprint.test.ts › `selectors: fields, priorities by urgency, lists, tags, not and brackets; a selector is parsed, never run`
  - pin: a sprint ranks each stream by severity × prevalence and lifts the plan while it runs → apps/haystack/src/sprint.test.ts › `streams and sprints: each stream ranked by severity × prevalence; the sprint file is read back and lifts the plan`

### E. Health and the fleet
- `health` One meter from three facets of the register (defects, features, debt), and repositories side by side, read-only (docs/decisions/2026-12-03-each-tool-alone.md)
  - pin: an item's kind or hashtag puts it in one facet → apps/haystack/src/health.test.ts › `facets: an item's kind says whether it is a defect, a feature or debt; a hashtag does where there are no kinds`
  - pin: roles are read from the register, and only committed work is promised → apps/haystack/src/health.test.ts › `roles are read from what the register says: observations, candidates, commitments; only committed work is promised (NS-302)`
  - pin: the meter weighs defects by priority, features by delivery and proof, debt with slipped ratchets; nothing to read is unknown → apps/haystack/src/health.test.ts › `health: open defects by priority, features delivered and proven, debt with slipped ratchets; unknown when there is nothing to read`
  - pin: the fleet is read-only and a P0 anywhere comes first → apps/haystack/src/health.test.ts › `the fleet: repositories side by side, read-only; a P0 anywhere comes first; your own list is kept in a file`

- `integration` Fitting into a repository the way Haystack first fit Kyrie: one script first in the fast check, evidence read where it lives
  - pin: literal it.each tables are pins too → apps/haystack/src/integration.test.ts › literal it.each tables are pins too: each row is a test named as the runner names it
  - pin: a quarantined spec's proofs do not hold, and validate picks what a target claims → apps/haystack/src/integration.test.ts › `a quarantined spec's proofs do not hold, and say why; validate picks the pins an item, capability or aspect claims`
  - pin: hs init wires hs verify first into the fast check and CI → apps/haystack/src/integration.test.ts › `hs init wires hs verify into what the repository already runs: a script, first in the fast check, and CI`

- `cold` Cold tests: would a newcomer get anywhere? A fifth of health, and a gate (docs/haystack/cold.md)
  - pin: a judge is grounded: a YES must quote what hs printed → apps/haystack/src/cold.test.ts › a judge is grounded: a YES must quote what hs printed, and hs checks the quote
  - pin: models advise, mechanisms gate → apps/haystack/src/cold.test.ts › models advise, mechanisms gate: a run's gate score is its mechanical criteria; a judges-only regime is advisory
  - pin: a regime passes when two of its last three runs reach the bar and all three are current → apps/haystack/src/cold.test.ts › a regime passes when two of its last three runs reach the bar and all three are current
  - pin: cold reports feed a gate and a fifth of the health meter → apps/haystack/src/cold.test.ts › `cold reports feed a gate (cold >= 0.8) and a fifth of the health meter`
  - pin: criteria are a closed vocabulary, and a run writes a report → apps/haystack/src/cold.test.ts › `criteria are a closed vocabulary checked in the newcomer's workspace; a run writes a report`

### G. Ceremonies and the people in the tool
- `ceremonies` The board, the sprint cycle, and three people in the tool: the doctor (health manager), the guru (project lead) and the tutor
  - pin: the board shows columns by state with icons, urgent first → apps/haystack/src/ceremonies.test.ts › `the board: columns by state with icons, urgent first; by owner when asked`
  - pin: the doctor answers only from its findings → apps/haystack/src/ceremonies.test.ts › the doctor answers from its findings through a local model, and only says what they say
  - pin: the doctor says when the program spreads: initiatives over the limit, work waiting on a person, intake over budget → apps/haystack/src/doctor.test.ts › `program constraints: too many initiatives, work waiting on a person, and intake over budget are said, never gated (NS-307)`
  - pin: the guru finds critical paths and labels a sketch as inference → apps/haystack/src/ceremonies.test.ts › `the guru: the longest chain of open needs per initiative, first step first, with a person's decisions; a sketch is labelled inference`
  - pin: a cycle says what was done, carries the rest over first and freezes the sprint → apps/haystack/src/ceremonies.test.ts › `a cycle: what was done, what carries over first in its stream, what is left behind and why`

- `steward` 🧭 Haystack's agent with a pal's face (docs/decisions/2026-12-03-the-steward.md)
  - pin: the steward routes a request only to Haystack's named commands → apps/haystack/src/steward.test.ts › the steward routes a request to one of Haystack's named commands, never anything else
  - pin: the steward runs only what it is granted → apps/haystack/src/steward.test.ts › `the steward runs only what it is granted; anything else it describes for a person`
  - pin: the steward answers where it was asked, once, and speaks for the household → apps/haystack/src/steward.test.ts › the steward answers @steward in the room where it was asked, once, and speaks for the household
- `evolve` An evolutionary cycle for the agent brief: variants of genes on one item, judged
  - pin: variants are the parent and its mutations, scored by judge, gates, a test and a small diff → apps/haystack/src/steward.test.ts › `evolve: variants are the parent and its mutations; a worktree scores by the judge, gates, a test and a small diff`

## II. Needle — the project front door

### A. Orientation
#### 1. Views
- `orient` Orientation in the terminal
  - pin: a fresh repository is oriented honestly → e2e/needle.e2e.test.ts › a fresh repository > orientation is honest about knowing nothing yet
  - pin: RECENT omits MCP read-tool jobs → apps/needle/src/orient.test.ts › RECENT omits MCP read-tool run jobs and their receipts
  - pin: a failing change surfaces at a dirty revision → e2e/needle.e2e.test.ts › the capability loop > a breaking change fails the job and surfaces in orientation at a dirty revision
- `page` The project page served by needle serve
  - pin: the dashboard page and its snapshot are served → e2e/needle.e2e.test.ts › needle serve > the dashboard page and its snapshot are served
  - pin: the page runs support tasks with read authority only → e2e/needle.e2e.test.ts › needle serve > the page can run a support task, with read authority only
  - pin: a server whose code changed stops judging and restarts → apps/needle/src/stale.test.ts › `a server whose source changed refuses writes and schedule ticks, and asks once to be restarted (NS-312)`
  - pin: source identity follows tracked code only → apps/needle/src/stale.test.ts › `source identity moves when a tracked source file changes, not otherwise (NS-312)`
  - pin: a listener whose code changed takes no job → apps/haystack/src/listen.test.ts › `a listener whose source changed stops before claiming a job (NS-312)`
  - pin: a stalled job is stopped and handed to a person → apps/needle/src/stalls.test.ts › `a stalled job is stopped and handed to a person; its runner is told to stop, and a late receipt does not undo it (NS-175)`
- `report` Reports and briefs over a window
  - pin: hs stats reports the register, its flow and last gates without needle → e2e/needle.e2e.test.ts › hs stats > reports the register, its flow from git, and last known gates, without needle (NS-38)
  - pin: hs publish shelves Haystack's reports in the standard envelope → e2e/pals.e2e.test.ts › the shelf and a pal that reads it > hs publish puts Haystack's reports on the shelf in the standard envelope
#### 2. Observation
- `observe` Provider observers — GitHub PRs, checks and reviews with freshness
  - pin: GitHub PRs, checks and reviews are a sourced snapshot that goes stale → apps/needle/src/github.test.ts › GitHub observer records PRs, checks and reviews as a sourced snapshot that goes stale
  - pin: provider errors surface instead of a partial snapshot → apps/needle/src/github.test.ts › GitHub observer surfaces provider errors instead of recording a partial snapshot
- `sessions` Who is working now — agent jobs, MCP and hs sessions
  - pin: an agent can be followed across its work by any part of its name → e2e/agents.e2e.test.ts › agents have names > follow an agent across its work, by any part of its name
  - pin: Haystack telemetry over HTTP shows up in orientation → e2e/needle.e2e.test.ts › needle serve > Haystack telemetry posted over HTTP shows up in orientation

### B. Coordination
- `plan` Initiatives, next best, steering
  - pin: held items are parked: never offered, still listed → apps/haystack/src/plan.test.ts › plan > held items, and items in a held initiative, are never offered but stay listed
  - pin: items without an owner are never offered to agents → apps/haystack/src/plan.test.ts › plan > items without an owner are never offered to agents
  - pin: a failed agent attempt goes to a person before any retry → apps/haystack/src/plan.test.ts › plan > a failed agent attempt sends the item to a person before any retry
  - pin: steer holds while an item is worked or awaits review → e2e/agents.e2e.test.ts › steering toward the plan > steer dispatches one item, then holds while it works and while its patch awaits review
  - pin: needle acts across the fleet only where a repository's posture says dispatch → apps/needle/src/fleet.test.ts › `needle acts across the fleet only where a repository's posture says dispatch; elsewhere it says what it would do`
- `store` Durable jobs, receipts, messages and schedules
  - pin: a task records the job, plan, run and receipt → apps/needle/src/coordinator.test.ts › coordinator > a task records the job, the pilot's plan, the run and its receipt
  - pin: a receipt seen twice is recorded once → apps/needle/src/coordinator.test.ts › coordinator > a receipt seen twice is recorded once
  - pin: messages attach to jobs and read as JSON → e2e/needle.e2e.test.ts › the project room > messages attach to jobs and are readable by agents as JSON
- `intake` What the pals propose, taken within Haystack's bounds: nominations that lift the plan, notes for triage (decisions/2026-12-02-pals-propose.md)
  - pin: the closed vocabulary is READY, NOTE and LOOKALIKE → apps/haystack/src/intake.test.ts › `the pals' closed vocabulary: READY, NOTE, LOOKALIKE (SUGGEST is a note); everything else stays words`
  - pin: intake takes within bounds, refuses with reasons, tells each pal, reads each post once → apps/haystack/src/intake.test.ts › hs intake takes nominations and notes within bounds, refuses the rest with reasons, tells each pal, and reads each post once
- `cli` The needle and hs command lines
  - pin: needle names the missing file; hs reads the repository as init would → e2e/needle.e2e.test.ts › `a repository without configuration > needle names the missing file and suggests init; hs reads the repository as init would` (NS-5)
  - pin: haystack mcp reads and orders the register → apps/haystack/src/mcp.test.ts › reads and orders the register (NS-66)
  - pin: MCP answers are short by default and whole on request → apps/haystack/src/mcp.test.ts › `answers are short by default and whole on request; grep's matches are never cut (NS-164)`
  - pin: haystack note writes raw intake outside the register → e2e/needle.e2e.test.ts › haystack note > raw intake is written at once, outside the register, and counted until triaged (NS-62)
  - pin: every hs command is one entry in one registry, and help is generated from it → apps/haystack/src/commands/registry.test.ts › `one registry: every command has a group, a mode, a summary and help lines, and a word routes to one command (NS-295)`; apps/haystack/src/commands/registry.test.ts › `help is generated from the registry: hs help all lists every listed command by group, and each has a page (NS-295)`
  - pin: the steward and the warden run only registry commands; the read grant reaches only what reads → apps/haystack/src/commands/registry.test.ts › `the steward and the warden name only commands the registry holds, and the read grant reaches only what reads (NS-295)`
  - pin: each command says which kernel operations it is made of, and what it reads beyond them → apps/haystack/src/commands/registry.test.ts › `each command says what it is made of: kernel operations, and what it reads beyond the kernel (NS-295)`
  - pin: the registry is the directory: every command is one file under commands/<group>/, a generated index imports them all (so the compiled binary has them), and one new file is all a command takes → apps/haystack/src/commands/registry.test.ts › `the registry is the directory: every file under commands/<group>/ is registered, and nothing else is (NS-382)`; apps/haystack/src/commands/registry.test.ts › `one new file is all a command takes: it is generated into the index, and appears in the registry and in help (NS-382)`
  - pin: a command that reads the register starts no git process → apps/haystack/src/startup.test.ts › `a command that reads the register starts no git process: nothing asks for a revision it does not use (NS-331)`
  - pin: register history is changes per commit, cached, and always answers as git does → apps/haystack/src/history.test.ts › `a cached history answers as git does: after new commits, an amended one, and changed settings (NS-330)`; apps/haystack/src/history.test.ts › `the working tree is a version when its states differ, and a pure run keeps no cache (NS-330)`
  - pin: a release names itself: a source archive says its commit, and the docs pin package.json's version → apps/haystack/src/version.test.ts › `a source archive names the commit it was cut from; a checkout leaves it to git (issue #4)`; apps/haystack/src/version.test.ts › `the release documents name the version package.json carries (issue #4)`
  - pin: a release is one run: every pin moves, the notes are written, and what cannot be released is refused → test/release.test.ts › `versions only move forward, and IDs are read from subjects, ranges included`; test/release.test.ts › `every file that names the version to install is pinned, and a bump moves every pin and nothing else`; test/release.test.ts › `the notes say what closed and what landed since the last release, and the changelog keeps its history`; test/release.test.ts › `prepare refuses a version that is not newer, or a tag that exists, and changes nothing`; test/release.test.ts › `the release this checkout names has its notes in the changelog`
  - pin: a kernel read never starts a provider → apps/haystack/src/kernel.test.ts › `a read never starts a provider: with no kept result, the kernel says so (NS-343)`
  - pin: the native front door answers only what porcelain parity checks → test/native.test.ts › `the front door answers exactly the commands porcelain parity checks (NS-346)`
  - pin: install.sh installs the native front door with the TypeScript hs beside it, checked against SHA256SUMS → test/install.test.ts › `install.sh puts the native front door first and the TypeScript hs beside it, both checked (NS-347)`; test/install.test.ts › `a release with no native hs installs the TypeScript hs as hs; a file that misses its checksum installs nothing (NS-347)`
  - pin: a provider is checked before adoption, by identity, and the check keeps nothing → apps/haystack/src/providercheck.test.ts › `a provider written with packages/provider holds every rule, here and from a linked worktree, and nothing is kept (NS-351)`; apps/haystack/src/providercheck.test.ts › `stdout contamination, truncation and a failing process are told apart (NS-351)`; apps/haystack/src/providercheck.test.ts › `identity, summary, reference and proof faults name the identities they concern (NS-351)`; apps/haystack/src/providercheck.test.ts › `a provider whose output changes between runs, or that reads outside its checkout, fails by identity (NS-351)`
  - pin: a provider never re-implements the protocol: one digest, sorted lists, a computed summary → packages/provider/src/index.test.ts › `manifest() sorts lists and computes the summary, so it validates and prints the same bytes from any order (NS-352)`; packages/provider/src/index.test.ts › `hs and the helpers compute one set digest (NS-352)`; packages/provider/src/index.test.ts › `validate names the rule and the identity of each fault (NS-352)`
  - pin: each app is gated on its own tests, and every test file is counted by exactly one app → test/gates.test.ts › `every test file is counted by exactly one app's tests ratchet (NS-342)`; apps/needle/src/dashboard-summed.test.ts › `the dashboard adds a split ratchet's parts: tests_haystack and tests_pals are the tests (NS-342)`
  - pin: needle and pals are frozen: bun test skips them and test:frozen runs them by path → test/gates.test.ts › `needle and pals are frozen: bun test skips them, and test:frozen still runs them by path (NS-387)`

### C. Agents
- `agents` Dispatch, the actor, workspaces, patches and review
  - pin: a person applies the patch → e2e/agents.e2e.test.ts › agent jobs > a person applies the patch
  - pin: applying closes the item, commits and unblocks → e2e/agents.e2e.test.ts › steering toward the plan > applying closes the item, commits, and unblocks what needed it
  - pin: every job is done by a named agent → e2e/agents.e2e.test.ts › agents have names > every job is done by a named agent, shown with its face
  - pin: the ladder hands a stuck cheap agent's lane to the next rung, recording every attempt as a trial → apps/haystack/src/work.test.ts › the ladder: a cheap agent that is stuck hands the lane to the next rung, which lands it, and every attempt is a trial
  - pin: the day's cap stops the ladder before it starts, counting only today → apps/haystack/src/work.test.ts › `hs work (NS-133) > the day's cap stops work before it starts; yesterday's spend does not count`
  - pin: a gate or check can't hang on a child that outlives it → apps/haystack/src/shell.test.ts › a child left running does not hold the command open: its process group is killed when the shell exits
  - pin: every repository command has a timeout that kills its whole pipeline → apps/haystack/src/shell.test.ts › a command that never finishes is killed, with its whole pipeline, at its timeout
  - pin: Ctrl-C reaches the command haystack is running → apps/haystack/src/shell.test.ts › Ctrl-C on haystack reaches the command it is running: nothing keeps going in the background
  - pin: a failed gate says why, in its own words, in the attempt, the receipt and the next brief → apps/haystack/src/work.test.ts › hs work (NS-133) > a failed gate's own words reach the attempt's reason, the receipt ledger and the next try, and later gates are skipped
  - pin: test runs leave nothing in the system temp dir → test/hygiene.test.ts › a test run keeps its temp files, lanes included, in its own temp dir, removed when the run ends
  - pin: the tidy sheet: look-alike open items, no owner, no capability, by plain arithmetic → apps/haystack/src/tidy.test.ts › tidying by plain arithmetic: open items that read alike, items with no owner, items with no capability
  - pin: a red base stops the ladder before any agent runs or spends → apps/haystack/src/work.test.ts › hs work (NS-133) > a red base stops work before any agent runs: nothing spent, no lane left, a note says why
  - pin: for review the ladder stops at a patch and tears its lane down → apps/haystack/src/work.test.ts › for review, the ladder stops at a patch: trunk does not move, and the lane and its branch are gone
  - pin: an agent that claims edits its diff does not show does not land → apps/haystack/src/work.test.ts › `an agent that claims edits its diff does not show does not land; the next rung is told which (NS-105)`
  - pin: a summary's claimed edits are checked against the diff → apps/haystack/src/actor.test.ts › `continue-nudge (NS-104) > claiming an edit is not making it: files a summary says it edited that the diff does not show (NS-105)`
  - pin: three identical failing calls in a row are noticed → apps/haystack/src/actor.test.ts › `an agent repeating a failing call (NS-254) > three identical failures in a row are noticed; anything else resets the count`
  - pin: a looping agent is stopped and resumed with the failure's words → apps/haystack/src/actor.test.ts › `an agent repeating a failing call (NS-254) > the harness stops the loop and resumes the agent with the failure's own words; without a resume it says why it stopped`
  - pin: an agent job that changed nothing or claims unmade edits is a person's, not done → apps/needle/src/server.test.ts › `an agent job that changed nothing, or claims edits not in its diff, gave up: a person's, not done (NS-105)`
  - pin: a lane shares the repository's installed dependencies, invisible to git → apps/haystack/src/lanes.test.ts › `a lane shares the repository's installed dependencies, and git does not see them`
  - pin: a lane recorded through a symlinked path is listed once → apps/haystack/src/lanes.test.ts › `a lane recorded through a symlinked path is listed once, not again as an unclaimed worktree (NS-259)`

## III. Platform

### A. Runtime
- `runner` The runner protocol and its transports
  - pin: a task becomes a job, a decision, an execution and a revision-bound receipt → e2e/needle.e2e.test.ts › the capability loop > a task becomes a durable job, a pilot decision, a runner execution and a revision-bound receipt
  - pin: a direct hs run phones home through the spool → e2e/needle.e2e.test.ts › the capability loop > a direct hs run phones home through the spool
- `repo` Repository setup — git, layout, install
  - pin: reads repository capabilities → packages/protocol/src/config.test.ts › reads repository capabilities
  - pin: needle init writes a working configuration and never overwrites → e2e/needle.e2e.test.ts › a repository without configuration > needle init writes a working minimal configuration and never overwrites
  - pin: needle drydock launches a disposable git copy → e2e/agents.e2e.test.ts › needle drydock launches a disposable, configured git copy

### B. Trust
- `security` Authority, sandboxing and credentials
  - pin: a pilot cannot talk its way past authority → apps/needle/src/coordinator.test.ts › coordinator > a pilot cannot talk its way past authority
  - pin: agents never inherit the runner token → e2e/agents.e2e.test.ts › agents never inherit the runner token
  - pin: an ask is read-only whatever was allowed → apps/needle/src/coordinator.test.ts › coordinator > an ask is read-only whatever was allowed
  - pin: Haystack refuses undeclared inputs → e2e/needle.e2e.test.ts › authority > Haystack refuses inputs a capability did not declare

### C. Proof
- `e2e` End-to-end tests over the real executables
  - pin: hs works without Space Needle and leaves no telemetry → e2e/needle.e2e.test.ts › a fresh repository > hs works without Space Needle and leaves no telemetry when nobody listens
  - pin: a broken pin fails verify → e2e/needle.e2e.test.ts › ratchets, pins and the register as gates > a broken pin fails verify

### D. Pals and the postbox
- `pals` Named pals that wake, read and post — names and faces shared with needle's agents
  - pin: pals list says where each pal thinks and when it wakes, in words → apps/pals/src/schedule.test.ts › `pals list says where each pal thinks and when it wakes, in the page's words, not a raw cron (NS-182)`
  - pin: each animal has its own brief → apps/pals/src/schedule.test.ts › `each animal has its own brief, so no two sound alike by default (NS-182)`
  - pin: pal code starts no process outside its declared outlets → apps/pals/src/structure.test.ts › `pal code starts no process outside its declared outlets, and evaluates no code (NS-151)`
  - pin: a pal voice is offered no tools → apps/pals/src/structure.test.ts › `no pal code offers a model tools or functions, and a voice's request carries only model, temperature and messages (NS-151)`
  - pin: what a pal was not given is named: ids, paths, jobs, and numbers in project talk → apps/pals/src/grounding.test.ts › `what counts as ungrounded: ids, paths, jobs and, in project talk, numbers that nothing given contains (NS-187)`
  - pin: an ungrounded reply is asked about once, then marked unverified → apps/pals/src/grounding.test.ts › `a pal that names work it was not given is asked once; if it still does, the reply says it is unverified (NS-187)`
  - pin: casual talk does not inherit old project talk → apps/pals/src/grounding.test.ts › `casual talk does not inherit old project talk from the room's history; a project question keeps it (NS-227)`
  - pin: the room suggests slash commands and pals as you type → apps/pals/src/screen.test.ts › typing / or @ brings a small box of what may come next; it goes once the word is complete
  - pin: a pal asked a question answers from the docs and the manual → apps/pals/src/library.test.ts › a question finds the passages that answer it; a question the docs do not answer finds nothing; apps/pals/src/library.test.ts › a pal asked a question is given the passages, from the projects its shelf comes from; a greeting gets none
  - pin: fixed how-to questions find their answering document → apps/pals/src/library-eval.test.ts › `fixed how-to questions find the document that answers them; the hit rate holds its floor (NS-283)`
  - pin: each animal looks after a part, and /report is a line per part → apps/pals/src/areas.test.ts › each animal looks after a part, as a selector; pals.toml may move it; company has none; apps/pals/src/areas.test.ts › a question about a part brings its owner in first; on the project, a pal is given its own items; apps/pals/src/areas.test.ts › /report: a card of each part from the items, then one line from each pal about its own
  - pin: @all opens the floor: one at a time, each seeing what was said → apps/pals/src/tui.test.ts › no pal named: everyone at once, in the shared room
  - pin: news falls back and says why → apps/pals/src/tui.test.ts › when NPR refuses pals, the BBC feed is asked instead; when every source fails, the reason is said, not guessed
  - pin: pals can only post → apps/pals/src/pals.test.ts › pals > pals can only post: delivery never runs anything but the declared outlets
  - pin: tick wakes pals whose cron has come round, once → apps/pals/src/pals.test.ts › pals > tick wakes pals whose cron has come round, once
  - pin: missed is lost: occurrences slept through are not replayed → packages/postbox/src/cron.test.ts › missed is lost: only an occurrence that just came round is due, never one slept through
  - pin: pals wake themselves, huddle, and the voice decides about news → apps/pals/src/tui.test.ts › pals wake themselves: everyone huddles over their sheets, then the voice decides whether it is news
  - pin: with nothing new, pals chat about the day's headlines and nobody is notified → apps/pals/src/tui.test.ts › nothing new: the pals chat about today's headlines (fetched once a day), and nobody is notified
  - pin: a pal's suggestion goes to the outbox as words only → apps/pals/src/tui.test.ts › `a pal can leave a suggestion in the outbox for the repository's agents; it is only words`
  - pin: needle wakes a cluster, and holds off work when told → e2e/pals.e2e.test.ts › wake-up: the sheets go out, the pals huddle, the voice decides, and needle holds off when told
  - pin: chat slash commands rename, re-colour and schedule a pal, and it still cannot act → apps/pals/src/tui.test.ts › a chat session: slash commands rename, re-colour and schedule the pal, which answers and cannot act
  - pin: pals with no pal named is everyone at once → apps/pals/src/tui.test.ts › no pal named: everyone at once, in the shared room
  - pin: @mentions pick who answers → apps/pals/src/tui.test.ts › @mentions pick who answers: by id, a part of it, or display name, and @all is everyone
  - pin: the house style reaches every model pal, and no style removes the rule against making things up → apps/pals/src/tui.test.ts › the house style reaches every model pal, and the grounding rule stays whatever the style
  - pin: a room round is one moment: everyone answers at once, nobody copies this round, an echo is dropped → apps/pals/src/pals.test.ts › talking with pals (no network) > a shared room: everyone answers the same moment, sees this round's replies only next round, and an echo is dropped
  - pin: a reading pal knows the shelf as it stands, in a room too, and is company not an assistant → apps/pals/src/tui.test.ts › `in a room, a pal that reads the shelf knows it as it stands, with nothing marked new; a pal that reads nothing gets none`
  - pin: the project comes up only when asked, as a synopsis, and a pal that reads nothing knows who does → apps/pals/src/tui.test.ts › the project comes up only when asked: 'gm' carries no shelf, a project question does, and a pal that reads nothing knows who does
  - pin: the playground: pals talk about today's news for a few rounds, answering each other, nobody notified → apps/pals/src/tui.test.ts › the playground: the pals talk about today's headlines for a few rounds, answering each other, and nobody is notified
  - pin: a pal speaks only for itself, never carrying on the room's transcript → apps/pals/src/tui.test.ts › a pal speaks only for itself: a reply that carries on the room's transcript is cut to its own words
  - pin: each animal comes with a character (mouse, dragon, donkey, …) → apps/pals/src/tui.test.ts › each animal comes with a character: a mouse who keeps things moving, a dragon who dreams big, a donkey who critiques
  - pin: the menagerie: colours, characters and a cached hello from each pal → apps/pals/src/tui.test.ts › `the menagerie: everyone with a colour, a character and a hello, cached until the character changes; and who could move in`
  - pin: nobody named, one pal answers a greeting and two anything else → apps/pals/src/tui.test.ts › nobody named: one pal answers a greeting and two anything else, the one whose character fits first
  - pin: in the playground pals answer each other's remarks, four at a time → apps/pals/src/tui.test.ts › in the playground, from round two each pal answers one remark from another pal, and four play at a time
  - pin: a strained line (stock joke, a pun on its own animal) is asked for once more; a pal spoken to always answers → apps/pals/src/tui.test.ts › `strain: a stock joke or a pun on its own animal is asked for once more, plainly; a pal spoken to always answers`
  - pin: answering a remark in the playground is not an echo of it → apps/pals/src/tui.test.ts › answering a remark in the playground is not an echo of it, even when it picks up its words
  - pin: asked about the news, a pal gets today's headlines as data, and only then → apps/pals/src/tui.test.ts › asked about the news, a pal is handed today's headlines as data, and only then
  - pin: outside tests nothing is canned → apps/pals/src/tui.test.ts › outside tests nothing is canned: no jokes voice, and a new pal needs a real model
  - pin: every reply says where it came from, and a failing pal says why without silencing the room → apps/pals/src/tui.test.ts › every reply says where it came from, and a pal that cannot answer says why without silencing the room
  - pin: a pal's mind is on this Mac or in the cloud → apps/pals/src/tui.test.ts › a pal's mind: on this Mac for a loopback model, in the cloud for Claude
  - pin: a notification's link opens the page at its message → apps/pals/src/tui.test.ts › a notification's link finds its message: the page opens the view it lives in
  - pin: needle's news comes from its voice pal, through the pal's outlets → apps/needle/src/announce.test.ts › with a voice, needle's news comes from that pal, through the pal's outlets
  - pin: a joined emoji face (the raven) is drawn as its first picture in a terminal → apps/pals/src/look.test.ts › a face a terminal can draw: a joined emoji (the raven) is its first picture, unless asked
  - pin: the room is set like a book → apps/pals/src/look.test.ts › the room is set like a book: a title card, names over indented words, a pal going on keeps quiet about its name
  - pin: the news is a numbered card and a story is its opening paragraphs → apps/pals/src/look.test.ts › `the news is a numbered card; a story is its opening paragraphs without byline`
  - pin: a pal's chosen name is one real word that is not its animal → apps/pals/src/look.test.ts › a pal's chosen name is one real word that is not its animal
  - pin: pals review the backlog in turns and their asks go to the outbox → apps/pals/src/review.test.ts › `pals review the backlog sheet in turns, groomer first; their asks go to Haystack's outbox, nothing else`
  - pin: an ask about an id not on the backlog is not sent → apps/pals/src/review.test.ts › `a pal's asks are split from its words; an ask about an id that is not on the backlog is not sent`
  - pin: a second reviewer may not pick the same item, and stances are measured → apps/pals/src/review.test.ts › `a second reviewer may not pick the same item; each later turn's stance is measured (NS-223)`
  - pin: @mentions by chosen name, id or animal, never an email → apps/pals/src/spaces.test.ts › `@mentions: by chosen name, id or animal; never an email`
  - pin: a pal @mentioned answers at once, to a fixed depth, and nobody holds the floor → apps/pals/src/spaces.test.ts › `a pal @mentioned answers at once; replies chain to a fixed depth and nobody holds the floor`
  - pin: powers arrange a pal's own space within limits → apps/pals/src/spaces.test.ts › `powers: a pal arranges its space with TOPIC, PIN, SOURCE and SPACE lines, within limits; the room sees its words`
  - pin: styled lines are cut by columns, never through a wide face → apps/pals/src/screen.test.ts › `styled lines are cut by columns: escape codes kept, wide faces counted as two`
  - pin: one view model for the terminal and the page; the frame fills the window with a framed input and every pal in the tray → apps/pals/src/screen.test.ts › `one view model: the tray says who is here and how, messages say who answered whom; the frame fills the window`
  - pin: the to-do list and the theme are powers of one pal each → apps/pals/src/screen.test.ts › `powers of their own: only the keeper writes the to-do list; a theme needs the theme power`
  - pin: a quiet room gives the quietest pal a turn, more often with people about → apps/pals/src/screen.test.ts › `ambient: a quiet room gives the quietest pal a turn, more often with people about; the cue is not said in the room`
- `postbox` The local shelf and forum (RFC 0001)
  - pin: the shelf keeps the latest document per publisher/topic → apps/pals/src/pals.test.ts › postbox > the shelf keeps the latest document per publisher/topic, in the standard envelope
  - pin: a ready patch is announced in the person's inbox → e2e/pals.e2e.test.ts › needle writes to your inbox > when an agent's patch is ready, the agent says so in the person's inbox
- `lobby` What is running on this machine, what it runs and why: services, workers, agent sessions, puppeted pals
  - pin: a process enters with who, what and why, and leaves → packages/postbox/src/lobby.test.ts › the lobby > a process enters with who, what and why, and is gone when it leaves
  - pin: dead or silent processes drop out → packages/postbox/src/lobby.test.ts › the lobby > a presence whose process died, or whose heartbeat stopped, is swept on read
  - pin: an agent session is in the lobby while it works, with its job's intent → e2e/agents.e2e.test.ts › while an agent works, the lobby says who is running what, for what, and it leaves when done
  - pin: a pal answers who is up from the lobby, never leaking a token → packages/postbox/src/lobby.test.ts › pals know the machine (read-only) > ask the frog who is up: it answers from the lobby and the bindings, never a token

## IV. Journeys — what a person does with hs over a morning (examples/orchard)

### A. Every widget, end to end
- `journeys` A small project that uses every Haystack widget, walked through by the real executable
  - pin: a new maintainer reads the project through the meter, the board, the doctor, the guru and the tutor → e2e/journey.e2e.test.ts › journeys > a new maintainer reads the project: the meter, the board, the doctor, the guru and the tutor
  - pin: the gates catch a count, an existence test and a boundary regressing → e2e/journey.e2e.test.ts › journeys > the gates hold, then catch regressions: a count, an existence test at zero, and a boundary
  - pin: a pin is an executable claim → e2e/journey.e2e.test.ts › journeys > a pin is an executable claim: rename the test that proves it and verify fails
  - pin: a sprint goes from plan to cycle → e2e/journey.e2e.test.ts › journeys > a sprint from plan to cycle: ranked by stream, progress from the register, frozen with a review, tagged, carried over
  - pin: one selector picks items and defines streams → e2e/journey.e2e.test.ts › journeys > selectors: one sentence picks items on the command line and defines the streams
  - pin: the fire warden lands in priority order and keeps a lane per stream from the burnzone → e2e/journey.e2e.test.ts › journeys > the fire warden: a burnzone says what may run unattended, landings go in priority order, a lane per stream
