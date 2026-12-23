# Silver first: one read path, a question language over gold, and layers the code enforces

Status: accepted (ruling, 2026-12-23): in part, as docs/decisions/2026-12-23-silver-is-the-reference.md says: silver first made right, then one report at a time, 2026-12-23. For an external architecture review. Nothing here is built unless it says so.

## The decision to review

Haystack (`hs`) is a command-line tool that reads a repository's own records (its register of work, its feature map with proofs, its ratchets, its
test and CI results) and answers questions about them. The owner's direction is:

1. **The silver database is where every fact is read.** It is rich, and its facts are linked to each other.
2. **Gold is named questions over silver**, with a small language to refine and combine them.
3. **Porcelain commands are scripts over gold.** They choose questions, order and words, and read nothing themselves.
4. **Plumbing commands are small, uniform and composable**, and may enter at any layer: a Unix command language for the database and files.
5. **The layers are parts with enforced directions**, not a convention.

This would reopen a standing decision. Today [everyday commands do not open the database](../decisions/2026-12-21-a-warehouse-of-facts.md) (point 3), and
[commands move to queries only where a query replaces code](../decisions/2026-12-22-questions-and-commands.md) (point 5).

## Terms

| Layer | Holds | May be lost? |
| --- | --- | --- |
| **Bronze** | What people wrote and what was observed: Markdown registers, the feature map, git, run receipts, the mirror of GitHub, a provider's output | No. It is the authority |
| **Silver** | Bronze, normalized into linked tables. Every row says where it came from and as of when | Yes: rebuilt from bronze |
| **Gold** | The answer to one named question over silver | Yes: recomputed or cached |

"Source of truth" needs care. This note takes it to mean **the only place anything above it reads a fact**. It does not mean the authority: if the database were
the authority, a branch could not carry its own register, a review could not show a change to it, and two lanes could not merge. Files keep that job.

## Where the code is today

Measured on 23 December 2026 at `90dcc5a1`. "Kyrie" is the largest adopter: 4,304 register items, 14,146 files checked out, 9,286 trunk commits.

**The database exists and pays for itself on history.** `facts.db` holds 17 tables of what happened (commits, changed files, receipts, landings, CI
runs, jobs and test results). 20 more tables describe what is so now (items, pins, specs, files, lanes) and are filled in memory for the question that names them.
On Kyrie, moving two reports from git to the database took them from 2.4 to 0.25 s and from 1.9 to 0.7 s.

**It is not the read path.** Of 68 commands, 33 declare tables that hold what they show, and 6 ask the database. Below them:

| | Modules that do it (of 202) |
| --- | ---: |
| read files | 74 |
| run git | 49 |
| parse the register themselves | 47 (23 are commands) |
| ask the database | 7 |

**The layer rule covers half the code.** An enforced boundary puts modules in `core`, `workflow` and `experience`, with imports pointing down only and no
violations. But it lists files by name: 104 of 203 modules are in it. The 99 others include all 78 files under `commands/`, and the database's own query modules.
It also says nothing of layers of *data*: a module in `core` may read any source.

**The facts link well where they exist, and some do not exist.** On Kyrie:

| Link | Today |
| --- | --- |
| pin → its spec's results in CI | 303 of 340 pins |
| CI run → trunk commit | 14 of 14 runs |
| item → commits that name it | 3,221 of 4,304 items |
| file → component | none: Kyrie declares no components |
| ratchets and their history | none: they come through its provider, and a read may not run a provider |
| pull requests | mirrored for one command, not a table |
| CI after 21 December | none: the mirror is refreshed by hand |

**The canonical question works, with a caveat.** The Kyrie lead's example was "specs over 5 s that have failed in the last three nightlies". A named report comes close:
files over 5 s that failed in at least three of the last 14 runs, and it lists 14. For exactly the last three nights the answer is none (two files failed on two of them), and asking that took 340 characters of hand-written SQL.
The answer is also two days old, for the reason in the last row above, and incomplete: in 6 of the 14 runs the job that failed published no test report.

**Speed does not rule it out.** Kyrie's items, pins, proofs, words and files were kept in a scratch file on disk (15 MB, 0.5 s to write). Opening it and asking three
questions of the kind `hs stats` asks took 2 to 4 ms. The hard cost is knowing that the file is current: checking about 1,000 source files took 11 to 12 ms in an earlier
test, and `git status` takes about 70. Commands already pay the second.

## Proposal

### 1. The parts, and what each may use

| Part | Does | May import | May touch |
| --- | --- | --- | --- |
| `sources` | Reads one kind of bronze each: register, feature map, git, receipts, CI mirror, provider | `base` | files, git |
| `collect` | Makes new bronze: runs tests, measures and providers; asks GitHub | `sources`, `base` | processes, network |
| `silver` | The schema, the loaders, freshness. The only writer of the database | `sources`, `base` | the database |
| `gold` | Named questions, the language, the cache of answers | `silver`, `base` | the database, read-only |
| `acts` | Changes bronze: edit an item, land a lane, tighten a ratchet | `gold`, `collect`, `sources`, `base` | files, git |
| `commands` | Parse words, call the parts above, print | `gold`, `acts`, `base` | the terminal |

Three rules carry most of the weight:

- **Nothing above `silver` reads bronze to answer a question.** `acts` read a file only in order to edit it.
- **An act never writes silver.** It changes bronze, and the next read sees that. So there is one way for a fact to get in.
- **A read never collects.** This [rule exists](../decisions/2026-12-16-reads-are-observations.md) and stays: silver says "not known" and names the command that would find out.

Enforcement: one folder for each part, so that a new file is in a part by where it is. The existing import check then holds the directions, a second check holds the "may touch" column
(only `sources` and `acts` may import the file and git helpers), and existing crossings become a number that may only fall.

### 2. Silver has two files

- **History**, shared by all worktrees of a clone: the `facts.db` of today. It only grows.
- **State**, one for each worktree: items, pins, proofs, ratchets, files, words. Each loader records a fingerprint of the sources it read, and a read
  reloads only the tables whose sources moved.

One shared file for both was [tried on paper and rejected](../decisions/2026-12-21-a-warehouse-of-facts.md) for a good reason: worktrees have different registers. Separate files answer it.

Every state table carries `as_of` and `basis` (read here, accepted by the last passing verify, or provisional). The
[kernel review](2026-12-22-haystack-kernel-review.md) asked that selection, acceptance and freshness be told apart; as columns, they reach every question without extra code.

### 3. The language: rich gold, tiny filter

The filter language exists: `state = open and pri <= P1`. It compiles to SQL and works on every table. It has no joins, sums or "for the last three runs". Three ways to go further:

| | For | Against |
| --- | --- | --- |
| **A. Every report is a table.** The filter works on a report's output as it does on a table | Almost no new language. Joins and streaks are written once, in SQL, by name | A new shape of question needs a new report |
| **B. A pipeline language** (`from … where … group … last 3`) | General, reads well | A language to design, document and teach; agents already write SQL |
| **C. SQL alone** | Nothing to build | Long, easy to get subtly wrong |

**Recommended: A, with C beneath it,** and B only if the same combination keeps being written by hand. The canonical question shows why. "Red for the last three nights" is hard as a filter and
easy as a column, so gold gets a relation `spec_streak` (workflow, file, current streak of failures, fastest and slowest time), and the question becomes:

```sh
hs ask spec_streak --where "workflow = nightly.yml and streak >= 3 and fastest > 5s"      # proposed
hs ask spec_streak --where "streak >= 3" --ids | hs ask pin --where "spec in -"            # which claims are at risk
```

### 4. Porcelain is a script over gold

A command that only shows things becomes data: titles, questions, columns, and what to say when there are no rows.

```toml
[view.morning]
show = [
  { title = "Red three nights running", ask = "spec_streak", where = "streak >= 3", columns = ["file", "streak", "slowest"] },
  { title = "Urgent and unproved",      ask = "item",        where = "state = open and pri <= P1 and proofs = 0" },
]
```

An adopter can then write its own porcelain, which is the strongest test of the design. Commands that weigh or advise (`next`) stay code, over the same questions.

### 5. Plumbing is a few verbs

`ask` (a table or a report), `load` (bring silver up to date), `collect` (run or fetch), `set` (change bronze), and `show` (rows to words). Each does one thing, takes ids on
standard input and gives ids or JSON lines out, and gives no advice. Today's plumbing has the ids and the JSON, but its verbs grew one command at a time.

### 6. Gold may be cached

The key is the question, its parameters, and the fingerprints of the tables it names. An answer from the cache is therefore the answer the database would give, and a warm process or the native reader may
serve it from memory. The cache is never a place to put a fact.

## Costs and risks

- **Everyday speed.** `hs stats` answers in 20 to 50 ms on Kyrie through a native Rust path. That path would read the state file through SQLite, or be a second implementation of silver. This is the largest unknown.
- **Two readers during the move.** Every table would be loaded and also parsed the old way, and compared, until they agree. The Rust reader was introduced like this.
- **The schema becomes a contract** between TypeScript, Rust, reports and adopters' own views. It needs versions and rules for change.
- **Failure widens.** Today a broken database spoils reports. After this it spoils everything, so rebuilding must be automatic and quick. The cost of a full rebuild on Kyrie is not measured.
- **Little of this makes Kyrie's inner loop faster.** Its fast check takes 3.9 s on our copy, 0.3 s of it the haystack part when run alone. The gain is one uniform way to ask, less code, and questions nobody can ask today.

## Order of work, and when to stop

| Step | Done when |
| --- | --- |
| 1. Prove what each command reads: record the tables it asks for, and compare with what it declares | a test holds it, and the count of commands with their own readers may only fall |
| 2. Folders for the parts, with both checks on | every module is in a part |
| 3. Fill the gaps: ratchets through a provider, pull requests as a table, a scheduled CI refresh, `spec_streak` | the canonical question is one line, and its answer is a day old at most |
| 4. The state file, with one reader on it: `hs register` | identical output on Kyrie and here, and no slower at the median |
| 5. `stats`, then the other commands that only show, as views | each move removes more code than it adds |

Steps 1 to 3 are worth doing whatever the review says. **Step 4 is the real decision.** If the state file cannot match today's speed with freshness included, stop there: keep the parts and the language, and let everyday
commands read `silver` through the same interface from memory.

## Questions for the reviewer

1. Is "the only read path, never the authority" the right reading of silver as the source of truth? What would break it?
2. Two files, history shared and state for each worktree: is there a simpler arrangement that still survives branches?
3. Should the native reader open the same SQLite file, or should silver be an interface with more than one store behind it?
4. Is option A enough of a language? Which real question would it fail first?
5. Are the six parts the right cut? `acts` may use nearly everything, which is where such rules usually rot.
6. Commands that weigh evidence (`next`, `verify`) do more than show. Are verdicts gold, or a part of their own?
7. What is missing from silver that would make it interesting? Candidates: who changed what, review comments, cost of each gate, and which agent session touched which item.
