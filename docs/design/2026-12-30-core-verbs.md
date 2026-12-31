# Core verbs: a fast plumbing, and everything else built on it

Status: accepted in part, 2026-12-30: `show` for anything now, `list` next, and no table kept before NS-1038 has answered. From the owner's messages of that day, and cut down after a
review; the sprints it goes into are in [the next sprints](2026-12-30-the-next-sprints.md).

It takes up [silver first](2026-12-23-silver-first-architecture.md), which already said that porcelain is a script over gold and that plumbing is a few verbs. That was accepted in part
and never held by a check. This note adds the numbers, the check, and a smaller set of verbs.

## After review: a smaller version

A second agent was asked to break this note the same day, and did in part. What stands is `show` for anything, and two layers held by a check. What follows below is the note as it was
reviewed; where it disagrees with this list, this list holds.

| The note said | What was found | So |
| --- | --- | --- |
| One look at every file says whether an answer is still good, in 15 to 25 ms | The recorded runs on the adopter's clone rest on 48,077 inputs, among them git-ignored files, absent paths, globs, listings and the environment. One byte in an ignored file rightly takes `at-stake` from 7 specs to 398, and `git status` shows nothing | freshness is asked of the recorded inputs. A throwaway check comes before any table is kept (NS-1038) |
| Items rest on a few files, so 10 ms | The adopter's come from a provider whose inputs cover 5,556 files | no limit is set until that check has run |
| Keep the current tables between runs, read by Rust | [Decided against on 29 December](../decisions/2026-12-29-rust-does-not-fill-current-state-tables.md), and on hold since the 23rd | it needs a decision that takes that one's place, and the check's result to rest on |
| 29 commands have readers of their own, and the number may only fall | That is what commands declare. 28 of 94 command files reach files, git, SQLite or processes, and 123 of the 201 modules under them | the rule is `[boundary.views]`, widened one command at a time |
| Six verbs | `run` and `sync` would each hold unlike things; `set` cannot change the adopter's items, which its provider keeps | `show` now, `list` next, the others when something needs them |

## In short

- **The queries are fast; the way to them is slow.** On the largest adopter's clone a lookup by key takes 10 µs. The quickest command that asks one takes 76 ms, and `hs show ID` 181 ms.
- **Two layers, and a test between them.** The *core* is six verbs that alone touch files, git, SQLite and processes, each with a time it must keep. *Userland* is every other command: it
  calls the core, and adds choice, order and words.
- **`show` and `set` become general.** `show` takes the name of anything, `set` changes a field of anything that has fields.

## What was measured

Medians of 7 runs on the largest adopter's clone (19,766 files, 6,125 items), 30 December.

| What | Time |
| --- | ---: |
| A lookup by key in `facts.db`, inside a process | 0.01 ms |
| Counting 118,000 rows | 0.1 ms |
| Grouping 118,000 rows | 7 ms |
| `sqlite3` started, one row read, ended | 7 ms |
| `hsr` started and ended | 4 ms |
| `hsr` asking whether each of 19,766 files is still there | 15 ms |
| `git status`, plain, and with git's own file watcher | 66 ms, 23 ms |
| `hsr kernel items` | 76 ms |
| `hs facts file_change --limit 5` (history only) | 76 ms |
| `hs show ID` | 181 ms |
| `hs facts item --where "id = …"` | 229 ms |
| `hs repo at-stake`, one file changed | 802 ms |

Two costs explain most of it. Bun and hs take 86 ms to start. What is so now (items, pins, files, which proofs stand) is read and parsed again for each question, into tables that are then
thrown away. A resident process alone does not mend the second: `assess` takes about 630 ms through the MCP server, which is resident.

## The inventory

From the registry, in which each command declares its mode, sources and acts:

| | Commands |
| --- | ---: |
| hs answers to | 66, of which help lists 53 |
| declared as plumbing | 18 |
| … of which read something with code of their own | 7 |
| that read something with code of their own, in all | 29 |
| that ask the database | 14 |
| that only show things | 27 |
| that do more than show | 39: 25 run a declared check, 21 write files, 6 ask GitHub, 6 make worktrees, 3 move branches, 1 stops processes |

So "plumbing" today says that a command's `--json` is stable. It does not say that the command is small or fast, or that others are made of it. `verify`, `repo` and `next` all carry the mark.

## The core

| Verb | Does | Today |
| --- | --- | --- |
| `show NAME` | one thing, whole, whatever kind it is | `show` (items only), `info`, `pins NAME`, `ratchets NAME`, `register show` |
| `list KIND --where …` | the things of a kind that fit; `--ids` for the next command; a named question too | `facts TABLE`, `facts report`, `register --where` |
| `add KIND "…"` | make one | `bug`, `feature`, `note`, `decide "…"`, `register add` |
| `set NAME field=value` | change one, in the file that holds it; shown first, written with `--apply` | `set` and `register set` (items only) |
| `run NAME` | run one declared thing, and keep what came of it | `run`, `pins run`, `proofs run`, `gate`, `measure` |
| `sync` | bring the tables up to date, or with a name fetch from outside | done unseen in each question; `facts refresh` |

`show` and `list` read, `add` and `set` write files that people own, `run` starts programs, `sync` writes only what can be made again. Nothing does two of these.

**What does not fit, and should not be made to.** `land`, `lane` and `release` move branches and make worktrees under locks, and must be undone whole when they fail. They are transactions of
their own. They use `run` and `list`, but they are not scripts over them.

**The names people type stay.** `hs bug "…"` is `add defect "…"`; `hs punchlist` is a `list` with an order. A name costs little once there is no reader behind it.

## Userland

| Kind | Commands | Becomes |
| --- | --- | --- |
| Lists with an order | `defects features punchlist kanban epics streams tidy baselines decisions` | a `list` and a layout: data, not code |
| Pages | `stats news attention context info readiness domains upkeep` | several `list`s asked together, then words |
| Advice | `next assess plan` | code, but over `list` alone |
| Judges | `verify check gate ratchets pins` | `run` what is due, then `list` how it stands |

## The rule, held by a test

1. **Only the core imports files, git, SQLite or processes.** A command that does so is on a list, and the list may only get shorter. It starts at the 29 above.
2. **The core keeps its time**, measured in CI and at a landing (NS-1037) on a made repository of the adopter's size:

   | Question | At most |
   | --- | ---: |
   | `show` or `list` of what a few files hold (items, pins, decisions) or of history | 10 ms |
   | the same of what the whole tree decides (files, which proofs stand, what a change reaches) | 40 ms |

   Microseconds are for a caller that stays: `hs kernel`, the MCP server, a script that asks many. Starting any process costs 3 ms or more.
3. **An answer is never old without saying so.** Before it answers, a question looks whether what it rests on has changed. For items that is the stamp of a few files. For the tree it is a look
   at every file, 15 to 25 ms, which is why there are two limits and not one.

The third is the hard part. The tables of what is so now must be kept between runs, for each worktree, and brought up to date by what changed. A wrong "nothing changed" would be a wrong
answer told quickly, so each kept table is compared with one made afresh, in the tests and on both repositories, before anything reads it.

## Order of work, and when to stop

| Step | Done when |
| --- | --- |
| 1. `show` takes the name of anything `info` knows (S-49) | `hs show` of a lane, a file, a decision or a sprint answers; an item prints as it does today |
| 2. Items, pins and files kept between runs, read natively, by the way of `at-stake` (NS-1038, S-49) | the same answer as today, in under 80 ms from 802 |
| 3. `list` and `show` read those tables | the limits above hold |
| 4. The list of commands that read for themselves, held by a test | it exists, and falls |
| 5. `set` for pins, sprints and decisions | one way to change each, and `register set` is one case of it. Begun 31 December (NS-1067): a sprint's goal. Decisions and pins wait: a decision's later edits are prose, and a pin has no name to call it by |
| 6. The lists with an order become data | each move takes away more code than it adds. Tried on 31 December with `tidy` and `baselines` (NS-1068), and stopped: the same pages, byte for byte, from 381 lines where there were 372. What the lists share is in `frame.ts` already, and what is left in each is its own words |

**Step 2 decides.** If kept tables cannot be shown to be right, or the time does not fall by most of itself, stop there: the verbs are still worth having, and the speed is not to be had this way.

## What the check answered (NS-1038, 2026-12-30)

**It can be done and be right, in 12 to 16 ms**, on a copy of the largest adopter's clone: 16,879 paths, on this Mac with a load of 10 to 17. A throwaway program in Rust kept, for every path the recorded
runs rest on, its device, inode, mode, size and two times to the nanosecond; for a glob, every folder below its start; for an absent path, that it is absent; and beside them the commit, the
environment and the worktree. To check is to ask for all of that again, eight threads at once.

| Tried | Said |
| --- | --- |
| nothing changed; all put back and looked at again; a link untouched | unchanged |
| an ignored file edited; `.env.test` created; a new file under a glob, and one two folders down; a file gone; a mode changed; what a link leads to edited | changed |
| an edit of the same size at once after the look; one with its time put back | changed |
| `CI=1`; another time zone; a branch made at the same commit; a commit of no file; another worktree | changed |
| refs packed; a file replaced by its equal | changed, and need not be: slower, never wrong |

Its first form missed a case, the file two folders down: it did not walk below a folder already on its list. That fault is the likely one, so the table above is the test a real one starts from.

What a real one must keep to:

- **What is younger than two seconds when it is looked at is not trusted**, or an edit within the clock's step could pass. The look comes before the reading, not after it.
- **The runs' own inputs are not all of it.** An answer rests on the register, the atlas, `.haystack`, the record of runs and the version of hs too, and those must be on the list.
- **Not tried**: a machine whose disk cache is cold, Linux, a network disk, and a clock set back.

**Later that day: [not built](../decisions/2026-12-30-no-tables-kept-between-calls.md), for nobody waits on it.** What stood here: So S-52 may keep tables for one question. This says when a kept answer is still good; it does not say that keeping it is worth it. What is left to show is the time of a whole answer, under 80 ms, and
[the decision of 29 December](../decisions/2026-12-29-rust-does-not-fill-current-state-tables.md) stands until a newer one replaces it.

## What the native half was missing (31 December)

The adopter's repository had never had a native answer. The front door hands over whatever has a setting it does not list, theirs had five, and the fixture that stood for them had one too, so parity
compared the TypeScript with itself (NS-1071). With that mended, and selectors picked natively (NS-1072), on their 6,311 items: `show` 170 → 71 ms, `register --where` 60 → 39, `sprint` 64 → 42.
A shape in the parity suite is now asked with nothing to hand over to. `hs list items` still goes to the TypeScript: it answers from tables, which the native half does not have.

## Against it

- **Two implementations of the core**, in TypeScript and Rust, until one goes. They are held together today by the same recorded questions; more verbs mean more of them.
- **General verbs say less.** `hs set X state=closed` does not teach that a closed item wants a reason. The checks stay with the kind of thing, not the verb.
- **`show` may meet one name twice**, a file and a lane both called `site`. It then lists both and asks for the kind, as `info` does.
- **This is mostly for programs.** A person gains the speed and two verbs. What makes hs worth opening in the morning is still the pages.
