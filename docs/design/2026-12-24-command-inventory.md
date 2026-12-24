# Every command, and whether it earns its place (2026-12-24)

Status: proposed. The owner asked for a thorough inventory of every command. It follows the
[audit of 11 December](2026-12-11-command-audit.md), which moved commands into families, and
[questions and commands](../decisions/2026-12-22-questions-and-commands.md), which made reports of them.

## In short

- hs has 68 commands. 48 earn their place, 7 give an answer that is wrong or surprising, 12 belong inside another command, and 1 can go.
  Help lists 53 today and would list 43 or fewer.
- **The worst trouble is not the number of commands. It is that several of them answer the same question differently.** The question
  a builder asks most, "what does my change touch, and what must I run?", has three commands and three answers.
- **Kyrie uses four commands, all in CI**: `provider check`, `shadow`, `adopt parity` and, inside the shadow, `verify`. Nothing in its inner
  loop calls hs. What would be worth calling there is `context`, `assess`, `next`, `verify` and `register`. Three of those five have a finding below.

## What is wrong now

Each was seen on 24 December, on this repository or on a copy of Kyrie's main (960c3e978).

1. **One change, three answers** (NS-834). With two files changed in Kyrie's copy, `hs ci` says "nothing to judge", `hs assess` names 300 promises
   the change may affect, and `hs repo at-stake` says no recorded spec reads either file. Each is true by its own rule: `ci` counts only
   changed test files, `assess` follows imports, and `at-stake` follows recorded reads. None says that the others would answer differently. There should be one
   answer, given by `assess`, with `ci` as the same answer for a pull request and `at-stake` as the plumbing under both.
2. **A P0 is not something to fix** (NS-831, fixed with this page). Kyrie has one open P0, a full hang on the iPad. `hs attention` says "Stop the line". `hs next` offers it as its only
   step and calls it `learn`, because `fix` looks for defects only in the running sprint, and Kyrie has no sprints.
3. **Three counts of the same targets** (NS-835). Within a few seconds `hs stats` said 4 of 9 mission targets hold and `hs mission` said 7. Minutes earlier `hs news` had said 8.
   They judge at different moments and from different evidence, and none says so.
4. **The brief buries the file the item names** (NS-832, fixed with this page). NS-830 names `anatomy.ts`. `hs context NS-830` puts it on line 23, under eight specs that share only the item's
   capability, and the file's own test is not among them.
5. **Two reports that run the whole test suite** (NS-836). `hs ratchets` and `hs ci` look like reading commands. Here each starts every test: `hs ratchets` takes 113 s at the
   median. They should show the last reading and its age, and measure when asked (`--run`, as `hs pins` does). `hs verify` and the gates still measure.
6. **What a command says it does is not checked** (NS-837). Each command declares its acts. `ratchets`, `ci`, `gate` and `verify` run what the repository declares, and `sprint`, `mission`,
   `notes` and `decide` write files, and none of the eight says so. A program choosing safe commands by that list would choose wrongly.
7. **Our own tests write to the log of use** (NS-838). More than half of its lines were written while the suite ran. That log is what decides which command to make faster.

## One command to add: `hs check` (NS-833)

The owner asked, on reading this: should one command run every gadget and then the specs the feature map names? Yes. It passes the rule at the foot
of this page: no command answers "is everything we promise true?". `hs verify` checks that a pin's test is there, not that it passes.

- It costs little beside the suite. On Kyrie the map names 259 specs, 2,994 s of running time where the whole suite is 46,194 s. Here it is 606 s of 1,571 s.
- `hs check` runs all of it. `hs check NAME` runs one capability or item, which is `hs validate`. `--within SECONDS` runs what fits and says what it left out, never as a pass.

## Every command

*Used* counts runs in this repository from 22 to 24 December, leaving out those made while a suite or gate ran (finding 7). Nearly all are by
agents, so it shows what agents reach for, not what people like, and three days is short: a low number alone condemned nothing.
*ms* is the second of two runs on Kyrie's copy (4,433 items); – means it was not timed, because it runs checks, serves or writes.
Those with no time were judged from their pages, their code and the log, not from a run made for this.
A dot after a name means help does not list it at the top: it is found inside another command.

### status: where things stand, and what to do about it

| Command | The question it answers | Used | ms | Verdict | Why |
| --- | --- | ---: | ---: | --- | --- |
| `next` | What should I do now? | 38 | 240 | **fix** | An open P0 is filed under `learn` unless it is in a sprint, so a repository with no sprints never gets a `fix` step for one (finding 2) |
| `stats` | Where do things stand? | 45 | 95 | **fix** | The front page. Its count of mission targets is not the one `hs mission` gives (finding 3) |
| `news` · | What changed since yesterday? | 11 | 130 | keep | Already a section of stats (`hs stats news`) |
| `attention` · | What needs me? | 15 | 262 | **fold** | `next`, `news` and `decide` say all of it, in other words. Give `next` its two missing parts (`ready`, `watching`) |
| `context` | What must I know before I start on this? | 63 | 391 | **fix** | The best question hs answers for a builder. It lists the capability's specs before the file the item names (finding 4) |
| `readiness` | How ready is the project? | 21 | 314 | keep | Judged from the feature map, every word opens. Says 19 capabilities where `hs atlas` says 30: it should say which it leaves out |
| `doctor` · | Is this hs, and its setup, in order? | 3 | 414 | keep | Already a section of stats |
| `handoffs` | How often did a person step in? | 1 | 84 | **fold** | A view of the notes: `hs notes handoffs` |

### register: the work: items, the notes they come from, and the views of them

| Command | The question it answers | Used | ms | Verdict | Why |
| --- | --- | ---: | ---: | --- | --- |
| `register` | What work is there? | 498 | 163 | keep | The most used command. Bare, it prints every row (4,434 on Kyrie): a count and the first screen would do, with `--all` |
| `lint` | Can hs read the register and the map? | 268 | 259 | keep | Second in use; fast |
| `note` | Write this down | 0 | – | keep | One act |
| `notes` | What was written down and not yet sorted? | 7 | 59 | keep | Takes in `handoffs` |
| `tidy` · | What in the register needs grooming? | 2 | 275 | keep | Already `hs register tidy` |
| `punchlist` · | Which defect is worst? | 3 | 328 | keep | Already `hs register punchlist` |
| `streams` · | How much work is in each stream? | 1 | 176 | keep | Already `hs register streams` |
| `epics` · | How far is each epic? | 10 | 103 | keep | Already `hs register epics` |
| `initiatives` · | Did each initiative move this sprint? | 3 | 75 | keep | Already `hs sprint initiatives` |
| `kanban` · | What is open, active, held, closed? | 3 | 128 | keep | Already `hs register kanban` |
| `burnzone` · | What may an agent take unwatched? | 2 | 141 | keep | Already `hs register burnzone`. On Kyrie it says no to all 1,763, because no item there has an owner: it should say that in one line |

### proof: the evidence: the atlas and its pins, ratchets, measures, boundaries, and the gates that judge them

| Command | The question it answers | Used | ms | Verdict | Why |
| --- | --- | ---: | ---: | --- | --- |
| `verify` | Does what we promise still hold? | 16 | – | keep | The first gate; 1.3 s on Kyrie. It runs declared checks and does not declare that it does (finding 6) |
| `atlas` | What is the product, and how much of each part is done? | 14 | 178 | keep |  |
| `pins` | Which claims hold? | 21 | 272 | keep | Takes in `pin` |
| `proofs` | Which specs are already proved, and which must run? | 1 | 153 | keep | Plumbing for `assess`. With nothing recorded it lists every spec as `no recorded run`: one line would do |
| `pin` | What is this one claim? | 0 | 288 | **fold** | `hs pins NAME`; add and remove move with it. Bare, it prints every pin (309 lines) where `hs pins` prints one |
| `ratchets` | Have the numbers got worse? | 4 | 257 | **fix** | Reads like a report and runs the whole test suite, 113 s here (finding 5). Takes in `ratchet` |
| `ratchet` | What is this one number held at? | 1 | 70 | **fold** | `hs ratchets NAME` |
| `measure` | What are the numbers, and how have they moved? | 10 | – | keep | Takes in `trend` |
| `metric` · | (none of its own) | 0 | 62 | **drop** | The old name of `measure NAME`; alone it is an error |
| `trend` · | How has this number moved? | 1 | 173 | **fold** | `hs measure NAME --trend` |
| `validate` | Do this item's proofs pass? | 0 | – | **fold** | `hs proofs run` asked by item: `hs proofs run NS-12` |
| `gate` | May this land? May this ship? | 14 | – | keep | `verify` is one gate of several. Same missing declaration |
| `boundaries` | Does any import cross a line? | 57 | 69 | keep |  |
| `baselines` · | Which held numbers does nothing check? | 0 | 116 | keep | Already `hs ratchets --baselines` |

### sprint: work chosen and finished: the plan, sprints, missions, rulings, releases

| Command | The question it answers | Used | ms | Verdict | Why |
| --- | --- | ---: | ---: | --- | --- |
| `release` | What would a release hold, and may it go? | 22 | – | keep |  |
| `mission` | How far is the mission? | 14 | 65 | **fix** | Finding 3 |
| `plan` | How big is this, and what does it touch? | 1 | 55 | keep | Little used; try it on real work before judging it |
| `decide` | What waits for a person's ruling? | 5 | 116 | keep |  |
| `decisions` | What was ruled? | 0 | 118 | keep |  |
| `sprint` | How far is the sprint? | 101 | 88 | keep |  |

### landing: work in flight: lanes, their leases, landing them on trunk, CI

| Command | The question it answers | Used | ms | Verdict | Why |
| --- | --- | ---: | ---: | --- | --- |
| `ci` | What does this pull request change? | 0 | 422 | **fix** | Finding 1; and like `ratchets` it runs the whole suite without saying so |
| `lane` | What is in flight, and where? | 58 | 208 | keep | 62 recorded lanes have no worktree any more: say so once, with one command that clears them all |
| `lease` | Which ids may this lane use? | 0 | 75 | **fold** | `hs lane ids`. No use seen |
| `land` | Put this on trunk | 31 | – | keep |  |
| `landing` | What waits to land, and what landed? | 3 | 54 | keep |  |

### repo: the code and its history, looked at

| Command | The question it answers | Used | ms | Verdict | Why |
| --- | --- | ---: | ---: | --- | --- |
| `repo` | What is the code like? | 115 | 459 | keep | `hs repo domains` still prints the old layout; `hs domains` prints the new one |
| `site` | The docs, as pages | 0 | – | keep | Used by scripts, not by hand |
| `facts` | Anything else | 201 | 84 | keep | The general reader. Third in use, which is what we hoped for |
| `domains` | Which module is under most pressure? | 6 | 61 | keep | Already `hs repo domains`; hide the top-level name |
| `upkeep` | What does hs itself cost us? | 2 | 173 | keep | An honest question that nobody else asks; hide it under `hs repo upkeep` |
| `recon` | What is this repository like? | 4 | 337 | **fold** | `repo` answers the same with better hotspots: recon's are `docs/register.md` and `.haystack`. Its areas and authorship become words of `repo` |

### adoption: starting, adopting and leaving hs

| Command | The question it answers | Used | ms | Verdict | Why |
| --- | --- | ---: | ---: | --- | --- |
| `assess` | What does my change touch, and what must I run? | 0 | 326 | **fix** | The question of the inner loop, and three commands answer it differently (finding 1). It is filed under adoption: it belongs with proof |
| `init` | What would hs make of this repository? | 0 | – | keep |  |
| `adopt` | Can hs take over from the gate we have? | 0 | 63 | keep | Kyrie's CI runs `hs adopt parity` |
| `provider` | Is our own tool's answer fit for hs? | 0 | 57 | keep | Kyrie's CI runs `hs provider check` |
| `shadow` · | Would hs have agreed with our gate? | 0 | 311 | keep | Kyrie's CI runs it. Bare, it writes a record: bare should show the report |
| `update` | Get the newest hs | 1 | – | keep |  |
| `offboard` · | How do we leave? | 0 | – | keep | A promise, whether used or not |
| `tutor` | What part of hs should we take up next? | 1 | 115 | keep |  |
| `guru` | Which item blocks the most others? | 2 | – | **fold** | Critical paths are wanted, and nobody would look for them under this name: `hs register paths` |
| `ideas` | What is a pin, a ratchet, a gate? | 0 | 61 | **fold** | Help, not a report: `hs help ideas` |

### programs: for programs and agents: the kernel, MCP, support tasks and capabilities by name

| Command | The question it answers | Used | ms | Verdict | Why |
| --- | --- | ---: | ---: | --- | --- |
| `kernel` | For programs | 0 | – | keep |  |
| `mcp` | For agents | 0 | – | keep |  |
| `capabilities` | What can hs run here? | 5 | 65 | keep | Takes in `explain` and `profile` |
| `explain` | Which definition of this name wins? | 73 | 101 | **fold** | `hs capabilities NAME` |
| `run` | Run this by name | 45 | – | keep |  |
| `support` | What tasks does this repository have? | 9 | 71 | keep |  |
| `profile` | Which profile is set? | 1 | 59 | **fold** | One word of output: a line of `hs capabilities` |
| `state` | What does hs keep on disk? | 1 | 60 | keep |  |

## What to do, in order

1. **What a builder meets first**: `next` and `context` (2 and 4, done with this page), then `hs check` and the change question (finding 1).
2. **Answers that disagree or surprise** (3 and 5).
3. **Make the declarations true, and test them** (6 and 7). This comes before folding, because the folding relies on them.
4. **Fold the 12, drop the 1** (NS-839). Each old name goes on working and says its new one, as the names moved in S-10 did. Pairs that differ by one letter
   go first (`pin` and `pins`, `ratchet` and `ratchets`): they are the easiest to mistype, and the wrong one prints 309 lines or runs the suite.

**What was folded (NS-839, 24 December).** Nine names moved, and each still works and says its new one: `pin` and `ratchet` into `pins NAME` and `ratchets NAME`,
`trend` into `measure --trend`, `guru` into `register paths`, `handoffs` into `notes handoffs`, `lease` into `lane ids`, `recon` into `repo areas` and `repo authorship`,
`profile` into `capabilities profile`, `ideas` into `help ideas`. Help lists 46 commands, from 54. What this page got wrong, or what changed since:

- `explain` stays. It is now the command that says what any word in a report means (NS-863).
- `validate` stays for now. `hs check NAME` proved the same claims and did not record it where `hs pins` and `hs verify` look. It does since NS-876, so `validate` can fold next.
- `attention` was already a section of `hs stats`. `metric` is hidden and names `measure NAME`; it goes with the next release that may break something.

A rule for later: **a new command needs a question that no command answers. If one does, that command gets better instead.**
