# Haystack: a specification

What any implementation of hs must do, in numbered rules. Two exist, one in TypeScript and one in Rust, and they are held to the same answers.

Each rule names what holds it: a **case** of [the contract](../conformance/cases.json), which every implementation answers alike, or a **test**. A rule that nothing held would be a wish, so a test
refuses one here, and refuses a judged case that no rule speaks for (`scripts/specification.test.ts`). For learning hs, see [the tutorial](tutorial.md); for every flag, [the reference](haystack/commands.md). Where
this page and [the ontology](ontology.md) differ, the ontology is right and this is a fault.

## 0. Terms

```text
Repository  R        a tree of files under git, with one settings file, .haystack
Item        i        { id, what, kind, state, pri?, capability?, owner?, needs: {id}, … }, read from a register
State                open | active | held | closed
Capability  c        one thing the product does: a leaf of the map
Pin         p        { id, capability, claim, proofs: [Proof] }
Proof                Test(file, name) | Command(line)
Ratchet     r        { command, baseline b, order ≼ }       x ≼ b reads "x is no worse than b"
Boundary    B        { modules, allow, adopted: {import} }
Gate        g        a list of requirements, with a mode: collect | fail-fast
Outcome              fails < unknown < holds                 a total order
```

An **observation** is something seen at one state of the files: a test's ending, a number a command printed. A **verdict** is an outcome with its reasons, judged from files and observations.

## 1. Outcomes

- **1.1** The outcome of several verdicts is the worst of them: one that fails makes the whole fail, and with none failing, one unknown makes it unknown.
  [case: two rules fail at once] [case: a gate stops at its first failure] [case: nothing is wrong]
  [test: apps/haystack/src/outcome-laws.test.ts › the outcome of several verdicts is the worst of them, in whatever order they stand and however often]
  [test: apps/haystack/src/outcome-laws.test.ts › a gate that stops at the first that does not hold has that one's outcome, and only what holds exits 0]
- **1.2** What was not looked at is *unknown*. It is never *holds*, and never *fails*. [case: what counts a number fails] [case: what counts a number says none]
  [test: apps/haystack/src/pins.test.ts › a runner that leaves no report says nothing about the test: unknown (cause broke), never failed (NS-393)]
- **1.3** Nothing to check is not a pass. [test: apps/haystack/src/check-nothing.test.ts › with nothing to check, hs check says so, names what would give it something, and does not pass]
  [test: apps/haystack/src/less-is-no-better.test.ts › whatever is lost of a file, nothing that was wrong holds for it, or what stops hs names the file (NS-1144)]
- **1.4** A command exits 0 when it did what was asked, 1 when a check failed or it could not, and 2 when it was not a use of the command.
  [test: apps/haystack/src/commands/plumbing.test.ts › a failing check exits 1, a refused use exits 2, an unknown capability exits 1; each is a declared code]

## 2. The register

- **2.1** An id names one item. Two items with one id fail. [case: two items share an id]
- **2.2** Every source that is named must be there and hold a register, whatever the others hold. [case: the register's file is gone] [case: a register file holds no register]
  [case: a source that is not there stands beside one that is]
- **2.3** An empty register is a register. [case: a register table has no rows]
- **2.4** A register that could not be read is never answered as an empty one. [test: apps/haystack/src/unread.test.ts › a register that was not read is never answered as an empty one: next says what to run, readiness gives no number, and every page says it left it out (NS-797)]
- **2.5** *open* does not count what is held; a report says what is held beside it. [test: apps/haystack/src/one-word.test.ts › open is one number in every report, and what is held is said beside it, never in it (NS-816)]
- **2.6** A key of the settings that hs does not read is named, and changes no verdict. [case: a check has a key nobody reads]
  [test: apps/haystack/src/lint.test.ts › a key hs does not read is named with those it does; a baseline that is not a file is an error (NS-708)]
- **2.7** A line of a checklist is a *feature* unless a tag says another kind (`#defect`, or `#bug` for the same). Where the settings' kinds have no `feature`, it is a requirement, or else a defect.
  [test: apps/haystack/src/register-fidelity.test.ts › a checklist line is a feature unless a tag says another kind, and a written line reads back as asked (NS-1105)]
  [test: apps/haystack/src/register-fidelity.test.ts › where the settings' kinds have no feature, a checklist line is the nearest of them (NS-1105)]
- **2.8** Work that is done is not closed with a word for work that was refused. [test: apps/haystack/src/register.test.ts › work that is done is never closed with a word for work that was refused (NS-1112)]
- **2.9** A row that stands in no table (below a blank line, a line of text or a heading) fails with its line, and so does a merge conflict left standing; until it is mended no item is added.
  [test: apps/haystack/src/register-cut.test.ts › a blank line, a line of text or a heading in a table is a fault that names the first row lost and the line that did it]
  [test: apps/haystack/src/register-cut.test.ts › a conflict left standing is the one fault said, at its line]
  [test: apps/haystack/src/register-cut.test.ts › the register says it with its faults, and an item is not added until it is mended]

## 3. Pins

Let *declared(f, n)* be: file *f* is there and declares a test *n*, which is not skipped, to do, or expected to fail.

- **3.1** `hs verify` runs no test. A pin on Test(f, n) holds there only if *declared(f, n)*. [case: a pin's spec is gone] [case: a pin's test is renamed] [case: a pin's test is skipped]
- **3.2** `hs check` runs them. A claim holds when **every** test it names passed; one that was not looked at is neither held nor broken.
  [test: apps/haystack/src/check.test.ts › a promise holds when every test it names passed; one that was not looked at is neither held nor broken]
- **3.3** An observation counts for the files it was made on. A failure seen at other files does not fail a pin, and a pass seen at other files does not prove it.
  [test: apps/haystack/src/pins.test.ts › a failing run from an older revision does not fail the pin at HEAD]
  [test: apps/haystack/src/pins.test.ts › a passing run from an older revision is stale at HEAD: reference only, with a cause and a way forward]
- **3.4** A pass is taken again without a run only if everything the test read still says what it said. Which commit, lane or folder it ran in does not matter.
  [test: apps/haystack/src/proofs.test.ts › a spec that passed is proved while everything it read is as it was, and each way of reading is seen]
  [test: apps/haystack/src/proofs.test.ts › another lane with the same files has every one proved]
- **3.5** A pin that names a command must give one. [case: a pin has no command]
- **3.6** A promise written where hs is not told to look fails, and says so. [test: e2e/newcomer.e2e.test.ts › a promise tied to a test holds from the first minute, and is missed when the test goes (NS-1098)]
- **3.7** A test is named by its whole name, or by the end of it from a group's start: `till > two apples` is also `two apples`. Where several end so, each must hold.
  [test: apps/haystack/src/pins.test.ts › a test inside describe is found by its own name, as the run that proves it finds it (NS-1115)]

## 4. Ratchets

- **4.1** With reading *x* and baseline *b*, a ratchet holds exactly when *x ≼ b*. [case: a number is at its baseline] [case: a number is better than its baseline]
  [case: a number that may only fall rose] [case: a number that may only rise fell]
- **4.2** A ratchet that has never had a baseline holds, and is said to have none. One whose baseline was lost fails. [case: a number has no baseline yet]
  [test: apps/haystack/src/lost.test.ts › a committed ratchet baseline that is deleted is lost: it fails with the restore hint and --update refuses; adopt replaces it]
- **4.3** A ratchet must say in which file its baseline is kept. [case: a number keeps no baseline anywhere] [case: a number's baseline is written where its file is named]
- **4.4** A landing whose baselines are worse than the trunk's is refused, unless a person accepts it.
  [test: apps/haystack/src/land-safety.test.ts › a nonincreasing ratchet baseline that rises is refused] [test: apps/haystack/src/land-safety.test.ts › a deleted baseline is refused]

## 5. Boundaries

Let *V* be the imports that cross a line the boundary draws, and *A* those adopted when it was set.

- **5.1** A boundary holds only if *V ⊆ A*: a new crossing fails, however it is written and whatever else was mended. [case: the core imports the ui] [case: the core imports the ui's folder]
  [case: the core imports the ui by the name it compiles to]
- **5.2** A module that matches no file fails: a rule about nothing is a mistake. [case: a boundary's module matches no file]
- **5.3** Where a boundary says that every file has a module, a file in none fails. [case: every file is in a module] [case: a file is in no module, where each must be]
  [case: a folder is in no module, where each file must be]

## 6. Gates

- **6.1** A gate requires something. [case: a gate requires nothing]
- **6.2** A gate that collects judges every requirement. [case: a gate collects every failure] [case: a gate asks only what holds]
- **6.3** A fail-fast gate goes in the order written and stops at the first that does not hold. Each later one is *unknown*, blocked by it, and none of them is run.
  [case: a gate stops at its first failure] [test: apps/haystack/src/gate.test.ts › gate mode: fail-fast never runs what follows the first failure; collect runs all (NS-361)]
- **6.4** A requirement that names what is not there is *unknown*, so the gate does not pass. [case: a gate names a rule there is not] [case: a gate's rule names a capability that is not there]
- **6.5** A rule on the register is judged on the items. [case: a gate wants no open P1, and one is]

## 7. Landing

Let *T* be the trunk, *L* a list of lanes, and *T ⊕ L* the trunk with their commits put on it in order.

- **7.1** The gate is judged on *T ⊕ L*, in a folder aside, and the trunk becomes exactly the tree that was judged, or stays.
  [test: apps/haystack/src/land.test.ts › a clean batch of lanes is stacked, gated once and fast-forwarded onto trunk with a receipt]
  [test: apps/haystack/src/land.test.ts › NS-397: a landing never publishes a head its own gate rejects, and the receipt's judged revision is the published head]
- **7.2** If *T ⊕ L* fails, those that fail it are found and left out, and what lands is a set that was itself judged.
  [test: apps/haystack/src/land.test.ts › bisect finds every culprit in a batch and lands exactly the set it last gated]
- **7.3** If *T* fails by itself, no lane is blamed and nothing lands. [test: apps/haystack/src/landing-trunk-fails.accept.test.ts › no bisect, exit 1, nothing lands: main and origin are unchanged]
- **7.4** A lane that loosens a gate is refused until a person accepts it by name. [test: apps/haystack/src/land.test.ts › a lane that removes a requirement is refused without --accept-config, shown with its diff, and lands with it, recorded in the receipt]
- **7.5** A commit closes the items its subject begins with, and none that it only mentions.
  [test: apps/haystack/src/land.test.ts › NS-419: a stacked commit's leading ids close their items; mid-sentence mentions, closed and unknown ids do not]
- **7.6** A landing whose gate ran no command of the repository's own says that no test ran. [test: apps/haystack/src/land.test.ts › a landing whose gate runs nothing of the repository's own says that no test ran (NS-1110)]

## 8. Reading and writing

- **8.1** What only asks changes nothing, and runs none of the repository's commands. [test: apps/haystack/src/reads-dont-run.test.ts › hs stats, hs news and hs mission run no task: with nothing recorded, the ratchets target is not observed]
- **8.2** A dry run writes nothing, and shows the lines that would change. [test: apps/haystack/src/register-fidelity.test.ts › a dry run names the destination and shows the changed lines]
- **8.3** A write keeps every field it was given, or refuses whole. [test: apps/haystack/src/register-fidelity.test.ts › closing a checklist item with --reason is refused rather than reported as saved; without it the box changes]
- **8.4** `hs verify --pure` takes nothing from earlier runs and leaves nothing behind. [test: apps/haystack/src/state.test.ts › hs verify --pure reuses nothing and leaves nothing: no local state, no spool; a plain run keeps and declares it (NS-297)]
- **8.5** A process kept warm answers as a new one would: the same words, errors and exit code, and any change to the files is in the very next answer.
  [test: apps/haystack/src/stays.test.ts › it says what hs says alone: words, errors and exit code, from any folder of any working tree and by a link to it]
  [test: apps/haystack/src/stays.test.ts › a change is seen by the very next question: a line added, an edit of the same size with its time put back, a file taken away]
- **8.6** A `--json` answer that is one document has its envelope under `hs`, and an array is under `rows`.
  [test: apps/haystack/src/envelope.test.ts › the envelope goes in front of an answer's own keys, and an array becomes its rows, whichever way it is printed (NS-845)]
- **8.7** What `--compact` leaves out, it counts, by its place. [test: apps/haystack/src/compact.test.ts › a long list keeps its first five, one inside a list two, and what is left out is counted by its place (NS-1104)]
- **8.8** A question in words hs does not know is refused by name, with what there is. [test: apps/haystack/src/steps.test.ts › a step that is not there, or a field its table lacks, is refused with what there is]

## 9. What this does not promise

- **A pin deleted from the map is noticed only where the repository keeps a census** (`[register] census`): then a vanished id fails by name. Without one, a promise can be taken away in silence.
- **3.4 is as good as the record of what a test read.** What hs cannot see a test read (the network, the clock) is not in it.
- **Where a rule here names a test and not a case, only the TypeScript is held to it.** The Rust answers the everyday questions, and hands over the rest.
