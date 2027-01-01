# Changelog

Each release, newest first. `release.yml` writes these; a tag is never moved, so a fix is a new version.

## v0.9.3 (2027-01-01)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.9.3/install.sh | sh`

### Enhancements

- NS-960: What is behind a failure (NS-942) is said of the tests bun names in its output, and of a pin that names its…
- NS-1149: A language is configuration: a test adapter declares how to list the tests of a file, the disabled ones too…
- NS-1154: A provider gives evidence and not only claims: schema 2 carries observations with digests of what was read…
- NS-1168: bun run ready says which specs the change reaches and it did not run for time, by name, so that a landing's…

### Fixes

- NS-1133: Python names in a pin: a test_ function outside a class in a file that unittest runs passes hs verify and is…
- NS-1167: hs test --last runs the whole suite (4 min) where hs support test --last shows the last receipt: a flag that…

### Other

- NS-1136: hs sprint cycle --apply runs the whole suite again (4 min) minutes after the release passed it on the same…
- NS-1137: test/timings.json is of 24 December and lacks 86 of 351 test files, so the gate cannot spread them well over…
- NS-1145: An unknown verdict need not say its cause: judge() gives none where its observations have none, though the…

Commits since v0.9.2:

- 675822e9 S-61: the retro
- 2b0c92a8 Land NS-1137: close its register item
- b56d4c28 NS-1137: each of the 371 test files has its time kept, and the gate is no faster for it
- ec713e17 Baselines after py-names
- c8a3d514 Land NS-960 NS-1133: close their register items
- c515f40b NS-960: what is behind a failure is said of other runners' tests too
- 8864dd55 NS-1133: a Python test is found by the name that unittest prints
- fcd68be8 What hs is worth to an agent: a pilot of four runs, and three findings (NS-1169, NS-1170, NS-1171)
- c134a4bd Baselines after task-flags
- 0739a4a7 Land NS-1145 NS-1136 NS-1167: close their register items
- cc168167 NS-1145: what is unknown always says its cause
- 1380fc6a NS-1136: a sprint closes by one script, and the suite runs while the release is built
- 4547179b NS-1167: a flag a task does not get is refused, and hs NAME --last shows its last run
- 5f631b15 Baselines after any-tool
- db8cf40b Land NS-1154 NS-1149: close their register items
- 50f601fd NS-1154, NS-1149: a provider lists and runs the tests of a language hs does not know
- a14460ef Evidence of any tool: a provider gives tests (NS-1154, NS-1149)
- 483162c4 Baselines after left-out
- 757f6f5b Land NS-1168: close its register item
- 0b4f54a7 NS-1168: what a minute had no time for is named
- d1a85fa8 S-61 begins: evidence of any tool through one format, and the worth of hs measured

## v0.9.2 (2027-01-01)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.9.2/install.sh | sh`

### Enhancements

- NS-1099: hs help is chaotic because the commands are: three to look at one thing (show, info, context), two that sound…
- NS-1144: A verdict says how many things it was over. judge("pins", [], []) is holds, so a rule that looked at nothing…
- NS-1152: Every check has a breaker: a change under which it must fail, tried on throwaway copies as…
- NS-1161: Rust tests can be named by a promise: #[test] functions in src and tests are read, and cargo runs them. Today…
- NS-1165: The process that stays can be ended by a command, and is said once to whoever has it started, also where the…
- NS-1166: A release asks scripts/proofs-check.ts too, on a scratch copy, beside the soak: a proof that is reused is a…

### Fixes

- NS-1134: Output that a trial called the worst, with what to cut: hs verify --json is the 9.5 KB stream of events also…
- NS-1160: A bug filed while a landing gates stops it at the end, after the whole gate, for hs bug and the close write…
- NS-1162: A Severity column is half read: hs init says nothing of it, --pri P0 finds none, lint calls critical rows…
- NS-1163: Bare hs says 0 open where a list is there and cannot be read (a column Ref for the id): hs init says "not…
- NS-1164: Words that sent a stranger the wrong way: the [boundary.layers] allow example of the README fails; set…

Commits since v0.9.1:

- 9cce3198 S-60: the retro
- b9c6f427 Baselines after shorter
- a4489d6f Land NS-1099 NS-1134: close their register items
- 7e183243 A lane is not called help, and two older tests ask for the shorter hs help all
- 256a7668 The fixture's repositories have no git upkeep running while they are copied
- 0ae9cbd2 NS-1099, NS-1134: help is one line for each command, and what a trial called the worst output is cut
- dd85c469 Baselines after words
- e4d1dd88 Land NS-1164 NS-1165 NS-1160 NS-1162 NS-1163: close their register items
- acb540bc NS-1164: five lines that sent a stranger the wrong way
- d48dfa5e NS-1165: hs stay stop ends the process that stays, and that one was started is said once
- 283ef35d NS-1160: a row filed while a landing gates is kept over the register that lands
- d1e5ef78 NS-1162, NS-1163: a priority in words is a priority, and a list that cannot be read is named
- 75ac7287 Baselines after rust
- 83fb78da Land NS-1161: close its register item
- ef36698b NS-1161: a promise can name a Rust test
- 256a469b Baselines after breakers
- e48b62d2 Land NS-1166 NS-1152: close their register items
- 43d50279 NS-1166: a release asks whether what hs calls proved is true
- dfacd7c0 NS-1152: every kind of rule a gate can ask for has been seen to fail
- 4800d6f0 Baselines after over
- fa233c7b Land NS-1144: close its register item
- fd9c5e4b NS-1144: a verdict says how many things it is over
- 20dc8499 S-60 begins: what a verdict is over, and checks that were seen to fail

## v0.9.1 (2027-01-01)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.9.1/install.sh | sh`

### Enhancements

- NS-1095: The binaries of install.sh use the process that stays, as an hs that bun installed does: hs-ts is built from…
- NS-1135: A stranger tries each release before the sprint closes, in a repository unlike ours; what it finds leads the…
- NS-1140: Say in the documents what a fresh clone runs and where hs is second class: reads run nothing of the…
- NS-1150: A release asks whether a process that stays is ever wrong: scripts/soak.ts found faults no test had, and was…

### Fixes

- NS-1127: hs defect list files a defect called "list", where hs defects list was meant; so would hs bug list. One word…
- NS-1128: A landing that left a lane out exits 0: hs land sub div mod printed LEFT OUT: div, and hs landing run PARTLY…
- NS-1129: The culprit of a refused landing is given with whichever line of the output came first: for Python unittest a…
- NS-1130: hs init reads the state words of a table and not its kinds: with chore in the kind column the first hs check…
- NS-1131: In a table with no kind column hs feature files what hs then lists as a defect ("the list has no place for a…
- NS-1132: hs context FILE.py does not see which Python tests import the file, though the manual promises "the tests…
- NS-1139: A write that takes over 30 s loses its lock to the next writer though it is alive and at work: two wrote at…
- NS-1147: A gate that asks for pins alone passes over a promise that stands under no capability: only lint says that…
- NS-1148: A baseline that is not JSON (a merge conflict in it, a cut) stops hs verify and hs gate with "JSON Parse…
- NS-1151: land-lanes.ts lands nothing while CI on main is red, the lane that mends it too: linux-replace passed its…
- NS-1155: An item is closed as shown by a test that is not there: a lane whose commit says Shown-by…
- NS-1156: In a Rust repository whose Makefile has check, hs land lands a change whose tests fail: hs init writes the…
- NS-1157: A test switched off by an option, test("a", { skip: true }, …) or { todo: "later" } as node --test has it…
- NS-1158: A lane that is a clone does not take the user.name and user.email the repository has set for itself: its…
- NS-1159: hs land --dry-run says would land where hs land then refuses, for main has uncommitted changes (hs bug makes…

Commits since v0.9.0:

- 1e744b40 The audit asks last what runs the repository's commands
- 7fd19517 The release's audit asks as on a desk, also on GitHub's machine
- 10c8f916 Baselines after sixty
- 50f22ff6 hs starts with sixty modules again, and a release says which rule stopped it
- 3bb925f3 S-59: the retro
- 408c8598 The number of tests is the same on every machine, and a lane's test does not trip over a folder's random name
- 0f7b2534 S-59: the retro
- 813e09e4 Baselines after third
- eb409493 Land NS-1155 NS-1156 NS-1157 NS-1158 NS-1159: close their register items
- e872aa8e The update test takes a native hs only where it is as new as its source
- 5d6f8bb0 NS-1155, NS-1156, NS-1157, NS-1158, NS-1159: a close names a test that is there, and a landing says what it did not run
- bff406b6 What a third stranger met is filed
- b4cf21f2 Baselines after audit
- d27f38cc Land NS-1150 NS-1151: close their register items
- fce5188b hs update ends the process that stays whoever started it: under a running hs mcp it was taken for a part of that, and left
- 3a660e72 NS-1150: a release asks whether a process that stays is ever wrong, and whether we would see it
- acd7549f NS-1151: the lane that mends a red main lands, once CI holds for it on a branch of its own
- 791d2358 An audit a release can ask for: a process that stays under random changes, and a blind one that must be caught
- d76236ec What two reviews and a red main taught is filed
- ae0727bd Baselines after small-truths
- 676c4788 Land NS-1140: close its register item
- 90998033 NS-1140: the documents say which commands run what a clone declares, and what Windows lacks
- 3bcad26c The test of a release's own process replaces the program, as an update does: Linux lets nobody write to one that runs
- e500dfaf Baselines after asks-first
- ce644256 Land NS-1095: close its register item
- b05354c1 NS-1095: the native hs asks the process that stays before it answers or hands over
- 04afced5 Baselines after lost-words
- 7bb7d827 Land NS-1147 NS-1148: close their register items
- 7d638a6b NS-1147: a gate that asks for pins alone says unknown of a promise under no capability, with its line
- 49ff40a9 NS-1148: a baseline that is not JSON is named, with how to see what changed it and how to restore it
- 2b5e220c Two faults a test found, and test adapters, are filed
- 1333933b Baselines after plainly
- ec77a1d8 Land NS-1139 NS-1132 NS-1131 NS-1130 NS-1129 NS-1128 NS-1127: close their register items
- 5bfaaf55 The guides show who imports a file, as hs context now says
- 4f5702f7 The laws of outcomes are held over every sequence, and hs context says that it reads leads
- 32b6f30a NS-1139: a writer at work keeps its lock, and lets go only of its own
- 178c88fc NS-1132: hs context names who imports a file where no boundary covers it
- b145a05e Notes for those who update: exit codes, kinds, and whose failures are named
- d92d9e16 NS-1131: a list with no place for a kind keeps it as a tag
- f1b8d135 NS-1130: a kind of a repository's own is proposed by hs init, and unknown it is one fault
- 2c7460ed NS-1129: a refused landing names the failed test of any runner, and its error
- 17f11bb1 NS-1128: a landing that left a lane out exits 1
- b05dbf7a NS-1127: hs bug files no single word
- d0049792 The native program becomes the client; two reviews' finds are filed
- 3f1a687a S-59 is planned: what a second stranger met is mended

## v0.9.0 (2026-12-31)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.9.0/install.sh | sh`

### Enhancements

- NS-1101: What a landing refuses in its first seconds, and what bun run rules finds in a minute, is asked by one…
- NS-1102: The docs as a ladder, each written after the last and each run as it is written: a tutorial, getting started…
- NS-1104: A page or its JSON for an agent that pays for each token, by the option compact: no indentation, no empty…
- NS-1109: Our landings take one lane at a time: scripts/land-lanes.ts ran a gate of 230 to 330 s and a wait of some 4…

### Fixes

- NS-1098: In a repository just set up by hs init a promise tied to a test in docs/atlas.md is read by nothing: the test…
- NS-1103: hs init answers a newcomer with 20 lines of permissions_inferred and effects_why, before saying what it will…
- NS-1105: Every line of a checklist register is read as a defect, so a wish on a to-do list is one: hs defects and hs…
- NS-1106: A failed landing names the test that failed and not the error under it, though hs keeps it…
- NS-1110: A landing whose gate runs no test does not say so. Python with tests/test_one.py (unittest): hs init --apply…
- NS-1111: hs init finds no test command for Python unittest, though tests/test_*.py are there: the summary has no tests…
- NS-1112: Work that is done is closed with a word that means it was refused: with states = { closed = ["won't do"] }…
- NS-1113: The advice of hs lint on an unknown state breaks the settings where states is there already: it prints a…
- NS-1114: A unittest method is read as no test: a pin on tests/test_litres.py › test_two_coats (a method of a TestCase)…
- NS-1115: A test inside describe is "gone" by its own name, and hs check says in one report both "its test is gone" and…
- NS-1116: hs init --apply changes the Makefile unasked: "test:" becomes "test: haystack", and make test fails with…
- NS-1117: hs init says "every push .github/workflows/haystack.yml, which runs hs verify" and the workflow has only on…
- NS-1118: hs next keeps a failure that is no more: after a pin on a missing test failed hs check and was taken out…
- NS-1119: A backlog table with columns of its own is passed over in silence: docs/backlog.md with Key, Title, Status…
- NS-1120: hs init --register leaves out the atlas: no docs/atlas.md and no [atlas], so the two lines of Getting started…
- NS-1122: Lanes made at the same moment lose their record: hs lane add reads .git/haystack/lanes.json, makes a working…
- NS-1123: What stands below a blank line, a stray line or conflict markers in a register table is not read, and nothing…
- NS-1124: hs land with [land] publish = "push" lands on the local trunk, pushes nothing, says nothing of it and exits…
- NS-1125: On a trunk called master without [land] trunk the queue names the trunk HEAD: hs landing enqueue docs --apply…
- NS-1126: hs register --owner bob is taken and ignored: it prints every item, where no bob is. --where "owner=bo" gives…

### Other

- NS-1107: The receipts of landings here are 124 MB in 485 files (.git/haystack/landings, du -sh): some 256 KB each, so…
- NS-1108: The older pages say again what the five new ones say (tutorial, getting started, manual, reference…

Commits since v0.8.1:

- e626083d Baselines after whole
- 5c502018 Land NS-1124 NS-1126 NS-1125 NS-1123: close their register items
- 40b61aac NS-1124: hs land says that it does not push, where the settings ask for a push
- ff9a71d7 NS-1126: hs register --owner picks that person's items
- 0140cffa NS-1125: a trunk called master is called so by the queue, and can be pushed
- 9bb610b9 NS-1123: a row that no table holds is a fault with its line
- 6489f303 S-58 takes in the three P1s of the second trial
- 68dc0696 S-58: the retro, and a second trial's twelve finds are filed
- 43d35ce4 Baselines after initwide
- e925e253 Land NS-1107 NS-1106 NS-1120 NS-1119 NS-1117 NS-1116 NS-1111 NS-1118: close their register items
- bd79d32f The warning that no test ran reads what a receipt keeps
- 0ff397d0 NS-1107: a landing's receipt keeps what the gate saw once, and no indent
- 4e06c033 NS-1106: a refused landing says each failed test's error, and whether it failed here before
- 00ff7116 A Python lane that breaks its test is blamed for it, and main is not
- 5cb38757 hs init ends with one next step, and the notes on 0.8.2 say each change once
- 245ce398 NS-1120: init --register sets up the atlas as plain init does
- d1784ccd NS-1119: a list with its ids in a column by another name is named as not read
- c0879801 NS-1117: the workflow hs writes runs on pushes to the trunk too
- 5e6a641c NS-1116: a Makefile or justfile is changed only with --wire-test
- 3515d507 NS-1111: hs init finds Python tests, and says when nothing will run a test
- 43512cdd Pages with next to nothing on them say what is so
- eb2d6cd8 Help on a word ends in how to see yours, and a lane removed says what its branch still has
- 3214cfd9 NS-1118: hs next forgets a failure of a claim the map no longer makes
- d876e7b7 Baselines after names
- b0446ac1 Land NS-1110 NS-1122 NS-1115 NS-1114 NS-1112 NS-1113 NS-1105: close their register items
- f8f78a83 NS-1110: a landing that ran no test says so
- 6bc0c476 NS-1122: lanes made at the same moment are all on record
- 4687b79c NS-1115: a test inside describe is found by its own name
- fe4a19f6 NS-1114: a unittest TestCase holds a promise in Python
- 489cc4dd NS-1112: work that is done is not closed with a word for work that was refused
- e68deda1 NS-1113: the advice on an unknown state is a line that works
- fd50a6f9 NS-1105: a line of a checklist is a feature, unless a tag says its kind
- 010b8254 S-58 takes in what a stranger met, and a lane's lost record is filed
- 7819a0d3 Baselines after once
- 01b55567 Land NS-1109 NS-1108 NS-1102: close their register items
- 8d4c0b15 NS-1109: lanes given together land as one batch
- 774feb40 NS-1108: what the five pages say is said once
- a2f2a974 NS-1102: The specification: numbered rules, each with the case or test that holds it
- 0e604178 The reference is made for reading, and says what all commands share once
- b2ca0d52 A stranger's trial in Python, Node and Ruby: twelve finds are filed
- 0ccdcb39 S-58: the day's finds are filed
- 37a2e590 Baselines after manual
- 87836223 The manual, run as a test: each everyday thing, and what to type for it
- 15e724fe One word to look at a thing: hs show
- a9a608db Baselines after started
- e4b51e03 Getting started, run as a test: from a list and a test to a change that landed
- 0fb01d48 A first hour is told what it needs: the list that was not read, the tests that are run, the first step
- db1982ac Baselines after compact
- 97442fcb Land NS-1104: close its register item
- 186dca16 The twins test no longer turns on which check ended first
- 5859c5d6 NS-1104: --compact is --json for a reader who pays by the word
- c93a747d The front page says what matters and stops, and every hint uses the word the help teaches
- cebf63b7 Baselines after ready
- 4026a299 Land NS-1101: close its register item
- 68282325 NS-1101: bun run ready says in a minute whether a lane is fit to land
- c5f18bf0 Baselines after first-promise
- d7838841 Land NS-1098 NS-1103: close their register items
- 1db6adc7 hs init prints once where it printed four times
- 5d1dd216 A sprint's goal is the repository's own sentence, and hs explains no word of it
- 0a242db5 The tutorial, run as a test: from an empty folder to a kept promise
- f0b4ce25 NS-1098 NS-1103: in a repository just set up, a promise is read from the first minute
- f18dff8e S-58: the goal in words that both hs print alike
- 9c956b96 S-58 begins: ten minutes to a kept promise, one word for each act

## v0.8.1 (2026-12-31)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.8.1/install.sh | sh`

### Enhancements

- NS-1084: hs info NAME finds a ruling a provider gives, with its state and what replaced it: hs info DR-676 finds…
- NS-1086: An installed hs uses the process that stays without being asked to, once it has been used for some days with…
- NS-1096: A clean check counts once it has been seen to fail: a soak is run `--blind` too.

### Fixes

- NS-1091: With HAYSTACK_STAYS=1 a process whose hs has changed goes on answering with the old code: it is known by the…
- NS-1092: With HAYSTACK_STAYS=1 hs next on Kyrie's clone says the plan command failed, and ranks without the plan…
- NS-1093: hs in a working tree that shows what another tree read says so the first time and not when it is asked again…
- NS-1094: hs register show NOPE-1 --json prints the word undefined where a reader expects JSON or nothing; the native…

### Other

- NS-1087: The process that stays holds 440 MB after a round of questions on the adopter's clone (31 December, 6,311…

Commits since v0.8.0:

- 6e7811e3 Baselines after rulings
- 56780da0 Land NS-1084: close its register item
- 2293b96b NS-1084: hs info opens a ruling that is a heading of a document
- b919aa4f S-57: the retro, and what the soak found
- f5e87979 Baselines after on-by-default
- 4dfe4085 Land NS-1086: close its register item
- 757cd0e2 NS-1086: an hs that bun installed has the process that stays without being asked to
- ad818fae Baselines after brief
- 0c3bc557 Land NS-1094 NS-1092 NS-1093 NS-1091: close their register items
- d0fe2175 scripts/soak.ts: is a process that stays ever wrong?
- 41db9a18 NS-1094: of an item that is not there --json prints nothing, and not the word undefined
- 29039901 NS-1092 NS-1093: what the process leaves to the asker is never answered, and a kept page keeps its caveat
- 1e8abd05 NS-1091: a process that stays ends when the hs it was started from has changed
- 5cd58381 The brief of a path is asked over the places that name the path, and by the index of its commits
- 326ff923 S-57 takes a find of the soak
- f8ed5fc9 S-57 begins: the process that stays, on without asking, once a soak trusts it

## v0.8.0 (2026-12-31)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.8.0/install.sh | sh`

### Enhancements

- NS-1066: The adopter's whole suite and its browser specs, asked for on a branch, end when their longest share ends: 23…
- NS-1076: A process that stays answers hs's reading commands for every working tree of one user, looking at the disk…
- NS-1077: The hs that bun install --global gives asks that process through a small client and does the work itself…
- NS-1078: hs context, info and repo at-stake keep their tables in the process that stays: under 100 ms on the adopter's…
- NS-1079: hs help is one screen that says what you can ask and do and what to type; it is 328 lines, so nobody sees…
- NS-1080: A page of a builder's day in the adopter's repository: each thing they do now by a script or a search, beside…
- NS-1083: hs readiness and hs stats give a clear signal: first whether main and its last checks are red or green, what…

### Fixes

- NS-1075: A landing refused by a failed test keeps the test's name and not what it expected and got: test/twins.test.ts…
- NS-1082: In a worktree just made hs knows no item of a provider until the whole of hs verify has run, though the tree…
- NS-1088: hs ratchets answers that none is declared, in a repository whose provider holds 1,517 numbers that hs verify…
- NS-1090: On Kyrie's main of 31 December (8,900 items, 2,491 of them named area/what-it-does) hs defects, list, info…

Commits since v0.7.10:

- 19f8dd2c S-56: the retro
- 6607c8b0 Baselines after manyids
- 9651f962 Land NS-1090 NS-1075 NS-1088 NS-1066: close their register items
- 0c068961 NS-1090: thousands of ids of an adopter's own spelling cost no more than the texts they are looked for in
- 193d9f00 NS-1075: a refused landing says what the failed test expected and got
- 6ea97e93 NS-1088: said from the one place that prints a receipt
- a9ab1262 NS-1066: the draft that deals Kyrie's long shares is sent, as their pull request 109
- 008edcbe NS-1088: hs ratchets, where none is declared, says what numbers the repository holds of its own
- c19a3bf2 S-56 takes three finds, and what 0.8.0 answers differently
- 9f12fe40 Baselines after quicker
- e3742fbf Land NS-1078: close its register item
- 171c8f21 NS-1078: a process that stays walks no folder twice, and reads again only what changed
- e367bb3b Land NS-1080: close its register item
- 4cd6a650 NS-1080: a page of a builder's day in Kyrie: what is typed today, what hs answers, the time of both, and where hs is no use
- 63a75ecc Two finds of a builder's day are filed (NS-1088, NS-1089)
- 4af41c20 Baselines after signal
- fea974bd Land NS-1083: close its register item
- fc3a9eb4 NS-1083: hs and hs readiness say first whether main is red or green, and what stands before the milestone in hand
- 180c43fb Baselines after answers
- bc514148 Land NS-1077 NS-1076: close their register items
- ba41b578 NS-1077: bin/hs asks the process that stays before it loads anything, and its launcher starts no program to find its own folder
- b667bc32 NS-1076: a process that stays answers hs's reading commands, and looks at the disk before each answer
- c7e9a7b0 What the process that stays has left to do is filed (NS-1086, NS-1087)
- 957864a2 Baselines after stays
- 57c6c759 Land NS-1082: close its register item
- c54bc9c2 NS-1082: a working tree that has read nothing itself answers from what another tree of the clone accepted
- 02b414c6 Baselines after help-one-screen
- 12897949 Land NS-1079: close its register item
- 69b35fa8 NS-1079: hs help is one screen of what you may want and what to type; hs help all is every command
- 431d83d7 What Kyrie wrote down about hs is filed: a new worktree knows nothing (NS-1082), a clear signal (NS-1083), rulings and held numbers
- 02cf4ac9 Open S-56: a process that stays to answer, and a product that can be seen; the marathon's retro

## v0.7.10 (2026-12-31)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.10/install.sh | sh`

### Enhancements

- NS-1067: hs set changes a field of whatever has fields to change, by its name, and not of items alone: first a…

### Fixes

- NS-1069: The installed hs answers hs register show ID in its native kernel and hands hs show ID, the same question by…
- NS-1071: The installed hs answers nothing natively on the adopter's repository: .haystack settings it does not list…
- NS-1073: One setting the native kernel does not list turns every native answer off, unseen: 29 that hs knows were in…

### Other

- NS-1068: Two list reports are drawn from a description of the list and not by code of their own, as a trial: kept only…
- NS-1070: A question that shows whole items reads every path and every other item out of every item's text: 47 ms of…
- NS-1072: hs register --where is always handed to the TypeScript, though the native kernel reads the same selectors for…

Commits since v0.7.9:

- ee3266ab S-55: the retro
- b202db74 Land NS-1073: close its register item
- 8b259b45 NS-1073: every setting hs knows is read natively, or handed over on purpose
- 2d375d39 File NS-1073 and NS-1074: a setting in no list turns the native answers off
- cd808a76 Land NS-1072: close its register item
- d684ed19 NS-1072: hs register --where is answered natively
- 48d605d1 File NS-1072: a selector on the register is always the TypeScript's; what 0.7.10 changes
- 5bb19cf0 Land NS-1071: close its register item
- da4e855a NS-1071: a repository with a provider is answered natively, as it was meant to be
- fe72930c File NS-1071: the adopter's repository is never answered natively
- 9a0e98bd Baselines after cheap-scans
- 2acf0320 Land NS-1070: close its register item
- e4f233d8 NS-1070: what is read out of every item's text is found by less work
- 8c391617 File NS-1070: whole items are read out of every text
- 22ff65cd Land NS-1069: close its register item
- faa1c63d NS-1069: hs show ID is answered natively, as hs register show ID is
- 34222a6b File NS-1069: the general verbs are the slow way; NS-1068 tried, and lists stay as they are
- 7fe929b9 Baselines after set-anything
- 770b0ab3 Land NS-1067: close its register item
- 8fad20bb NS-1067: hs set changes a sprint's goal, and hs reads it
- 9d007bdd S-55 takes in our own architecture: set for more than items, lists from their description (NS-1067, NS-1068)
- a117ae22 Open S-55: a draft that deals the adopter's long runs evenly (NS-1066)

## v0.7.9 (2026-12-31)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.9/install.sh | sh`

### Enhancements

- NS-1063: For the adopter's last commits, say which specs hs check --changed would run beside their own test:changed…
- NS-1064: A commit of documents alone waits for the whole suite twice, one after the other: hs ratchets --update ran it…

### Fixes

- NS-1065: hs list items --where "state = 'open'" says "no rows" where 9 items are open: a value in single quotes, as…

Commits since v0.7.8:

- a6bc6393 S-54: the retro
- e5140db0 Baselines after quoted-values
- f811d52e Land NS-1065: close its register item
- 438a9942 NS-1065: a value in single quotes is the value, not the quotes
- bfc5ff6e File NS-1065: a value in single quotes matches nothing, unsaid; in S-54
- a4a11a16 Baselines after push-docs
- d0165816 Land NS-1064: close its register item
- 0c08670c NS-1064: a commit of documents is judged here and on CI at the same time
- fa4ea236 Open S-54: the waits that are left overlap; no tables are kept between calls

## v0.7.8 (2026-12-31)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.8/install.sh | sh`

### Enhancements

- NS-1054: A failing hs verify on the largest adopter spends some 0.4 s of its 1 s in git log -3 over the failed specs…
- NS-1062: A red CI says what the failed test expected and got: on 30 December it kept only the name (hs check and a…

Commits since v0.7.7:

- f12b6410 S-53: the retro
- 736cbf51 Baselines after spec-commits-kept
- f7b94bfd Land NS-1054: close its register item
- fb972b11 NS-1054: the commits behind a failed test are asked of git once for each revision
- 82a4f5d1 Baselines after red-says-why
- cbab9485 Land NS-1062: close its register item
- 13a9087e NS-1062: a red CI says what the failed test expected and got, and a spec is repeated on Linux by name
- db90ac49 Open S-53: a failure is told at once and whole

## v0.7.7 (2026-12-31)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.7/install.sh | sh`

### Enhancements

- NS-1053: The draft that takes Kyrie from hs 0.3.20 to the newest release is made again for 0.7.5: the pinned commit…
- NS-1057: A landing waits for the local gate and then for CI on the very commit it made: 7 min 10 s for NS-1056 (30…
- NS-1058: The first hs verify in a fresh worktree reads every input whole to digest it: on Kyrie 282 MB in some 7,300…

### Fixes

- NS-1059: Of a flag given twice only the last value is read, and nothing says so: hs list items --where "state = open"…
- NS-1060: hs verify takes 20 s to say that a provider printed no manifest: on Kyrie's clone with command = "echo {" it…
- NS-1061: On Linux a file edited in the first moment of a run is not named as changed while it ran, for a file's time…

Commits since v0.7.6:

- 2a593174 S-52: the retro
- b64114ad Baselines after overlap-waits
- f9434823 Land NS-1057: close its register item
- 7ad14209 NS-1057: the next lane is checked while CI judges the last one
- cb418858 Land NS-1053: close its register item
- 5f53b8e5 NS-1053: the draft for 0.6.0 stays, and says what replaced it
- 2308906c NS-1053: Kyrie's shadow job without the paintings, a draft for after the upgrade
- 610d85d5 NS-1053: the upgrade was sent as pull request 107, and runs on Linux
- f9bcb963 NS-1053: the draft that takes Kyrie to the newest hs is made again, for 0.7.6
- 8b1d863d Baselines after one-flag-once
- 4c79dac4 Land NS-1059: close its register item
- 6ed8d375 NS-1059: a flag given twice is not dropped in silence
- fa95c23a NS-1061: a run starts by the clock that stamps files, not 10 ms early
- 5053cbcf Baselines after NS-1061: 2290 tests
- 08fc9ba7 Land NS-1061: close its register item
- 7e054e3c NS-1061: a file edited as a run starts is named, on Linux too
- 3bf798fb Land NS-1058: close its register item
- 63a2be4b NS-1058: a fresh worktree takes the digest of an unchanged file from git's name for it
- f713d81f File NS-1061: an edit as a run starts is missed on Linux; in S-52, for it turns main red
- 937d771f Baselines after NS-1060: 2285 tests
- a1ef9d02 Land NS-1060: close its register item
- e90215d5 NS-1060: a provider that breaks is said at once
- bce6332e Open S-52: Kyrie's day

## v0.7.6 (2026-12-31)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.6/install.sh | sh`

### Enhancements

- NS-1047: The twenty slowest test files hold 42 % of the suite's 1,571 s, most of them tests of landing and adopting…
- NS-1052: What every command must keep to is asked in one quick run: some twenty spec files ask something of every…
- NS-1055: The suite waits on the machine starting processes, not on its cores: the whole suite keeps 5.5 of 12 cores…

### Fixes

- NS-1056: A provider's input that is named under node_modules is passed over in silence, so hs verify keeps an old…

Commits since v0.7.5:

- 62b8f780 S-51: the retro
- 4cfb4430 Land NS-1055: close its register item
- 5de5100d NS-1055: what starts the suite's processes is counted, and the one outlier is cut
- a5c6c2c2 File NS-1057: the two waits of a landing overlap; NS-1055 in S-51
- 3b12ec15 Baselines after NS-1056: 2284 tests
- 834fe6dd Land NS-1056: close its register item
- e0444abc NS-1056: an input named under node_modules is an input
- 6c3649df File NS-1056: an input named under node_modules is passed over
- 607688aa Baselines after NS-1052: 2283 tests
- 7f548299 Land NS-1052: close its register item
- 310935e8 NS-1052: bun run rules asks every rule of a command in one run
- 1ba2b7c8 Land NS-1047: close its register item
- 3f7ae1eb NS-1047: a question asked of an unchanged repository is asked once
- b2753389 File NS-1054 and NS-1055: what a failing verify and the suite wait on
- 87d83009 Open S-51: a shorter wait

## v0.7.5 (2026-12-30)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.5/install.sh | sh`

### Enhancements

- NS-1044: hs list KIND --where S asks for the things of any kind, as hs facts TABLE does today, with --ids out and ids…
- NS-1046: What a command file may import is held by [boundary.views], widened one command at a time to those that only…
- NS-1049: Kyrie's push runs first the small specs the change can reach, chosen from all of them and not from the…

### Fixes

- NS-1050: hs calls a test new that CI has seen fail before: hs facts refresh github keeps failed tests only from JUnit…
- NS-1051: hs provider check says "the provider is ready" of one that reads a file it does not declare: Kyrie native…

Commits since v0.7.4:

- 43d0fc25 S-50: the retro
- c8d2100e Baselines after NS-1044: 2282 tests
- fc37d1fb Land NS-1044: close its register item
- 31524104 NS-1044: hs list asks for the things of any kind
- e89a40d0 Baselines after NS-1051: 2278 tests
- c2bc4a16 Land NS-1051: close its register item
- 854b892f NS-1051: provider check names each file a provider reads and does not declare
- c1532b0e Land NS-1049: close its register item
- d6e74619 NS-1049: what came of the tries at Kyrie's push
- 5e12a134 Baselines after NS-1046: 2276 tests
- 941d9eab Land NS-1046: close its register item
- ad20a134 NS-1046: the command files that reach files, git, SQLite or processes themselves are named, and only ever fewer
- aa5a1403 Baselines after NS-1050: 2274 tests
- 196b8d51 Land NS-1050: close its register item
- 5daca102 NS-1050: the failed tests of a CI run without a report are read from its log
- d4f84db1 File NS-1050 and NS-1051, met on the largest adopter, into S-50
- df780883 Kyrie's push: what would have warned of CI's reds, and each file read once (NS-1049)
- 74733c85 Open S-50: Kyrie's push first, then one way to list

## v0.7.4 (2026-12-30)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.4/install.sh | sh`

### Enhancements

- NS-1037: A landing times the commands hsr answers, as CI does (scripts/speed.ts): NS-1030 made hs lint hand over to…
- NS-1038: A throwaway program answers whether any recorded input of the largest adopter's 407 specs has changed (files…
- NS-1041: A change is tested whole once before it is on main: the lane's suite runs on the tree that will land, its…
- NS-1042: hs show NAME takes the name of anything hs info knows, a file, a lane, a landing, a sprint, a decision, a…

### Fixes

- NS-1036: hs check says 'no earlier failure of it is on record' of a test that failed there an hour before: a failure…
- NS-1039: One SQL query takes 117 of the 328 ms of hs context OR-13407 on Kyrie's clone (30 December, the query that…
- NS-1040: hs lint (pin-test-name) suggests a test's name with its %s placeholder where describe.each or test.each makes…
- NS-1043: hs repo at-stake looks at what every recorded run read twice in one question: assess asks through endings and…
- NS-1048: hs show S-49 says "hs: no item S-49" and exits 1, though hs show sprint S-49 and hs info S-49 answer…

Commits since v0.7.3:

- 320ab5b2 Baselines after NS-1048: 2270 tests
- 524173fe Land NS-1048: close its register item
- 1a5d991e NS-1048: hs show S-49 is the sprint of that name
- 633c12c1 S-49: the retro, and NS-1048 filed
- fcfc4e0e Baselines after NS-1037: 2269 tests
- 244f8cea Land NS-1037 NS-1038 NS-1040: close their register items
- 6cda6adf NS-1038: whether a recorded input has changed can be told in 12 to 16 ms, and was right in every case tried
- e2ad0e37 NS-1040: a pin may name a test of describe.each by its %s name, as lint gives it
- 5b7f27a1 NS-1037: a landing times the commands hsr answers, as CI does
- fe5a547f Land NS-1041: close its register item
- 37064e82 NS-1041: a change is tested whole once before it is on main: the landing takes its dry run's pass
- d842ff0d Baselines after NS-1042: 2267 tests
- 0f458fc9 Land NS-1042: close its register item
- 5cd2cfd7 NS-1042: hs show takes the name of anything hs has a name for
- 9d92b4bd Baselines after NS-1043: 2266 tests
- 53aaff65 Land NS-1043: close its register item
- 9469b55c NS-1043: hs repo at-stake and hs assess look once at what the recorded runs read
- 28740f75 Plan S-49 to S-52, and core verbs cut down after a review; file NS-1041 to 1047
- 6a795ec4 Baselines after NS-1036: 2265 tests
- 4501a35d Land NS-1036: close its register item
- 0c076f72 NS-1036: a test that hs check saw fail has failed before, whoever names it
- 93903d00 Open S-49: what was seen fail is kept, and one question ten times faster

## v0.7.3 (2026-12-30)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.3/install.sh | sh`

### Enhancements

- NS-1032: hs check --changed says which of its reds were there before the change. With a comment added to one file of…

### Fixes

- NS-1030: A promise whose named test is not there is said to hold where a provider vouches for it. Of the largest…
- NS-1033: hs calls a test missing that is there, where a promise names it by the end of its full name. The largest…
- NS-1034: main is red since NS-1030 (runs 52812678070 and 52812685381): native lint hands over wherever a provider is…

### Friction

- NS-1031: hs check is 63 lines on the largest adopter's clone (--changed --within 60, one file edited, 2026-12-30), and…

Commits since v0.7.2:

- f76a4660 S-48: the retro
- 0d3b3c29 Land NS-1033: close its register item
- 47e0e64f NS-1033: a pin may name a test by the end of its full name, as an adopter's own runner does
- 5450f3cf Baselines after NS-1032: 2264 tests
- c86d3a0c Land NS-1032: close its register item
- e0a1c077 The test of moved commands says what the two wrote, where it differs (NS-1035)
- 6550c9da NS-1032: hs check --changed says which reds were there before the change
- 0ebd857d File NS-1035: two forms of one command once wrote different things to stderr
- 9e4c8c1e Baselines after NS-1031: 2259 tests
- ccacc960 Land NS-1031: close its register item
- 3ae91b82 NS-1031: hs check is one page, and a name that no test has is told apart from a test that failed
- 208aa52b Baselines after NS-1034: 2258 tests
- f611c717 Land NS-1034: close its register item
- 31931d2e NS-1034: native lint looks for a provider's wrong names itself, and hands nothing over for them
- 3c6691f1 File NS-1033 and NS-1034, both of S-48's own making
- 1a42d4e8 Baselines after NS-1030: 2257 tests
- 1c3c29b9 Land NS-1030: close its register item
- 906e819e NS-1030: hs lint names the vouched proofs whose test is not there, and the test to name
- f6cfd1aa Close S-47 and open S-48: a red about your change, and a promise that names a test

## v0.7.2 (2026-12-30)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.2/install.sh | sh`

### Enhancements

- NS-1027: A page that tells somebody to run the specs a change reaches says what that costs, and names a run that fits.…

### Fixes

- NS-1025: scripts/cold-trial.sh cannot fail: at the release of v0.7.1 (2026-12-30) the install answered 404, each of…
- NS-1026: A release is public before its files are there: release.yml makes it with gh release create and then uploads…

### Friction

- NS-1028: hs repo at-stake on a clone where no spec was ever recorded says two things that do not go together: 472…
- NS-1029: hs attention says 'nothing needs you' in its heading, and its first line is 'next: re-run gate verify: stale…

Commits since v0.7.1:

- c735f0f2 S-47: the retro
- 038319e2 Land NS-1028: close its register item
- 39bcbcb4 NS-1028: hs repo at-stake does not say of one file what is so of all, where no spec is on record
- 063a13f0 Baselines after NS-1029: 2256 tests
- 546dc3d5 Land NS-1029: close its register item
- 0800e30f NS-1029: hs attention says a check grown old once, and its heading knows of a step that is next
- 31ddce66 Baselines after NS-1027: 2255 tests
- 6dea8297 Land NS-1027: close its register item
- 66847d89 NS-1027: a page that says to run specs says what that takes, and names a run that fits a minute
- 5dca9c91 Baselines after NS-1025: 2252 tests
- d40e3fda Land NS-1025: close its register item
- 44f0d770 NS-1025: the trial of a release fails when a step of it does, and stops where nothing was installed
- d1342b95 Baselines after NS-1026: 2250 tests
- 7790cbdb Land NS-1026: close its register item
- dfe8db3d NS-1026: a release is a draft until every file is there, and only then public
- c609810d Close S-46 and open S-47: a first hour that works, and says what it costs
- 5eab8d7c File NS-1025 to NS-1029: a release that is whole, and a first hour that says its cost

## v0.7.1 (2026-12-30)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.1/install.sh | sh`

### Fixes

- NS-1017: The pin table says a claim's verdict on every proof's row: with one proof failed and one passed, hs facts pin…
- NS-1018: A selector compares unlike things alike, and memory and SQL differ. at > 2026-12-01 holds of 17:00 that same…
- NS-1024: hs lane adopt names a lane that is not there: with ../needlestack.lanes/same-files already the lane…

### Friction

- NS-1023: A check that fails while files were edited under it does not say so. The largest adopter's handover of 30…

### Other

- NS-1022: hs context ITEM takes 0.40 s on the largest adopter's clone where the goal is 0.3 s (median of nine on a…

Commits since v0.7.0:

- 435a1840 S-46: the retro
- ea1fb23a Baselines after NS-1022: 2247 tests
- 8621fcc7 Land NS-1022: close its register item
- 4bfb888b NS-1022: a question is given the columns it names, and papers are read while git walks the files
- 61d10cfe Baselines after NS-1024: 2244 tests
- 06311e92 Land NS-1024: close its register item
- aff4e601 NS-1024: hs lane adopt gives a lane its item, and a refusal names the lane that is there
- 1104236b Baselines after NS-1018: 2243 tests
- 6975ec65 Land NS-1018: close its register item
- 1366d310 NS-1018: a selector compares like with like, and says the same in memory, in SQL and in Rust
- ff0ef786 Baselines after NS-1017: 2241 tests
- a124915b Land NS-1017: close its register item
- 432ad777 NS-1017: a row of the pin table says how its own proof stands, and a claim is the least of its rows
- f10caa49 Baselines after NS-1023: 2240 tests
- fd674073 Land NS-1023: close its register item
- a4238108 NS-1023: a check that failed while files were edited under it names them, and says to run it again
- 3e638ce8 Close S-45 and open S-46: a red says when it may not be one
- 6d21c41f File NS-1023 and NS-1024

## v0.7.0 (2026-12-30)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.7.0/install.sh | sh`

### Enhancements

- NS-1013: hs names the commit of a stack that turned a test red by running it: at the tip, at the base, then by halves…
- NS-1016: What the owner answers to the list of commands hardly used is done in one release that may break words: ten…

### Fixes

- NS-988: a stacked lane that hs lane onto has moved shows only its own commits as ahead of the trunk, and not those of…
- NS-1007: the same question about pins says held_by 'name' on one read and 'run' on the next when two runs of it are…
- NS-1014: hs assess lists a changed file as one that no promise's proof imports though a spec that proves one is…
- NS-1019: Checkouts hs makes share the cache tools keep in node_modules/.cache: linkDependencies links the entry, so a…
- NS-1020: hs assess says a provider's proof is from another revision when it is from this one: the provider ran beside…

### Other

- NS-901: `hs validate WHAT` and `hs check WHAT` do one job: both run the proofs of the pins about an item, a…
- NS-961: What has changed since a base is worked out twice: changesSince in ci.ts (git diff against the working tree…
- NS-1021: The two everyday questions over 0.3 s on the largest adopter's clone: hs repo at-stake (median 0.47 s of…

Commits since v0.6.1:

- a0abe498 S-45: the retro
- c5503bcc Baselines after NS-1021: 2236 tests
- 932ee907 Land NS-1021: close its register item
- 0389b7d9 NS-1021: the everyday questions ask git, the register and the providers' results once
- 37ec4f23 File NS-1022: what is left of hs context's time
- fe64cb84 Baselines after NS-1020: 2232 tests
- 233cfce8 Land NS-1020: close its register item
- 882fbd0a NS-1020: a provider's proof is this commit's when the files it reads are the ones it read, whatever else was not committed then
- cec794ac Baselines after NS-901: 2231 tests
- 6c408a8d Land NS-901: close its register item
- 367aa556 NS-901: hs validate NAME is hs check NAME, which runs what validate ran, Python proofs too
- 56f936c6 hs check runs Python proofs through pytest, and a parametrized test is as its worst case (NS-901)
- 1676d3f1 Close NS-1019, file NS-1020 and NS-1021, and the docs index no longer names the burnzone
- 9a26e135 Baselines after NS-1016: 2230 tests
- 7fd5b40d Land NS-1016: close its register item
- f0aa9fce The bare overviews of pins and ratchets are still tested, under the forms that replaced the dropped names (NS-1016)
- b700734d NS-1016: ten old names are dropped, each refused with what to type instead, and burnzone goes with its code
- e69f0ceb Baselines after NS-961: 2230 tests
- c04ec322 Land NS-961: close its register item
- 59f967a1 NS-961: what changed since a base is worked out once, and a moved file is its old name gone and its new one added
- a2a65457 Baselines after NS-1007: 2229 tests
- a9a46ebd Land NS-1007: close its register item
- d9bb28cc NS-1007: what one reading remembers is its own, and two side by side in one process do not end or outlive each other's
- 03223372 Baselines after NS-1014: 2223 tests
- 798f5395 Land NS-1014: close its register item
- df5e5af1 NS-1014: hs assess says apart the changed files a proof reads and does not import, and calls no file unread that one reads
- 0553963a Land NS-988: close its register item
- 6c8443f3 NS-988: a moved lane counts the commits of the lane it stands on, which land with it, as ahead of the trunk
- 7f9452a3 Baselines after NS-1013: 2221 tests
- 6547d8e5 Land NS-1013: close its register item
- ecf466ce What asks one spec of a stack is a function of its own (NS-1013)
- c16e0ad6 hs proofs blame gives its answer as a report, and prints nothing itself (NS-1013)
- 4762e6aa Each worktree hs makes has a tool cache of its own, and a stack is cleared only by two red runs at its base (NS-1019, NS-1013)
- b8d1c52a NS-1013: hs proofs blame names the commit of a stack that turned a test red, by running it
- 97e36ad1 The formal-properties note, and its line in the index
- 4eaa767c Worktrees share node_modules/.cache and spoil each other's runs: NS-1019
- e2de13af Two defects from the formal-properties note, both reproduced: NS-1017 and NS-1018
- ad3f8ef8 S-44 is closed with v0.6.1; S-45 is nine items: a red joined branch names its commit, and the old names go

## v0.6.1 (2026-12-30)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.6.1/install.sh | sh`

### Enhancements

- NS-946: After two weeks of hs's own usage log, a list of the commands hardly used, each with its uses, lines and what…
- NS-1011: hs sprint add says how many items were planned and how many are added, and once the added are as many as the…
- NS-1012: Kyrie runs a current hs: its shadow job is pinned to hs 0.3.20 (haystack-shadow.yml, 7408d79f; seen…
- NS-1015: The everyday reports have one form: the title first and nothing before it, one screen, nothing said twice…

### Fixes

- NS-957: A project in a folder of a larger repository (examples/orchard) shares hs's other records with it: receipts…

### Friction

- NS-1008: hs verify in a lane says nothing of a close note that hs land will refuse (Left: in words, or 'nothing' for…
- NS-1010: hs note list writes a note that says 'list', where the person wanted the notes: five times on 2026-12-28 (hs…

Commits since v0.6.0:

- d6a608c4 S-44: the retro; the commands hardly used, for the owner to decide (NS-946)
- 49329bbe A sheet for a reader who does not know hs: five pages, fourteen questions, and what counts as passing (NS-944)
- 52f5ba22 Baselines after NS-1015: 2210 tests
- d5038da6 Land NS-1015: close its register item
- fa663bea NS-1015: the everyday reports have one form, and hs assess fits a screen
- d7b1cb83 NS-1015 is split from NS-944: the pages' form, which needs no reader
- 7274a090 NS-1014 is filed: assess's uncovered list asks imports alone
- 9978ff42 Baselines after NS-957: 2209 tests
- f84a7c12 Land NS-957: close its register item
- 7f4d75c7 NS-957: a project in a folder of a larger repository keeps its records apart, in both programs
- b20c78b7 Baselines after NS-1010: 2208 tests
- a8b16a36 Land NS-1010: close its register item
- 5e515fc8 NS-1010: hs note list writes nothing and says which command lists the notes
- a366ac87 NS-1009 is a duplicate of NS-916
- 699af8f5 NS-964 is measured and not built: the nearest commit is the wrong one four times of five; NS-1013 is filed
- 14b24093 Baselines after NS-1011: 2207 tests
- 0ecb6af2 Land NS-1011: close its register item
- 66df6027 NS-1011: hs sprint add says how many items were planned, done and added, and when a sprint should end
- 1fd937b0 Baselines after NS-1008: 2206 tests
- 9d4ebb0f Land NS-1008 NS-1012: close their register items
- 1e2689c3 NS-1012: what Kyrie gets from hs 0.3.20 to 0.6.0, and what it costs them
- 62f7fcf7 NS-1008: hs verify in a lane says at once what a landing would refuse for its close
- c799eb9b NS-1012, a first part: hs 0.6.0 passes every step of Kyrie's job on their main, and the change of pin is a patch
- 41e91452 Operating: the release leaves a commit on main, so a cycle begins with a pull
- 60bb4395 S-43 is closed with v0.6.0; S-44 is ten items: Kyrie runs a current hs
- 788f4f3d Kyrie's pinned hs is filed for the next plan

## v0.6.0 (2026-12-29)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.6.0/install.sh | sh`

### Enhancements

- NS-673: Rust fills the warehouse's current-state tables for the questions people really ask, chosen by hs facts…
- NS-941: Whatever hs names on a screen, an item, a spec, a file, a capability, a lane, a landing, a sprint or a…
- NS-942: A check that fails says what else hs knows of it: the claim the spec proves, the item and capability that…
- NS-943: On a full clone of an adopter the everyday questions answer in half a second, the first one after a clone in…
- NS-967: a data file a module imports is due for every spec that loaded it, whatever the change: in the last 600…
- NS-969: a static made by code, and data the engine installs as it starts, still make every spec due: of 414 code…
- NS-971: a question about pins answers within 100 ms: hs facts pin takes 612 ms and hs pins 656, of which about 0.7 s…
- NS-972: a selector steps from one table to a related one: hs facts item --where "state = open and pin (holds = 0)"…
- NS-973: measures and boundaries are tables of hs facts, as ratchets, pins and notes are: the last reading of each and…
- NS-974: a question about pins still takes 176 ms where NS-971 wanted 100: about 30 ms ask git again what recorded…
- NS-986: scripts/adopter-times.ts also says, for the everyday questions, how long the first one after a clone and its…

### Fixes

- NS-956: What a test file is called is written down in five places that differ (TEST in assess.ts and upkeep.ts, the…
- NS-958: hs landing queue goes on listing a failed entry after its lane has landed under a newer one and is gone…
- NS-959: hs landing run says only "hs land: refused" of an entry refused before its gate, and not which refusal or…
- NS-968: the text "this" in a list is taken for the keyword: src/presentation/ground-words.ts of the largest adopter…
- NS-975: hs ratchets --update takes a first baseline from a support task that failed: with [support.t] command = "echo…
- NS-981: with one register file gone, hs register add gives out an id that is taken there, and takes one that is: with…
- NS-985: hs lane add --from REF records the tip of REF as the base of the lane, so the commits REF has and trunk lacks…
- NS-989: the line that counts the seconds of a wait can stop before the wait is over: when a wait and one inside it…
- NS-990: a mission whose targets are both lint and "register: no open in scope" cannot close: its targets are judged…
- NS-991: nothing opens a mission that is planned: hs mission new writes one, and hs mission advance --revision refuses…
- NS-994: hs register show takes 10 ms more for each item it is given: 0.07 s for one, 1.1 s for 100, 10.7 s for the…
- NS-996: hs loses imports of a file whose line comment or string holds /* : those up to the next */, or all where…
- NS-997: hs opens every answer on Kyrie with one line about its own upkeep: "hs: provider native is stale (inputs…
- NS-998: hs check says one failed test twice: on Kyrie, map-origin-find.test.ts › "the dead man's map, its cross dug…
- NS-1001: hs info says "no pin proves anything of it" of a capability whose pins come from a provider: on Kyrie of all…
- NS-1003: hs defects and hs features count every item ever closed as closed this week once a provider register has some…
- NS-1004: the tables of now and the pages read two registers where hs verify refused the newest run of a provider: on…
- NS-1005: main is red since NS-1002: "hs and hsr answer alike" fails in CI with $.snapshot: "5e1be59" ≠…
- NS-1006: the kept history of a register read through a provider covers hours, not weeks, where many commit: on Kyrie…

### Friction

- NS-966: hs proofs due refuses until ten full isolated runs are recorded, so nobody whose suite takes minutes ever has…
- NS-970: hs proofs takes nearly 2 s to look up 854 specs on the largest adopter, most of it resolving paths: a CPU…
- NS-978: a landing gates for 7 minutes and only then finds that it cannot publish: main had one commit that was not…
- NS-983: two tests each make two landings under one 20 s limit, and failed a verify and a landing for it: `the reverts…

### Other

- NS-962: hs repo at-stake --within picks by nearness alone and does not ask what CI's past reds say. On 91 red runs of…
- NS-963: A red CI run is known at its first failed job and told at its end: in Kyrie's last 40 red runs (28 December…
- NS-965: A red test on a branch that carries another branch's unlanded commits is debugged twice: hs names the other…
- NS-976: execute.ts is one module per job: 45 defects in 180 days came from many jobs in one file and from single…
- NS-977: gate.ts has one judge for each kind of rule, each returning a verdict over what it read, and passed is worked…
- NS-979: judging the boundaries scans the disk once for each of the 300 plain file names [boundary.layers] lists…
- NS-980: the first question about pins after an edit takes 580 ms here where one with nothing changed takes 170: each…
- NS-982: register.ts holds four jobs in 1,040 lines: the words for states, parsing, reading with what could not be…
- NS-984: some 30 more tests that land something pass at 12 to 21 s in the whole suite under a 20 s limit, and take one…
- NS-992: hs register add takes 0.95 s (mean of 264 runs): to say what a new item reads like it sends the embedding…
- NS-995: the parity comparison (scripts/parity.ts --porcelain) starts hs from its source files some 1,900 times in…
- NS-1000: hs context, the page read before work starts, does not fit a screen: on Kyrie 36 lines for an item and 66 for…
- NS-1002: the comparison of hs and hsr takes 56 s of a landing of 237 s: after the build its five parts run one after…

Commits since v0.5.4:

- 8d1b1e1a NS-1007 and NS-1011 under capabilities the feature map has
- 745701eb S-43's retro is recorded: a sprint ends when its goal is reached, and what is found waits for the next plan
- f05d2cb0 Five notes triaged: NS-1007 to NS-1010 are filed, for the next plan
- 07171c28 Baselines after NS-1006: 2205 tests
- 008c1d95 Land NS-1006: close its register item
- e7fbc8b7 NS-1006: where many commit, a provider's register is read once for each day of two weeks
- 9b303bdd NS-1006 is filed, and in S-43: a provider's kept history covers hours, not weeks
- 8263a075 Baselines after NS-1004: 2202 tests
- eff68bff Land NS-1004: close its register item
- 46b9c7ab NS-1004: reads show a provider's newest whole run, accepted or not, and say which
- 3a262273 Baselines after NS-1005: 2201 tests
- be239412 Land NS-1005: close its register item
- d9aa0a70 NS-1005: building hs leaves nothing in the repository while it runs
- efef0feb Land NS-1003: close its register item
- de4aa150 NS-1003: a week of a provider's register is what its history shows, and not all that was ever closed
- 2de69f0f NS-1005 is filed, and in S-43: main is red since NS-1002, a build leaves a file in the tree
- 246a2252 NS-1004 is filed, and in S-43: tables and pages read two registers after a refused verify
- 5e1be592 NS-1003 is filed, and in S-43: every item ever closed counted as closed this week
- 3024adf2 Baselines after NS-1002: 2199 tests
- e99e163b Land NS-1002: close its register item
- 3012fb57 NS-1002: the parts of the hsr comparison run side by side
- e6402bcf NS-1002 is filed, and in S-43: the parts of the hsr comparison run one after another
- 2d1bdf4d Kyrie's test:small takes 15 s because it is given it: what was tried on 29 December, and does not help
- 7fe1c056 Baselines after NS-1001: 2198 tests
- 14d1a7b0 Land NS-1001: close its register item
- f9edb3af NS-1001: hs info counts the pins a provider gives, and looks at every commit
- 290cdac4 NS-999 is tried and not taken up: entries as questions are slower, and most of an entry is not rows; NS-1001 is filed
- 75718059 Baselines after NS-1000: 2197 tests
- 459bad76 Land NS-1000: close its register item
- 9cb7348c NS-1000: hs context is one page
- d5789d36 NS-1000 is filed, and in S-43: hs context does not fit a screen
- 4d7f255b Baselines after NS-997: 2196 tests
- cc6c9e5a Land NS-997 NS-998: close their register items
- 6748781b NS-997: what an answer is as of stands under it, in one short line
- 42c9837c NS-998: a failed test is told once, whichever of its two names it came by
- 6af56135 The long goal, to 4 February: speed, one screen, use to Kyrie, clarity; NS-997, NS-998 and NS-999 are filed
- 1d6bf27a A design note: which parts of hs could stand alone, and what size costs
- efcafa04 r3 may hold up to 50,000 lines: the owner lifted the stricter target, and asks for clarity and parts that stand alone
- 13491aaf Baselines after NS-996: 2194 tests
- 13416a8d Land NS-996: close its register item
- bbb18cf7 NS-996: comment marks in a line comment or a string take no import away
- d71f78d9 Baselines after NS-941: 2193 tests
- e0616eef Land NS-941: close its register item
- b9d8fa53 NS-941: a file, a lane, a landing, a sprint and a decision open with hs info, by the name a report printed
- de404b28 NS-996 is filed, and in S-43: imports lost after /* in a comment or a string
- 6ff95110 Baselines after NS-995: 2190 tests
- 7ed90219 Land NS-995: close its register item
- 02e6a254 NS-995: the parity comparison starts the compiled hs, as the suite does
- ec546669 NS-995 is filed, and in S-43: parity starts hs from source
- 1289468c Baselines after NS-994: 2190 tests
- 0ddcc478 Land NS-994: close its register item
- f546271a NS-994: hs register show reads its files once, however many items it is given
- 7ddf6c22 NS-994 is filed, and in S-43: showing many items reads everything again for each
- 3032bfdf Baselines after NS-992: 2189 tests
- eb47d0cd Land NS-992: close its register item
- b3e84134 NS-992: hs register add asks the embedding model about the new text alone
- f7c2cb1d NS-993 is not done: the suite's order costs nothing, its work does
- 98a04eea m1-alpha-r3 opens; NS-992 and NS-993 are filed, and in S-43
- 506989ed Land NS-991: close its register item
- b813d0fe NS-991: hs mission advance opens the next mission where it is planned already
- e733ea75 NS-991 is filed, and in S-43: nothing opens a planned mission
- a381f091 Baselines after NS-990: 2186 tests
- 5eacb4a5 Land NS-990: close its register item
- 092a4ade NS-990: a mission may ask for lint beside a closed scope
- 7745508a NS-990 is filed, and in S-43: a mission that asks for lint and a closed scope cannot close
- 4faf9836 NS-673 is ruled out: Rust does not fill the current-state tables
- 5e187d2f Baselines after NS-985, 986 and 989: 2185 tests
- 921b6beb Land NS-986 NS-989: close their register items
- ff851bcd NS-989: a wait goes on being counted when the one inside it spoke first and ended
- c4285791 NS-986: adopter-times --first says how long a first question takes, and is silent in a terminal
- 4283f32d A note: verify in a lane does not say that a close note will be refused
- 0d21ad63 Land NS-985: close its register item
- cd58c9f9 NS-985: a lane made from a branch counts what the branch has and the trunk lacks
- 2366aae6 NS-989 is filed, and in S-43: the line that counts a wait can stop before it is over
- de24fed6 S-43 takes NS-986
- 165d5d58 NS-988 is filed: a stacked lane moved by hs lane onto shows its own commits alone
- c9a9e8d4 S-43 takes NS-985
- 36a8cfa9 Baselines after NS-969: 2181 tests
- 203dc5cf Land NS-969: close its register item
- c7ea6067 NS-969: a changed list that a module makes of other values makes due the specs that have it, not all that loaded it
- 048e73dc NS-987 is filed: data installed as the engine starts makes every spec due
- 422538ec Baselines after NS-943: 2,176 tests
- 5b73235f Land NS-943: close its register item
- 2bff0ece NS-943: doctor answers in under half a second, and a first run is not silent while it opens every file
- 49a268e2 NS-943: on a full clone of an adopter the everyday questions answer in half a second, and none is silent for long
- 6fb8a95e NS-986 is filed: adopter-times does not time a first question, nor silence
- b4d96090 Baselines after NS-974: 2,171 tests
- 71371f87 Land NS-974: close its register item
- 360e33df NS-974: a question about pins is answered in 100 ms
- 7901cd50 Baselines after NS-984: 2,166 tests; NS-985 is filed: a lane made from another shows nothing to land
- da0fb09e Land NS-984: close its register item
- 2c713246 NS-984: a landing asks git each thing once, and lands each lane as it was when it began
- 04687ca2 Baselines after NS-981 to NS-983: 2,164 tests, five new ids
- bcf07e87 Land NS-981 NS-983 NS-982: close their register items
- 714902d7 NS-982: register.ts reads; its words, its items, its text and its changes are modules of their own
- 039cc179 NS-983: one landing in a test, where two shared one limit
- b7560836 NS-981: a register that is partly read gives out no id, and says it does not know an item
- 15a3bf8c NS-983 and NS-984 are filed and join S-43: tests that land something are near their limit
- c811d4ef NS-982 is filed and joins S-43: register.ts is four jobs
- 5ab957c9 NS-981 is filed and joins S-43: an id that is taken in a file that is gone is given out again
- 714c66e2 Land NS-980: close its register item
- 40f84468 NS-980: a module's shape is kept by its text, so an edit does not have the old ones parsed again
- 16e51ba8 NS-980 is filed and joins S-43: every edit has the old modules parsed again
- 6418027d Baselines after NS-971 to NS-979: 2,157 tests, 23 long functions
- 9b168387 Land NS-975 NS-976 NS-972 NS-973 NS-977 NS-978 NS-979: close their register items
- d1704c29 NS-979: a plain name is looked up, not scanned for
- 164f100b NS-978: a landing that could not be published stops before its gate
- be1ecfb3 NS-977: gate.ts has one judge for each kind of rule
- e9199159 NS-973: measures and boundaries are tables of facts
- 15debf28 NS-972: a selector steps to a related table
- 665389bf NS-975: a task that broke gives a ratchet no first baseline
- 9df65a3f NS-976: execute.ts is one module per job, and startup loads a check when it is run
- c09186bb Tests hold the single places: commands under the observation policy, kept passes, the gate's mark, a lost baseline
- 521de94d execute.ts is one module per job, and what was decided in several places is decided in one
- 46117b89 Why nine files collect the defects: a cause for each, and which to split next
- a986d2fe NS-979 is filed and joins S-43: a boundary scans the disk for each name it lists
- c6e10e11 NS-978 is filed and joins S-43: a landing finds out late that it cannot publish
- 0c7b7ec1 Land NS-971: close its register item
- a662cfef NS-971: a question about pins judges only what moved since it was last asked
- af189a87 NS-975 to NS-977 are filed and join S-43: what the hot files' diagnosis asks for
- cf2a22c5 NS-974 is filed and joins S-43: what a question about pins still costs
- 0750a2d1 Land NS-970: close its register item
- 689c4458 NS-970: a lookup of proofs resolves each folder once, not each file
- 70cc4815 Questions across tables: decided, and filed into S-43 as NS-971 to NS-973 with NS-969
- 515c998b NS-970 is filed and joins S-43: a lookup's time goes to resolving paths
- 6a80e0bb Land NS-967 NS-968: close their register items
- 1457555f NS-967 NS-968: a data file's change reaches the specs that ran code naming it, and the word this is no keyword
- d8a87dc2 NS-969 is filed: what still makes every spec due
- 6d6095b0 NS-967 and NS-968 are filed and join S-43: a data file's change should reach who reads it
- 85fd219f Baselines after NS-966, and Kyrie's draft as three patches: the everyday loop, the ratchets' reads, a scenario's second proof
- dff93c05 Land NS-966: close its register item
- 4ee2e8b4 NS-966: hs proofs due helps from its first run
- 8dc68628 NS-966 is P2: friction, and nobody is blocked
- d833a8ff NS-966 is filed and joins S-43: hs proofs due helps from its first run
- 7ad006c9 Baselines after NS-965, and the draft of Kyrie's inner loop with hs in it
- 03efabaf Land NS-965: close its register item
- 92de5a18 NS-965: a red test names the branch that shares its unlanded commits, and the run that passes with them
- 1dfd3101 NS-965 is filed and joins S-43: a red that another branch shares is debugged twice
- 1a36dbdf Baselines after NS-962 and NS-963: nine new ids, one long function fewer, fifteen tests more
- 612230a0 Land NS-963 NS-962: close their register items
- 7c73cf34 NS-963: a red CI run is told at its first failed job, with its tests and where else they are red
- 0e08b64d NS-962: what to run first takes in what CI found red lately
- 42fc8582 NS-962, NS-963 and NS-964 are filed: what Kyrie's red CI runs say of its inner loop
- 77df23b8 Land NS-956 NS-959 NS-942: close their register items
- 8ca4c277 The twin test does not judge which of the two was slow: a phase says itself on stderr only past a second
- 5905121c NS-956: what a test file is called is said in one place
- d72c30ce NS-959: an entry refused before its gate says in the queue which refusal, and what clears it
- bb32b27c NS-942: a check that fails says what else hs knows of each failed test
- 3ec13ecc NS-959 joins S-43
- b0f83037 NS-961 is filed: the two lists of what changed
- d9f37305 NS-959 and NS-960 are filed: a refusal the queue does not explain, and failed tests of other runners
- 59e92026 Land NS-958: close its register item
- 037b012c NS-958: a failed landing that a later one replaced is over in every view of the queue
- 7495613a S-42 is closed; S-43: a check that fails says what hs knows of it
- d8f02d8f The written notes of v0.5.4 in the changelog

## v0.5.4 (2026-12-25)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.5.4/install.sh | sh`

A patch for people; a script that reads `hs readiness CAP --json` has one line to change (below).

**hs is no longer green about nothing.** A setting of `.haystack` that names something that is not there used to pass: a mistyped ratchet direction, a baseline or source with no file, a boundary over no files, a rule about a capability nobody has. Each is now named, with the nearest there is. `hs check` with nothing to check says so and does not pass.

**The everyday commands stand at the front.**

- `hs show NS-12` and `hs set NS-12 --pri P1` for an item; `hs show` alone is the last one made.
- `hs info NAME` is one entry on anything: an item, a capability, an epic, or a word that hs prints.
- `hs defects` and `hs features` are lists, and count themselves.
- `hs note --to NAME "…"` leaves a note in another clone on this machine, where `hs notes` and `hs news` show it. `[neighbour.NAME] path = "../name"` says where it is. Nothing in it is run.

**Connecting an agent is one command.** `hs mcp setup` shows the file that connects a client, `--apply` writes it, and `hs mcp check` tries it. The [README](https://github.com/jweissman/needlestack#readme) now starts from the everyday loop: a complaint, an item, a kept promise.

**`hs verify` gives the terminal back.** When a long task is part of it, a terminal gets the answer to everything else at once, and is told when to ask again (exit 1 until then). `--foreground` waits. Scripts, gates and CI wait as before.

**Work in lanes**

- `hs lane onto REF LANE` moves a lane, and those stacked on it, to a new base with their own commits alone. One that does not apply is put back and named.
- A close can be made to say what shows it. With `[register] closes_say = "S-4"`, `hs land` refuses to close an item from that sprint on unless its commit says `Shown-by:` and `Left:`. The item's row keeps both. Without the setting nothing is asked.

**What you may notice after 0.5.3**

- **`hs readiness CAP --json` lists held items under `held`.** They were among `open`. A script that wants both reads both.
- **Counts agree, and some changed.** `hs stats register` and `hs info` say held items apart from open ones. A count over a register that could not be wholly read says so.
- **A date is the day where you are.** hs wrote UTC's day, which in the evening west of Greenwich is tomorrow. Times are still kept in UTC.
- **A quarantined spec proves nothing in `hs check` too**, as in `hs verify`.
- **A skipped test is neither a pass nor a failure** on record.
- **`hs register --pri P9`**, and other filters over a value nothing has, are refused with the nearest there is. They used to say "0 items".

### Enhancements

- NS-910: A note with an address: hs note --to NAME writes in another clone's log, shown there and never run
- NS-931: hs lane onto REF: a lane, and those stacked on it, move to a new base, and what could not is named; by hand…
- NS-936: hs info NAME: an entry, as in an encyclopedia, about an epic, an item, a capability or a word of ours: what…
- NS-937: hs show ID and hs set ID stand side by side at the front, as hs register show and set do: what can be changed…
- NS-938: hs defects and hs features are lists: list prints an item a line (piped, nothing else, so wc -l is the…
- NS-939: hs db, plumbing: the database under hs facts by itself: its tables, one read-only query, its schema and its…
- NS-940: Each question that more than one command answers (what must run after this change, does this claim hold, how…
- NS-947: hs mcp setup connects an agent to this repository in one command: it shows and, with --apply, writes the…
- NS-948: The README opens with the everyday loop (write down a bug, see the list, take the next, prove it, land it)…
- NS-953: A close says what shows it and what was left: a command with its result or a test, and an item id or none; hs…
- NS-955: hs loads only the command that is asked for: the generated index holds each command's description as data and…

### Fixes

- NS-890: `hs pins` and `hs proofs` do not agree on whether a claim's test has passed: at 8986b6d9, `hs pins` says "1…
- NS-927: A setting of .haystack that names nothing is green: compare = "nonincresing" passes hs verify with the number…
- NS-928: hs verify breaks on a .haystack that hs lint can explain: [pin.p] comand = "false" says "undefined is not an…
- NS-929: hs check says a tick over nothing: in a repository with a failing make test, no [support.check] and no pins…
- NS-930: hs register --state opne, --pri P9, --kind nonsense and --capability nope answer "0 items", exit 0: a value…
- NS-932: hs verify in a lane whose files changed starts the whole suite to read one ratchet, and says nothing for…
- NS-933: Dates that hs writes are UTC: on the evening of 24 December in New York the sprint page, the notes and the…
- NS-945: a gate or mission rule over a capability that is not there holds: with [gate.g] requires = ["register: no…
- NS-949: hs check --changed in a folder that has its own .haystack inside a larger git repository crashes: in…
- NS-950: A count over a register that is not all there says nothing of it: with sources a.md and b.md and b.md moved…
- NS-951: hs next goes on saying a claim no longer holds after the file is put back: rename a pin's test, hs verify…
- NS-952: Words our own reports print are not known to hs explain: proved, stale, friction and candidate answer 'knows…
- NS-954: hs verify outside a terminal waits on a long task and does not name it: with a ratchet read from a task that…

### Other

- I-2: Landing as a Haystack script: batch, bisect, same gate locally and in CI
- I-5: Long-horizon context: initiatives, next best, steering
- NS-891: Whether a spec is due is worked out in five places: proofs, assess, `repo at-stake`, `near` and pins each has…
- NS-893: Decide what the landing queue is for: `hs landing enqueue`, hold, run and batches are 1,094 lines…

Commits since v0.5.3:

- 23e4f307 S-42's retro; baselines as of its last landing
- f7d01b90 Land NS-931 NS-933 NS-910: close their register items
- 02d0d919 NS-931: hs lane onto REF moves a lane and those stacked on it to a new base, each with its own commits alone
- 38e3e40f NS-933: a sprint's day begins here or in UTC, whichever is first, so that a plan dated either way holds its first evening
- 56ab67cf hs check holds a quarantined spec to prove nothing, as hs verify does (part of NS-901)
- 2aa60cbd NS-910: hs note --to NAME leaves a note in another clone on this machine, shown there and never run
- adad0c33 NS-933: a day that hs writes or prints is the day where the person is, not UTC's
- aee93944 NS-893 is settled: the landing queue stays; NS-958 is filed; what NS-901 still needs is written down
- 2fc6dd2b NS-953's row says what shows it; baselines after the landing
- 06cb8b81 Land NS-953: close its register item
- 93806b3d NS-953: a close says what shows it and what was left, where [register] closes_say asks for it
- f4843eba NS-953 joins S-42
- 423d913b Land NS-952 NS-949 NS-951 NS-954: close their register items
- fde8ef43 NS-952: hs explain and hs info know each state, kind and verdict our reports print, in a list typed by the program's own
- 450cd2dc NS-949: a folder that a spec asked git in may be gone, and a project inside a larger one keeps proof records of its own
- 4353434b NS-951: hs next looks again at a claim that a failing verify named, and drops it where it holds
- 95ef5550 NS-954: hs verify names the long task it waits for outside a terminal too, once it has waited, with how long it took last time
- eca692a9 What NS-949 leaves over is filed
- fceec325 NS-951, 952 and 954 join S-42; ratchets as of NS-940
- 3d65fc10 Land NS-940 NS-950: close their register items
- e57cbb3d NS-940: how many are open, and what belongs to a part, are held to a count worked out by hand in every command that says them
- 2abb804e NS-950: a count over a register that is not all there says so in every command: hs says it in one place where the command did not
- 43531241 NS-950 joins S-42
- 89ff10a1 Land NS-891: close its register item
- ae070b1e NS-891: which specs are due after a change is one relation in SQL, and assess selects from it with a base of its own instead of repeating it
- 27c57012 Ratchets as of NS-890, and what NS-891 leaves over is filed as NS-956
- 5d21981d Land NS-890: close its register item
- 6db78f59 The test of the commands report no longer fails on a busy machine: its made-up times are longer than any real one beside them
- 4c335cc8 NS-890: whether a claim is proved has one answer, for the test it names and the files as they are; pins, verify, readiness, proofs and assess ask one function, held to answers worked out by hand (part of NS-940, part of NS-891)
- 8b2a8929 One answer to what must run after a change, worked out by hand for nine changes, and assess, ci, check and at-stake are held to it (part of NS-940, part of NS-891)
- da6160e9 Land NS-955: close its register item
- 017519e6 The speed case that asks for a made-up capability is a hand-over now: a refusal is worded by the TypeScript hs (part of NS-930)
- 76ff8365 NS-955: a command's file is loaded when it runs; what each says of itself is data in the generated index
- 338b92dd NS-955 joins S-42
- c2258350 Baselines after the second landing of S-42
- 680f110d Land NS-948 NS-947 NS-930 NS-945 NS-928 NS-929 NS-927 NS-939 NS-936 NS-938 NS-937: close their register items
- 95cc12f3 hs show with no name never asks a remote for old versions, so it ends in a partial clone (part of NS-937)
- e236f8de proofs and trend refuse a name that is nothing, a measure with no command says so, and hs set's advice is one hs takes (part of NS-763)
- 384941fb hs bug and hs feature file into a list with no kind or priority column, and say what is not kept (part of NS-905)
- 4b8ea36c NS-948: the README and the recording show the everyday loop, a complaint to a kept promise, and a test holds the README to what hs prints
- 3f7d6797 NS-947: hs mcp setup writes the file that connects a client, hs mcp check tries it, and there is a page for both
- 40ed06e2 Acceptance tests for a setting that names nothing, by a second hand (part of NS-927)
- 5aa7bf6c Say a committed baseline that is not there, and a count taken from a command that exited above 1 (part of NS-927)
- 084a75d1 NS-930: hs register refuses a filter value nothing has, with the nearest there is; a known value with no item is still 0 items
- b45a3738 NS-945: one reading of a register rule, for the gate, missions and hs lint; an unread map is unread, not a typo
- 3b83660d NS-928: a .haystack of the wrong shape is explained, not crashed on
- 5d450d9c NS-929: hs check with nothing to check says so, and is no pass
- 706d131e NS-945: a register rule over a name that nothing has is unknown, by name, in gates, missions and hs lint
- 8b42dd6d NS-927: a setting that names nothing is named, by hs verify and hs lint
- d332e1ce A cut title loses its command only where words are left without it (part of NS-937)
- 9d8e5e6b hs set typed bare says what it needs (part of NS-937)
- 1e429bb7 hs info: a file's name leads to hs context, and an entry's line that begins with hs is not cut to nothing (part of NS-936)
- e1790d14 hs defects asks the database for the week's counts, and is listed where those that ask are (part of NS-938)
- 3e7492e1 NS-939: hs db is the plumbing over the database under hs facts
- bbbd6f3c hs info alone says what there are entries for, as every reading command answers (part of NS-936)
- dc958b7c NS-936: hs info NAME is one entry on an item, an epic, a capability or a word of ours
- a019dcfe NS-938: hs defects and hs features are nouns: listed one a line, and counted
- 24e0818b hs show is an item view, as hs register show is, to the frame's tests (part of NS-937)
- f33b57b2 NS-937: hs show and hs set stand at the front, and hs show alone is the item made last
- dbbf64a2 I-2 and I-5 are closed: every item of both is (the commit before this one said so too early)
- 847ad452 What an audit of 198 closed items left: NS-950 to 954, I-2 and I-5 closed, and three practices written where they are read
- 4b038bd1 NS-946 and NS-947 belong to the cli capability
- 1526a3b2 The line limit to 50,000, r3 to end with fewer lines than it opens with; NS-946 to 949
- d0189aee One change, one answer: the order of work for r3, from an outside review whose claims were checked
- 43b030df m1-alpha-r3 is planned: one connected answer, from anywhere, fast; its items NS-940 to 944, and NS-945, a rule that passes over nothing
- a9e62ff7 S-42: show, info, lists that can be counted, and the raw database (NS-936 to 939)
- f257b8ce Land NS-932: close its register item
- 6348426d NS-932: hs verify in a terminal runs a long task in the background, and says when to ask again
- ec21bea4 File NS-936 and NS-937: an entry about anything, and show beside set
- b57b326f The written notes of v0.5.3 in the changelog
- 7a10beca S-42: v0.5.3 went out as a hotfix, and why

## v0.5.3 (2026-12-25)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.5.3/install.sh | sh`

A patch: nothing a script reads was renamed or taken away.

**The first question about history no longer looks like a hang.** In a full clone of a repository with a long history, the first `hs repo` (and any other command that reads the history) could sit for most of a minute without a word. On one with 9,712 commits it took 40 seconds, and now takes 5. In a terminal it also says that it is reading, after the first second. What it reads is kept, so later runs take well under a second.

**What you may notice after 0.5.2:**

- **Changed lines are counted for code and tests alone.** `file_change` still names every file that each commit touched, but `added` and `removed` are empty for documents, data and pictures: counting those was nearly all of the wait. So `hs facts report hot-files kind=doc` has no `lines_changed`. Its answers about code are the same, and so is `code-risk`.
- **The history you already have is kept.** The first run after the upgrade puts it right in place, in about a second. If you go back to 0.5.2, that version reads the history again from the start.
- **A mistyped path in a check's `inputs` no longer passes on an old reading.** Where `inputs` matched no file, a ratchet or provider kept its first answer for ever. Now nothing is kept, and it is measured each time.
- **A mistyped ratchet direction fails by name.** Anything but `nonincreasing` or `nondecreasing` used to be read as `nondecreasing`, so a number that rose was called better.
- **A note is no longer a change to commit**, unless you want it to be. `hs note` writes to one log under git's own directory, the same for every worktree of a clone. Where the repository has a `docs/notes.md`, or names a file in `[register] intake`, notes go there as before.

### Enhancements

- NS-909: A note goes to one log for every lane, under git's own directory, unless the repository keeps a notes file
- NS-934: A new command is used by a second agent, in throwaway repositories, before it lands; docs/operating.md says…

### Fixes

- NS-926: A check whose inputs match no file keeps its first answer for ever: with [ratchet.x] inputs = ["scr/**"] (a…
- NS-935: The first hs repo in a full clone of Kyrie is silent for 40 s, and one that is interrupted keeps nothing, so…

Commits since v0.5.2:

- 7bd3356a Baselines after the first landing of S-42
- 6c41b3e7 Land NS-935 NS-909 NS-934 NS-926: close their register items
- fc51dfea The first read's line is said in a terminal alone, so a script's stderr stays empty on a slow day (part of NS-935)
- cc5a69a8 NS-935: a first read of a long history counts the lines of code alone, and says that it is reading
- 84cb8a36 NS-909: a note goes to a log under git's own directory, the same for every lane, unless the repository keeps a notes file
- 00cc2f5e NS-934: a new command or refusal is tried by a second agent before it lands
- a34e724f NS-926: a provider's inputs that match no file keep nothing either, in both halves
- 765b0e96 A ratchet whose direction is mistyped fails by name, where a number that rose was called better (part of NS-927)
- 61864ce5 Inputs that match no file keep no result: a mistyped or renamed path no longer passes on an old reading
- 7821dc66 Close S-41 and open S-42: its plan, and NS-935, the first hs repo of a full clone
- 2ac50bef The written notes of v0.5.2 in the changelog

## v0.5.2 (2026-12-25)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.5.2/install.sh | sh`

A patch: nothing a script reads was renamed or taken away. Two answers were wrong in 0.5.1 and every release before it, and they come first.

**Upgrade if you use `hs check --changed` to decide whether to push.** It could say that no promise is reached by your change, and exit 0, while a promised spec was red. It happened where a spec depends on something that is not an import of a changed file: a new file in a folder the spec lists, a proof in a folder like `src/__tests__` whose name is not a test's, or a spec whose last run had failed. It now leaves a spec out only where a recorded run proves it, and says why it runs the others.

**And if your trunk is called `master`, or you run it in CI.** Where hs found no `main`, `hs check --changed`, `hs assess` and `hs repo at-stake` compared with `HEAD`: they saw what you had not committed and nothing that you had, and exited 0. So did a mistyped `--base`. Now a `master` is measured from as `main` is, here or on origin. A checkout with neither, or without the history that joins it to your commits, as a pull request's is by default, gets exit 2 and what to do: fetch the whole history (`fetch-depth: 0`), or name the base.

**What else you may notice after 0.5.1:**

- **Every recorded spec runs once more after the upgrade.** `hs proofs` could call a spec proved after a change to a file that `tsconfig.json` extends, to a file's mode, to where a link leads, or to a file read through `Bun.mmap`. It sees these now, and does not trust the records made before.
- `hs check --changed` can run more specs than before, above all just after a merge: a spec that nothing proves is run, whatever you changed. They are counted apart, with the reason.
- `hs check --within SECONDS` keeps to its time on a busy machine. It used to wait for the machine's heavy slot first. Now it runs beside whoever holds the slot, on half the workers, and says so.
- In `hs repo at-stake --json` each spec has a `why`, and `because` can be null: such a spec must run for something other than your files.
- **A flag that lost its value is refused**, by every command: `hs register --pri --json` used to drop `--pri` without a word. A script that passes an empty variable (`--pri $PRI`) now gets exit 2 and the reason.
- **A number that is no number is refused**: `hs stats --days abc` used to answer "Invalid Date", and `hs provider check --timeout abc` timed every provider out.
- **`--root` after the command is obeyed.** `hs note "…" --root ../other` used to write into the repository it was run in. `--root` before the command always worked.
- **`hs site --out` writes over nothing of yours.** `--out .` used to replace the repository's own `index.html`. The repository's root, a folder above it, and a folder that holds a page hs did not build are refused.
- `hs init --apply` run a second time no longer takes the `"haystack": "hs verify"` script it wrote for a control plane of your own.
- `hs measure` with no name no longer starts the test suite to read a number from it. `hs measure --run` does.

**Said in a sentence, new:**

- `hs bug "the lamp flickers"` and `hs feature "a dimmer"` file an item at once, at P2. Where an open item already says nearly the same, that item is shown and nothing is filed; `--new` files it anyway. The likeliest capabilities are named for you to choose from. `hs defect` is `hs bug`; the page that explained the word is `hs help defects`.
- `hs decide "Lamps are brass" --because "tin rusts in the hall" --apply` writes a decision record of its own; `--settles A-1` closes that item with the record as its reason. `hs decide` alone still lists what waits for a ruling.
- Words that begin with dashes go after `--`: `hs bug -- "--new does nothing"`.
- `hs help` begins with these and `hs note`, then what to ask, what to do, and where to look.

**Faster:**

- A proof outlives more: an edit that you undo, the same spec run in another worktree, a commit, and a release that changes only the version in `package.json`.
- `hs check` straight after your suite passed on the same files runs nothing again, where the suite leaves a junit report.
- `hs repo at-stake`, `hs repo` and `hs news` take about half the time on a large repository.

**`hs mcp`, used for real for the first time and mended where it failed:**

- A `check` tool: give it `changed`, or `about` with an item, a capability or a part of the map. It runs what `run_capability` may run, and nothing more.
- `repo` as a tool takes its reading words: `at-stake`, `hotspots`, `domains`, `boundaries`, `nightly`, `tasks`.
- `pins` and `ratchets` answer with how many hold, and which do not and why. They used to answer with a cut piece of the event stream.
- A short answer keeps to about 9,000 characters, says what it left out and how to get it. `full: true` still gives everything.
- A server whose hs was updated starts itself afresh, with the grants and the `.haystack` it was started with. Before, it failed with "Export named … not found" until you restarted it.
- A call that runs something reports progress to a client that asks for it.

**Read alike:** a register or map with a fault in it (an id twice, an unknown state) gives the same answer whether or not you installed the native reader. A feature map with Windows line endings is read; hs used to say that it had no headings.

**On one machine:** a landing that waits for the heavy slot goes before a lane's own test run, which says whom it waits for, and keeps the slot until its gate ends. A register or a file with front matter that has Windows line endings keeps them when hs rewrites a row.

**Smaller things:** `hs register merge` marks a row that one side deleted and the other changed as a conflict, where it dropped the change. Over MCP, an argument that a tool does not take is refused by name. `hs pins --grep` finds a pin by the words of its claim, and says so when nothing matches. `hs facts` keeps every time in UTC, so a query that compares times finds what it should; the first `hs facts` after the upgrade puts the old rows right. `hs facts report commands` counts the calls over MCP, and names the part of a report that was asked for (`repo hotspots`, no longer only `repo`).

The items below are named by the fault or the wish each one began with.

### Enhancements

- NS-859: The landing gate runs our suite as CI does (CI and GITHUB_ACTIONS set, no CLAUDECODE), or a second short run…
- NS-880: `hs check` says how many of the specs it ran could never have been reused, and the commonest reason, so that…
- NS-881: More of our specs can have a recorded run reused: 76 of the 137 pinned ones still must run each time (61 are…
- NS-900: Which of our own features do we never use? Since 22 December, of 46 listed commands: provider, validate…
- NS-905: Say a fault or a wish in one sentence and it is an item: hs bug and hs feature
- NS-906: hs decide "a sentence" writes a decision record of its own, with why and the item it settles
- NS-907: hs help begins with what a person would say: note, bug, feature, decide; then know, do, look around, set up
- NS-914: A landing that waits for the machine's heavy slot goes before a lane's own run, and the run that is overtaken…

### Fixes

- NS-882: A bare hs measure starts the whole test suite and says nothing: on main at baa5dbce it ran repo:test for over…
- NS-883: hs check runs every promised spec again when the suite has already passed on these same files: the pass of…
- NS-884: hs check --changed can pass over a red spec. (1) A new file changes only what `git ls-files` says to a pinned…
- NS-885: Every commit makes 69 of our 155 recorded specs due, whatever it changed: they start hs, and hs asks git who…
- NS-886: A release voids every proof: each folder's whole package.json is an input of every spec, so its `version`…
- NS-887: A proof is lost by an edit that was undone, and by a colleague's lane: one record is kept for each spec, the…
- NS-888: The native reader and the TypeScript one answer differently where a register or a map has a fault in it, and…
- NS-889: What `hs repo at-stake`, `hs repo` and `hs news` ask twice: at-stake starts `git status` five times and…
- NS-892: Times in the history tables are not all of one form, so SQL that compares them as text is wrong…
- NS-894: An `hs mcp` server that outlives its code breaks: one started from the source checkout on 21 December answers…
- NS-895: `pins` and `ratchets` asked over MCP answer with the event stream as one string, cut at 400 characters…
- NS-896: The inner loop cannot be reached over MCP: there is no `check` tool, and `repo` with the word at-stake is…
- NS-897: MCP answers are not short: `atlas` gives 154,423 characters and `stats` 36,543 where the tool says that lists…
- NS-899: Calls over MCP are not in the invocation log, so nobody can tell whether it is used: 7,169 rows since 22…
- NS-902: `hs check --changed --within 60` took 5m42s: it waited 4m22s for the machine's one heavy slot, held by…
- NS-904: Writes to a file with CRLF line ends are not faithful: rewriting a table's cell drops the `\r` of its row…
- NS-908: hs sprint retro and cycle ask GitHub how the release ended and do not declare it, so nothing says which…
- NS-911: scripts/proofs-check.ts waits for ever where a break made an endless loop: seed 3 stood for eleven minutes on…
- NS-912: A flag that lost its value is dropped without a word: hs bug "x" --pri files at P2, hs decide "…" --because…
- NS-913: hs proofs says "proved" while bun test fails, where a spec reads a file by Bun.mmap, a mode by stat or access…
- NS-915: hs proofs says a spec that starts echo, cat or ls must run on Ubuntu 26.04, where /usr/bin holds links to…
- NS-916: A landing gives the machine's slot back between its suite and its parity: a lane's suite can start there, and…
- NS-917: hs pins --grep "machine's slot" says "no pins here" where the map has a pin of that claim and 350 others; hs…
- NS-918: A number flag that is no number is not refused: hs stats --days abc says "Invalid Date", hs provider check…
- NS-919: hs site --out . writes over the repository's own index.html and site.css without a word, and --out .. writes…
- NS-920: hs init --apply run a second time writes nothing and says to adopt a provider: it takes the script it wrote…
- NS-921: hs check --changed and hs assess judge an empty change, exit 0 and say that no promise is touched where they…
- NS-922: hs proofs says proved while bun test fails when a tsconfig.json takes its paths by extends and the file it…
- NS-923: The register's merge driver drops a change: a row deleted on our side and changed on theirs exits 1 with no…
- NS-924: An argument that a tool does not take is passed over in silence: over MCP register_list {"stat": "open"}…
- NS-925: hs measures a change from no trunk where the trunk is called master or only origin has it: hs check --changed…

### Friction

- NS-898: `run_capability verify` over MCP starts the whole suite and says nothing for minutes; a client gives up first…

### Other

- NS-903: The parity cases for `kernel verify` over the lint shapes compare TypeScript with TypeScript: the front door…

Commits since v0.5.1:

- d7073468 Close S-41: the retro, the next sprint's items, baselines, and the line limit at 42,000
- d9f4c7bf Land NS-925: close its register item
- 189d9c57 NS-925: a trunk called master is measured from as main is, and one that only origin has, by its name there
- f6f2823d File NS-925 into S-41
- 015d3d20 Land NS-921 NS-922 NS-923 NS-924: close their register items
- ef26e269 NS-921: a check of a change refuses where nothing says what changed
- 1c4ec5a7 What a tsconfig.json extends is followed as bun follows it, and records made before are not trusted (part of NS-922)
- 934523f3 Words sent to a capability over MCP are refused, where they were dropped in silence (part of NS-924)
- e1909fc3 NS-922: A setting a tsconfig.json takes by extends, and jsconfig.json, are inputs of a recorded spec
- 763431a0 A --base that is not there is refused, not read as HEAD; --base without --changed is refused (part of NS-921)
- 082c49ac NS-923: The register merge marks a row deleted on our side and changed on theirs, instead of dropping the change
- 44136f34 A report's number given as a word, and a pin or ratchet added with no name, are refused by name (part of NS-924)
- 49bb1b57 NS-924: An MCP tool refuses an argument it does not take, or one it needs and was not given
- 826c308c File NS-921 to 924 into S-41
- 5add694c Land NS-919 NS-918 NS-920 NS-917 NS-916: close their register items
- 4fab0713 A sprint's --size that is no number is refused before any work (part of NS-918)
- 6bb691f0 NS-919: hs site writes over nothing of anyone's
- 5c45a796 NS-918: A number flag that is no number is refused by name
- 06b77d4f NS-920: init run a second time does not take its own wiring for another control plane
- 67e98991 NS-917: a search of the pins reads their claims, and says when nothing matches
- 7d528a55 NS-916: a landing keeps the machine's slot for its whole gate
- ac229d94 File NS-916 to 920 into S-41
- e9ae1ba2 Land NS-915: close its register item
- 749a9725 NS-915: a program that Ubuntu 26.04 keeps as a link in /usr/bin is still the system's
- 5ffd9ac5 File NS-915 into S-41
- d62144a2 Land NS-913 NS-903 NS-904 NS-914: close their register items
- 6a9fe068 What was recorded before hs saw modes and links is not trusted: each spec runs once more (part of NS-913)
- d9cc6bcd NS-913: hs proofs sees a file's mode, where a link leads and a mapped file
- bb22a5b6 NS-903: parity asks hsr's own kernel verify, and hsr fails a pin whose spec is not there
- 1d74649d NS-904: a file with Windows line endings is written as one with Unix endings is
- 5e13a3ba NS-914: a landing that waits for the machine's slot goes before a lane's own run, which says for whom it waits
- 83df9283 File NS-914 into S-41
- 765512c2 Two notes from today's landings
- 113048c8 Land NS-912 NS-911 NS-908 NS-907 NS-906 NS-905 NS-892: close their register items
- 06f276e4 Filing names the fault of a provider that was not read, and the lists of commands know the new ones (part of NS-905, part of NS-907)
- f92cd8bf The same words are one item, a part the map lacks is refused, and a decision closes what it settles (part of NS-905, part of NS-906)
- 30ce8599 NS-912: a flag that lost its value is refused by every command, and words that begin with dashes go after --
- 2ad52881 --root after the command is taken, and register add refuses a priority that is none
- 61fa1920 NS-911: The check that proved is true stops a run that a break made endless, and counts it as failed
- fbf42e24 NS-908: hs asks the network in six files and no other, held by a test; hs sprint says that its retro asks GitHub; the design gives make to needle
- b2137cbc NS-907: hs help begins with what a person would say: note, bug, feature, decide; then know, do, look around, set up
- db192867 NS-906: hs decide "a sentence" writes a decision down as a record of its own
- 1fca788c NS-905: hs bug and hs feature: say it in a sentence and it is an item
- 5f4b2933 The check that proved is true breaks code again: it put back every break once half of what can be proved starts hs (part of NS-881)
- 0621de65 What a spec may start and still be reused is written down, and a slow machine's "1m ago" is no fact to compare (part of NS-881)
- 8919f1f3 Five verbs, proposed: note, bug, feature, decide and make, where a note lives, and what make would ask of hs
- 3e6256a4 (part of NS-896) the check tool runs everything only when asked to with all
- 7851a2af NS-892: the warehouse keeps a commit's time in UTC, as every other time in it, so that SQL compares them rightly
- 17af6c1b File NS-912 to NS-914; the tester's four into S-41
- 3e85c8b9 File NS-905 to NS-911, said in a sentence each; five of them and NS-892 into S-41
- 00514e79 Land NS-900 NS-899 NS-898 NS-897 NS-896 NS-895 NS-894 NS-886 NS-885 NS-881 NS-888 NS-902 NS-889 NS-887 NS-884: close their register items
- 8b0e35c0 NS-900: which of hs's own features nobody here uses is asked with one script, and the log notes a report's own words
- 44b60f86 (part of NS-899) hs facts report commands counts the calls over MCP beside the native ones
- 7fa04c42 (part of NS-896) a refusal of a word still says the tool reads only
- e4dc8d33 (part of NS-894) the MCP restart relay lives with the server, and the starters of hs name it
- 1905196c NS-899: calls over MCP are noted in the invocation log, marked as coming by MCP
- 4a636c68 NS-898: an MCP call that runs something says it is under way, and run_capability ratchets and measure start no suite
- 8976dbae NS-897: a short MCP answer fits about 9,000 characters however large, and says what was cut and how to get it
- 20e1bb23 NS-896: the inner loop can be reached over MCP: a check tool, repo's reading words, and a refusal that names what is allowed
- 52751533 NS-895: the pins and ratchets tools answer with how many hold and which do not and why, not with their stream of events
- ee64a9cb NS-894: hs mcp starts a fresh server once its own code has changed, with the same grants and held to the first .haystack
- 87ac029f NS-886: A release's new version number no longer voids every recorded run: package.json counts as bun reads it
- 517ce119 NS-885: A recorded spec that starts hs stays proved after a commit: the recorder hands a started hs its revision
- 2c573ea7 The shell reader keeps only what earns its place (part of NS-881)
- 61c55902 NS-881: a recorded run is reused where a spec runs a system program, or a plain shell line, in a directory of its own
- 41045264 NS-888: The native hs hands a register or map with a fault to the TypeScript hs, and both read Windows line endings and a byte order mark alike
- 9b84333f NS-902: hs check with a budget never waits for the machine's slot: it runs beside whoever holds it, on half the workers, and says so
- 19c2cdeb NS-889: hs news and hs repo rank the domains without counting their lines, while git reads the log: 1.5 s to 0.9 s on a large repository
- a5ba4967 (part of NS-889) hs repo at-stake asks git and judges the specs once, from 2.1 s to under 1 s on a large repository
- 9a1562ff NS-887: an undone edit, or a neighbour's lane, no longer costs a spec its proof
- 9761601b NS-884: hs check --changed leaves a spec out only where it is proved
- 85a88a70 File NS-900 into S-41: which of our own features nobody uses
- 8302baa0 File NS-894 to NS-904: what driving the project through MCP showed, and a budget that waits for the slot; seven into S-41
- be3c187a File the architecture review's findings, NS-885 to NS-893: five into S-41
- 8986b6d9 File NS-884: hs check --changed can pass over a red spec; into S-41
- 5987bbdc Land NS-883: close its register item
- 6fb51cb5 NS-883: a suite's report is kept with its pass, so hs check does not run again what has just passed
- 77adad91 File NS-883: hs check runs again what the suite just passed, because its report is not kept; into S-41
- 18897015 Land NS-859 NS-882 NS-880: close their register items
- ab04a2f4 NS-882: every number at once is a look: hs measure starts no suite to read one from
- 1bec0045 NS-880: hs check and hs proofs say how many specs can never be reused, and why
- f16cc9cb NS-859: the suite runs as CI runs it, here and in the landing gate, and writes a report that hs check reads
- 41a0bff8 File NS-882: a bare hs measure starts the whole suite and says nothing; into S-41
- baa5dbce Close S-40 with its review, and plan S-41: a check runs only what a change can have broken
- f7e3c0a5 v0.5.1's notes in the changelog, as published

## v0.5.1 (2026-12-24)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.5.1/install.sh | sh`

A patch: nothing a script reads was renamed or taken away. Three answers differ from 0.5.0, and they are said first.

**If you upgrade from 0.5.0:**

- `hs pins` finds a test that takes a condition before its name: `test.skipIf(…)("name")`, `test.if(…)`, `test.todoIf(…)`, and a test under `describe.skipIf(…)("name")`. 0.5.0 called these gone, or left the describe's name out. If you changed a pin to suit that, give it the name `bun test` prints.
- `hs check` says of a promise whose test skipped itself that it is not proved, under `skipped`, where it said that the promise does not hold. It still exits 1. In `--json` it is under `skipped`, and no longer under `broke`.
- What `hs check` finds, `hs pins`, `hs verify` and `hs readiness` now know. A pin that failed in `hs check` fails `hs verify` until it passes again.

**New:**

- `hs land LANE --dry-run --no-gate` says in about a second what would refuse a landing, without running the gate.
- `hs check --changed` also runs a spec that was seen to read the file you changed, where that spec started a program hs could not follow. Before, only its imports counted, so it could be passed over.
- `hs proofs` can call more specs proved, so `hs check` and `hs proofs due` run fewer: a spec may now ask git for a setting, work in a git repository of its own, or copy a folder, and still have its last run reused. If your test setup asks git who commits, none of your runs could be reused before. Record them once more to gain by it: `hs proofs run all`.
- When your suite leaves a report, `hs check` compares its test names with those hs reads from the specs, and lists any that differ.
- When a failed landing was a stack of lanes, hs names the top lane to land in its place.
- Nine commands moved into the ones they belong to, so `hs help` lists 46 where it listed 54. Each old name still works, and `hs help NAME` gives its new one: `pin NAME` is `pins NAME`, `ratchet NAME` is `ratchets NAME`, `trend` is `ratchets --trend` or `measure NAME --trend`, `lease` is `lane ids`, `handoffs` is `notes handoffs`, `recon` is `repo areas`, `profile` is `capabilities profile`, `ideas` is `help ideas`, `guru` is `register paths`.

The items below are named by the fault or the wish each one began with. Two of the twelve commands named in NS-839 stay (`explain`, `validate`), and `metric` is hidden and still works.

### Enhancements

- NS-839: Fold twelve commands into the ones they belong to and drop `metric`, each old name still working and naming…
- NS-871: When a batch fails and its lanes are a stack, the landing says so and offers to land them as one: a stacked…
- NS-872: A page that the fast reader draws is changed in both at once: the lane's quick checks run parity whenever a…
- NS-873: `hs land LANE --dry-run` runs the whole gate before it answers: it can also say only what a landing would…
- NS-874: The names hs reads from a spec are compared with those bun reports whenever a run leaves a report, and a…

### Fixes

- NS-875: hs pins does not find a test that takes a condition before its name: test.skipIf(c)("name"), test.if and…
- NS-876: What hs check proves is not told to hs pins, hs verify and hs readiness: in a copy of examples/orchard, after…
- NS-877: hs check --changed passes over a spec that was seen to read the changed file, when that spec also started a…
- NS-878: hs check says a promise does not hold when its test only skipped itself: '1 of 44 do not hold … it was…
- NS-879: No recorded run of a spec is ever reused in this repository, so hs check and hs proofs due run every spec…

Commits since v0.5.0:

- 7cfec0a9 A spec that starts hs stays proved through edits elsewhere, and the check of proved breaks functions too (part of NS-879)
- 2b1679ff S-40's retro, its action filed as NS-880, and the baselines
- 176b989d Land NS-879 NS-872 NS-877 NS-878: close their register items
- f3a87436 NS-879: a recorded run is reused where a spec asks git a question, works in a repository of its own, or copies a folder
- 5faa1414 NS-872: a page that Rust draws is pinned to the one TypeScript draws, so a change to either runs the comparison
- 9a2539f7 NS-877, NS-878: a changed file a spec was seen to read is one it must run for, and a test that skipped itself breaks no promise
- c4af4b90 NS-879 is P2: slower, never wrong
- 43b07ce9 File NS-879: no recorded run is reused where a test setup asks git a question; into S-40
- 73cf63c4 File NS-877 and NS-878: what hs check --changed passes over, and a skipped test called broken; into S-40
- 34a4f610 Land NS-876 NS-839 NS-874 NS-875 NS-871 NS-873: close their register items
- 9b55ed2d A slow check's progress line is no fact to compare (part of NS-876)
- 10d35244 NS-876: hs pins, hs verify and hs readiness know what hs check proved, or found broken
- 43c26fe7 The folded recon and handoffs stay MCP tools, and hs pins as a tool takes no flag it would not read (part of NS-839)
- 721a24ea NS-839: nine commands fold into the ones they belong to, and each old name says its new one
- 5a0ce85f NS-874: hs check says which tests it reads in a spec that the suite's own report did not have
- 066e8618 NS-875: a test that takes a condition before its name is read, and the describe it is in
- 5e45e753 NS-871: a lane that fails under another built on it is told to land with that one, and one that lands inside it is not called a culprit
- 5ef538f1 NS-873: hs land --dry-run --no-gate says in a second what a landing would refuse, and runs no gate
- b6757eba File NS-876: what hs check proves is not told to hs pins; into S-40
- f76f33b6 Close S-39 with its review, and plan S-40: the landing says no early, and test names are read as bun reads them
- 5b04e9eb File NS-875: a test that takes a condition before its name is not found
- bb788c0e v0.5.0's notes in the changelog, as published

## v0.5.0 (2026-12-24)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.5.0/install.sh | sh`

**This release changes what `--json` prints.** That is why it is 0.5.0 and not 0.4.9. A pin on 0.4.8 keeps the old output.

**If a script reads hs's `--json`:**

- Every answer has one new key, `hs`: which report it is, of what, at which revision, and what could not be read. Every other key stays where it was.
- Nine reports that printed a bare array have it under `rows` now: where you read `.[]`, read `.rows[]`. They are `baselines`, `boundaries`, `kanban`, `lane`, `lease`, `notes`, `punchlist`, `trend` and `tutor`. So do `pin`, `ratchet` and `provider` with nothing after them, `validate`, `landing history`, `register similar`, and `register show` of several ids.
- `hs readiness` has plain names for where a capability stands. `broken` is now two: `urgent` (a P0 or P1 defect is open in it) and `failing` (a pin does not hold). `unproven` is `untested`, and `unbegun` is `unstarted`. An old name is refused, and the message says the new one.
- `hs mission --json`: `scope.open` no longer counts held items. What is left to do is `total - closed`.
- `hs register --state`, `--where` and `--by` read the state every report reads. An item whose initiative is held is `held` there, where it was `open`; its row's own word is left out of `--json`. `hs register show ID` still gives the row as written, and `register set --where` still picks by it. The kernel's `items` does the same.
- `hs pins` reads the tests of a JavaScript or TypeScript spec better. A template inside a template, or a quote in a regular expression, made it miss tests or put them under the wrong `describe`: a pin with the right name was called gone, and one with the wrong name passed. If a pin fails after you upgrade, take the name `bun test` prints. Still to come: a test declared with `test.skipIf(…)("name")` or `test.if(…)("name")` is not found, as in 0.4.8, and `describe.skipIf(…)("name")` is left out of the names of the tests in it.
- `hs domains NAME --json` gives that one domain, and refuses a name that is none. `hs baselines --json` exits 1 where a file is not valid JSON, as it already did without `--json`.
- `hs doctor WORD` refuses a word that is no check, with exit 2, instead of asking a model about it.
- `hs assess` and `hs check --changed` measure your change from the trunk, not from `origin/main`. They differ when your trunk has commits you have not pushed. `--base` and `HAYSTACK_CI_BASE` still decide when given.

**New:**

- Reports explain themselves. A front page that uses one of our words (pin, ratchet, gate, held) ends with a line that says what it means. `hs explain WORD` answers for any word a report prints.
- `complete = true` under a `[boundary.NAME]` makes a file that is in no module fail. Without it a new folder passes unchecked, and the report only counts it.
- `report = "junit"` on a support task that runs your tests: `hs check` takes a promised test from the report of the suite it just ran, and does not run its spec again. The task writes the report to `$HAYSTACK_REPORT`.
- A spec that names `target/release/NAME` is reached by an edit to the Rust crate here that builds it, in `hs assess`, `hs check --changed` and `hs repo at-stake`.
- `hs release` makes a release with an item tagged `#breaks` a minor version, and says which item it was.

The items below are named by the fault each one fixed.

### Enhancements

- NS-845: One reserved key, hs, on every --json: report, about, at, says, verdict, gaps, next, beside the keys there…
- NS-846: Commands return a Report and do not print: five kinds (board, list, card, verdict, act), each with its…
- NS-860: A lane finds the tests its change can reach in e2e and the conformance contract too, with hs check --changed…
- NS-861: Every report that says how good or how whole its answer is takes that from the rows or the receipt it…
- NS-864: A report explains itself: every status word on the front page of a command is plain English or is explained…
- NS-868: hs release calls a release that changes what --json prints a patch: it knows a sprint and a mission's close…

### Fixes

- NS-851: Two counts under one word (Kyrie, 960c3e978). `hs atlas startup` says 66 of 116 delivered and `hs readiness…
- NS-858: hs doctor takes a misspelled check for a question: one word that names no check goes to the local model, and…
- NS-862: hs readiness does not say what it means (the owner, 24 December). On Kyrie at 960c3e978 it prints "2 of 192…
- NS-863: Capability is three things: a line of the feature map (hs atlas, hs readiness), a command built into hs (`hs…
- NS-866: A boundary passes with a tick while a whole new folder is in none of its modules, so nothing it imports is…
- NS-867: hs register --state, --where and --by read the state column and leave out what an initiative holds, so they…
- NS-870: hs pins calls a test gone that is there: a template inside a template, or a quote in a regular expression…

### Friction

- NS-841: Where a ratchet reads the whole suite's output, `hs check` runs the pinned specs twice: once inside that…

### Other

- NS-865: Ratchet zero (the owner, 24 December): no two files of hs import each other (four pairs do), nothing hs…
- NS-869: The longest functions are taken apart, each into steps with a name: land() was 461 lines and the landing…

Commits since v0.4.8:

- 09be48e9 A slow check still leads with its verdict, and three commands load their parts when they are run
- 317d5438 S-39's retro, its four actions, and the baselines as they are now
- 173df6a9 Pin NS-867: main's hs can see its test now
- 7740fcaa Land NS-870 NS-867 NS-841: close their register items
- f48594c2 NS-867's pin follows the reader that can see its test (NS-870): a landing judges by the hs that main has
- 421d9120 The names of tests are matched where they are read, so hs check's report does not load the store of proofs (part of NS-841)
- f30ae368 Source lines may reach 40,500, for the functions taken apart; those of 80 lines or more are 26 of 36
- fc75e694 NS-869: stats() is one function for each section of the report, gathered in the order it was
- e2cf3d7c NS-869: a reading of what is so now is one method for each source, and currentOf says which run and in what order
- df7a4af9 NS-869: lint is one function for each family of findings, called in the order they are reported
- 245b1e7a Pins for NS-841, NS-860, NS-867, NS-869 and NS-870
- ccf9e035 NS-870: a template in a template or a quote in a pattern no longer hides a spec's tests or puts them under the wrong describe
- 4561ab6d The lists of files in .haystack hold one file to a line, so that two lanes that each add a file do not conflict
- 244e0180 NS-869: hs register is a file of its own, one function for each of its verbs, and the kit every command loads is 670 lines down to 385
- 5cc06390 NS-869: each of the kernel's larger operations is a function of its own
- a9114070 NS-867: the register listing reads the state every report reads, so an item its initiative holds is held there too
- 3c142b92 NS-841: hs check takes a promised test from the report of the suite it just ran, instead of running its spec again
- 40c9c151 Land NS-869 NS-860: close their register items
- c83d6825 NS-860: an edit to a Rust crate reaches the specs that name the program it builds
- cf99db2c NS-869: the warehouse is filled by one function for each of its sources
- 5fcb95da NS-869: the plan's score, what an item opens and each initiative's view are functions of their own
- 5b664b3c NS-869: the MCP server's tools are three lists: those that read, those a grant opens, and the one that runs a capability
- 388cadfc The sprint's close names hs release --apply, which works out the version: it said 0.4.9 where hs release says 0.5.0
- 8791763b NS-869: hs sprint is one function for each of its parts, and what a sprint needs to close is in one place
- 49d8e783 NS-869: a run of the landing queue is one method per decision, and what it asks of trunk, CI and the remote is a file of its own
- ab9053a7 A ratchet counts the functions of 80 lines or more: 36, and it may only fall (NS-869)
- 959180b4 NS-869: land() is one step after another: the batch, its judgement, what it loosens and the record it leaves are files of their own
- 3e300993 Note: held_by flipped between two reads under load
- 5efd6ea4 File NS-870: the reader of a spec's tests misses some and misplaces others
- cfeae1f2 NS-867 changes what a script reads: #breaks
- 12018dce Take NS-860 into S-39
- 8fd02be4 File NS-869, and take NS-867 and NS-841 into S-39
- 0e6a9e47 Land NS-864 NS-863 NS-858 NS-861 NS-865 NS-846 NS-866 NS-868: close their register items
- 781dfaae NS-868: an item tagged #breaks makes the release a minor, and the notes leave the register's tags out
- 4a635a37 The test of kept copies does not count what a slow read says of itself as a difference, and shows where two answers part
- 6340c6b5 NS-866: a boundary may ask that every file it reads be in a module, and fails when a new folder is in none
- 3bc54ce4 NS-846: hs domains WORD --json refuses a word that is no module and answers for the one named; hs baselines --json exits 1 where a file is not valid JSON
- 1144cac8 A ratchet counts the calls of console.log outside the drawing: 321, and it may only fall
- 31695be8 hs kanban, lane, notes, decisions and handoffs return a report for their lists
- c3e3808f hs epics, streams and punchlist return a report and print nothing themselves
- 060befe2 hs trend, baselines and domains return a report and print nothing themselves
- c5c06e13 A command may return a report, which one place draws, writes as JSON and takes its exit code from
- 1e8bc66b NS-865: Unused locals, unused parameters and a path that returns nothing are type errors
- 646c2f0e Nothing hs's listed commands show is out of plumbing's reach: hs state asks the new store table
- 23e0c19a No two files of hs import each other: the largest knot is 0
- ec0d2d89 NS-861: the shared facts tell urgent defects from urgent items, and specs not proved from specs this change needs
- cbcf8c98 a test asks the reports that share a fact for it, side by side, and names those that differ
- 14a3fc76 every --json answer names in hs.gaps a register file that is gone, and stats keeps no answer made without it
- 6852b480 a mission's open scope leaves out held items, which are still counted as left to do
- 9e9189f2 hs attention counts as open what every report does: an item its initiative holds is not
- c56a6232 hs assess and hs check --changed count a change from the trunk, as hs repo at-stake does
- 01d03149 NS-858: hs doctor refuses a word that is no check, and --json answers for the check that was named
- d9f3efb7 NS-864: a report says what our own nouns mean, where it uses one and has not explained it
- c0954686 NS-863: hs explain answers for any word a report prints, and a capability is a line of the feature map and nothing else
- 0358a9f6 Mark NS-845 #breaks: it changes what a script reads (the last commit said so and did not do it)
- d2d75789 File NS-868, and mark NS-845 as the item that breaks what a script reads
- 70f3e3b9 File NS-865 to NS-867, and take the first two into S-39
- 92fd74d0 Land NS-862: close its register item
- b915ed67 NS-862: hs readiness says what each state means where it counts it, and an urgent defect is no longer called broken
- 86d57e07 Land NS-851 NS-845: close their register items
- a784a2ea NS-845: what reads hs's JSON reads the envelope, and the Rust reader prints it
- 8fc2dc3a NS-845: every --json begins with one hs key, and a list is under rows
- e12c1855 NS-851: done and delivered are two words for two counts, and nothing measured has no tick
- b5f35412 Open S-39: one JSON shape, and reports that explain themselves; NS-862 to NS-864 filed
- b73d825e The notes of v0.4.8 say what changes for a script that calls hs

## v0.4.8 (2026-12-24)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.4.8/install.sh | sh`

**New: `hs check`** says whether everything your feature map promises is true. It runs what `hs verify` judges, then the specs the map names, and says which promises do not hold, with the failing test and its error. `hs check --changed` runs only what your edit can reach; `--within 60` stops at a budget and says what it left out.

Also new: `hs repo at-stake --within SECONDS` names the specs to run first, nearest your edit and cheapest first. It needs kept test times (`[assess] timings`).

**If a script calls hs, look at these:**

- `hs ratchets` and `hs ci` no longer start a test suite to read a number from it. Where that task has not passed on the files as they are, the ratchet is unknown and the exit code is 1. Add `--run` to run it. In CI (`CI` set) nothing changes.
- `--json` prints JSON, or exits 2 with the reason on stderr. `support`, `pin`, `ratchet`, `initiatives` and `profile` with nothing after them print JSON where they printed prose; `ideas`, and `plan` with nothing to size, refuse the flag.
- In a folder with no `.git` and no `.haystack`, hs exits 2 instead of answering from the folders beneath it.
- `hs doctor CHECK` exits with that check's own result.
- A command that reads a provider says so when the provider fails, instead of answering as if there were no items.
- If you merge ratchet files with `hs register merge --ratchet`, add `--bar origin/main:%P` to the git driver: a number the trunk itself loosened then no longer stops a rebase.

The items below are named by the fault each one fixed.

### Enhancements

- NS-823: hs decides in about twenty places by hand whether an item is open, and some leave out what its initiative…
- NS-824: The copy of Kyrie is of 22 December: bring it to their main at the start of each sprint, ask every report…
- NS-825: hs repo at-stake names no spec where none has been recorded: on Kyrie an edit of src/campaign/items.ts says…
- NS-833: `hs check` (the owner, 24 December): one command that runs every gadget (register, pins, ratchets…
- NS-844: One drawing for each widget (count, share, held, trend, verdict, rows, span, text) in frame.ts: four…

### Fixes

- NS-826: hs register merge --ratchet stops a rebase on a number the trunk itself loosened: base 10, trunk 12 (ruled…
- NS-827: Where a provider fails and none of its results was ever accepted, some commands answer as if the repository…
- NS-828: hs register merge --ratchet lower judges every number as one that may only fall, also one whose record says…
- NS-829: In a folder that is no git repository and has no .haystack, hs answers as if it were one, from whatever lies…
- NS-830: A gate that fails on CI names the failing test and not what it said: `digest` in `anatomy.ts` keeps only the…
- NS-831: `hs next` files an open P0 under `learn` when it is in no sprint, so a repository without sprints never gets…
- NS-832: The brief on an item buries the file its words name: `hs context NS-830` puts `anatomy.ts`, named in the…
- NS-834: One change, three answers to what it touches. Reproduction, with .haystack and src/campaign/items.ts changed…
- NS-835: Three counts of the same mission targets: on 24 December `hs stats` said 4 of 9 hold, `hs mission` 7 of 9 and…
- NS-837: A command's `acts` is not held to what it does: ratchets, ci, gate and verify run what .haystack declares…
- NS-838: Our own suite writes to the log of commands run: more than half of its 4,489 lines from 22 to 24 December…
- NS-840: On a provider's map no promise could ever count as proved: a provider names a nested test `group test`, the…
- NS-842: `test/unread.test.ts` "every reading command names the fault of a provider that gave nothing" (NS-827) fails…
- NS-843: Seven commands take --json and print prose with exit 0: support, plan, pin, ratchet, initiatives, profile and…
- NS-848: Under GitHub Actions bun writes a test file's header as `::group::a.test.ts:`, which failedTests does not…
- NS-849: hs repo at-stake leaves out what no record settles. On Kyrie at 960c3e978, with one line added in…
- NS-850: Four answers contradict themselves or another report (Kyrie, 960c3e978). `hs ci --base HEAD~3` says "`hs…
- NS-853: hs check says that the register, pins, ratchets and boundaries hold whatever its verify gate judged. With…
- NS-854: A count over a partial register does not say so. With two committed register files, one of them moved away…
- NS-855: A report over nights and its coverage can be about different runs. With three good nights on main and three…
- NS-856: Facts brought up to date differ from rebuilt ones where a results file of the CI mirror went or came back.…
- NS-857: A repository's own report can break what the one it stands in for declares, and a view leaves the row out…

### Friction

- NS-836: `hs ratchets` and `hs ci` read like reports and run whatever the ratchets measure, here the whole test suite…
- NS-852: When a test that no promise names fails in a spec that hs check ran, hs check prints…

Commits since v0.4.7:

- 492b826 Close S-38: the retro, its three items, the baselines; NS-858 filed
- 32f32b7 Land NS-853 NS-854 NS-855 NS-856 NS-857: close their register items
- cf1d0e6 NS-853, NS-854, NS-855, NS-856, NS-857: an answer and what is said of it come from one reading
- 4b062da S-38: take on the five findings of an outside review
- e61ebc6 Land NS-852 NS-849 NS-850 NS-838 NS-837 NS-835: close their register items
- 7ae093f NS-837: every command says what it does, and a test watches that it does
- 21a0e54 NS-835: one judgement of a mission's targets, so every command gives the same count
- 83836e0 NS-838: what our tests and tasks run here is not counted in the log of commands run
- fcbb0d1 NS-852: hs check says which unpromised test failed, and why
- 09c1733 NS-849, NS-850: at-stake runs what assess requires, and four answers stop contradicting themselves
- fa3b924 S-38: take on NS-835, NS-837, NS-838; what NS-841 would need
- 5e93034 S-38: take on NS-849, NS-850, NS-852; NS-851 filed; the envelope's design is accepted
- e34136c Land NS-844: close its register item
- 87f1350 The suite starts its slowest files first, by their kept times (part of NS-825)
- 2402b92 NS-844: one bar and one title order for every report
- f30d396 S-38: take on NS-844
- e795774 Land NS-834 NS-836 NS-843 NS-848: close their register items
- babc91a NS-843, NS-848: --json is JSON or it is refused, and hs reads the test headers CI writes
- 1098231 NS-836: hs ratchets and hs ci start no test suite to read a number from
- 96eb88b NS-834: one answer to what a change reaches: hs assess, hs ci and hs check --changed
- 7b07552 File the test header CI writes that hs cannot read
- 79f258e Propose one envelope, five kinds of answer and eight widgets; file the steps
- 883209f S-38: take on NS-836
- b4156f0 Land NS-842: close its register item
- 4d5cc74 NS-842: hs stats never keeps an answer made without the register
- 6bb6ddd The provider guard's failures have a cause: hs stats keeps an answer made without the register
- 267762a Land NS-833 NS-840: close their register items
- ee8d461 NS-833, NS-840: hs check says whether everything the feature map promises is true
- 75b73d7 File the provider guard that fails now and then
- e81cd26 File the defect and the friction hs check turned up
- aa216ac Land NS-832 NS-831: close their register items
- ddd2ec0 The repository's own plan, where it has one, ranks its P0s before hs next does (part of NS-831)
- efed65c The inventory of every command: what each answers, and whether it earns its place
- 44a21c7 NS-832: the brief on an item leads with the files its words name, and their tests
- c31a4ce NS-831: an open P0 is a fix step in hs next, sprint or no sprint
- 72caff9 Land NS-830: close its register item
- 9655626 NS-830: a gate that fails says what the test said, not only its name
- ac88bbb File NS-831 to NS-839: what the inventory of every command found, and hs check
- 808d12b Land NS-829: close its register item
- 09b49cb Our own suite's times are kept, so at-stake --within can choose; the speed rule is tested on given times (part of NS-825)
- 8ba9717 NS-829: a folder that is no repository is refused, never answered from what lies beneath it
- 1f7db24 File NS-830 into S-38: a gate that fails on CI does not say what the test said
- 3527069 File NS-829 into S-38: a folder that is no repository is answered from whatever lies beneath it
- 8d62781 Land NS-827 NS-826 NS-828 NS-825: close their register items
- d9010b0 NS-827: a provider that fails is named by every command that reads, never taken for an empty register
- 20760a7 NS-826, NS-828: a merged ratchet is judged by its own direction, and by the trunk's value where that is given
- d23b64f NS-825: hs repo at-stake --within SECONDS names the specs nearest an edit whose kept times fit
- 762efa9 File NS-827 and NS-828 into S-38: a failed provider passed over in silence, and a floor merged as a ceiling
- 377c419 Land NS-823: close its register item
- 426be05 NS-823: a mission's asks say left too
- 1a5b552 NS-823: two tests said the old count
- ec577d0 NS-823: one function says what is open, and a test finds a count made by hand
- 0e3adb6 Close S-37 on v0.4.7 and open S-38: what to run for this edit

## v0.4.7 (2026-12-24)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.4.7/install.sh | sh`

### Enhancements

- NS-809: scripts/adopter-times.ts leaves out hs ci, assess, news, doctor and readiness, and keeps no answer: it reads…

### Fixes

- NS-810: A lane, the landing gate's worktree and a throwaway worktree run the main checkout's workspace packages, not…
- NS-811: Where a provider keeps the register, hs stats --json, mission, decide, punchlist and the sprint retro say…
- NS-812: hs doctor takes 0.69 s on a copy of Kyrie, twice what hs stats takes there: it asks git for the status three…
- NS-813: hs boundaries and hs assess lose an import of a folder and one of ./x.js that is x.ts: the first is said to…
- NS-814: hs assess takes 1.0 s and hs ci 1.2 s on a copy of Kyrie: each opens all 4,948 source files to read what they…
- NS-815: hs recon leaves out source files and does not say so: it reads the first 3000 in order of name and none over…
- NS-816: One word stands for two numbers: on the Kyrie copy "open" is 1765 in hs stats, hs kanban and hs readiness and…
- NS-817: hs stats proof and hs tutor do not see the pins and the map a provider gives: on the Kyrie copy hs stats…
- NS-818: A report of nothing reads as a report that all is well: hs ratchets prints "✓ ratchets passed" where none is…
- NS-819: Pins that a provider gives are left out where hs asks the map for its pins: on the Kyrie copy hs register…
- NS-820: An item from a provider is explained as a row of a file: hs register show says "no state column: read from…
- NS-822: hs stats register calls the age of 583 of Kyrie's 1765 open items unknown, though the oldest version kept of…

### Other

- NS-821: No test asks every reading command of one register kept twice, in files and by a provider, and fails where…

Commits since v0.4.6:

- 0e3dec8 Close S-37: the retro, its two items, the baselines; the twin test does not judge which check ran last
- df8ffdd Land NS-821 NS-819 NS-820 NS-822: close their register items
- 16d9b78 NS-821: every reading command is asked of one register kept in files and given by a provider
- 4f40101 NS-819: a provider's pins are pins to register show, the kernel, MCP and hs proofs
- d799069 NS-820: an item from a provider names its provider, and is explained by what the provider gave
- a52ae7e NS-822: what the oldest version kept already held is a fact, so an item's age there is a bound and not unknown
- 66d4138 The test of NS-697 looks for its own provider's note, not the first that any test left
- d1d275d File NS-819 to NS-822 into S-37: what asking twin repositories found
- 66ba299 Land NS-816 NS-817 NS-818: close their register items
- 201099e NS-816: one word, one number: open leaves out held work everywhere, and a file's kind is one rule
- 286e9c6 NS-817: hs stats proof and hs tutor see a provider's pins and map
- b3c2d8a NS-818: a report of nothing says so
- 906dd82 File NS-816, NS-817 and NS-818 into S-37: what reading every report on the copy of Kyrie found
- 250ec62 Land NS-815 NS-814 NS-813: close their register items
- 7becfd1 NS-815: hs recon counts every source file
- 4081bcf NS-814: hs ci and hs assess ask git what changed once, and at once
- 2c9415d NS-813: an import leads where bun takes it, and what a file imports is read once
- 8ab5af4 File NS-813, NS-814 and NS-815 into S-37: what asking every report on a copy of Kyrie found
- e1bf11b Land NS-809: close its register item
- d4c89ec NS-809: only what hs takes is asked
- 6f68aa0 NS-809: every report of hs is asked on an adopter's clone, and what it says is compared with an earlier hs
- 139e790 Land NS-811 NS-812 NS-810: close their register items
- a64d442 Pin what NS-810 and NS-811 hold
- c0a4e60 NS-811: one place to ask for the register's past, and a provider's is read there too
- 9297e04 NS-812: hs doctor looks at git once for the whole round
- 0c00eff NS-810: a worktree runs its own workspace packages, not the main checkout's
- 2d3b4b4 Close S-36 on v0.4.6 and begin S-37: what hs says of a working copy or a provider's register is true

## v0.4.6 (2026-12-24)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.4.6/install.sh | sh`

### Enhancements

- NS-800: `hs land` tells a pin that moved (same claim, same proof, another capability) from one that is gone, in what…
- NS-801: Nothing says which conditions of a goal nobody has begun on: hs mission shows a target that does not hold…
- NS-807: hs news says nothing of what landed where the repository lands by its own procedure: on a copy of Kyrie, `hs…

### Fixes

- NS-802: hs ci says every item of a provider register was "added" since the base, because it reads the base from files…
- NS-803: hs register history ID on a provider register says "added before the last 0 commits of the register (history…
- NS-804: hs assess says a provider proved a promise "at this revision" for a file edited since: both read…
- NS-805: The next step hs gives for a provider pin that does not hold is one hs refuses: on a copy of Kyrie `hs…
- NS-806: hs doctor says "0 filed, 0 closed this week" where the week is only partly known: on a copy of Kyrie, whose…

### Other

- NS-799: 48 pins are filed under capabilities other than the one they prove (hs next, hs facts, hs proofs and notes…
- NS-808: No test here drives hs over a repository whose register and pins come from a provider, so NS-802 to NS-806…

Commits since v0.4.5:

- a9334a8 S-36's retro and the baselines it closes on
- 284efdd Land NS-807 NS-808 NS-802 NS-803 NS-804 NS-805 NS-806: close their register items
- 79446e5 NS-807: the test does not ask about a second that is still going on
- d6a6b79 NS-808: every step hs advises is followed, on a repository of its own kind and on one with a provider
- 498c563 NS-807: hs news says what reached the trunk where hs landed nothing
- 773c271 NS-802 NS-803 NS-804 NS-805 NS-806: what hs says of a provider's register and pins is what it knows of them
- 92abe5b Plan NS-808: a repository with a provider in our own suite
- bbca2d1 Plan NS-807: news of what landed, whoever landed it
- 777fd09 Plan NS-805 and NS-806: advice hs refuses, and a week it cannot see
- 466df5f Plan NS-804: hs assess calls an edit proved by a provider that never read it
- af6ccb1 Plan NS-802 and NS-803: a provider's register is compared with nothing, and called new
- 4132f7d Rule on seven open design questions: what is built stands
- a77045f Land NS-799: close its register item
- 4ac8939 NS-799: 48 pins are filed under the capability they prove
- e7a3bee Land NS-801 NS-800: close their register items
- a4a8507 NS-801 NS-800: hs mission path says what stands between here and the goal, and hs land tells a pin that moved from one that is gone
- 4950d32 Close S-35 on v0.4.5 and plan S-36: the way to a goal

## v0.4.5 (2026-12-24)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.4.5/install.sh | sh`

### Enhancements

- NS-790: A report that joins what specs read does it after the files asked about, in that order: the other order…
- NS-792: A boundary says how many files it read, how many are in a module, in none, and import something, and lists…
- NS-795: hs readiness shows the measures a repository chooses beside its own counts, each with its unit, its source…

### Fixes

- NS-791: hs next says "CI on trunk failed" from an answer kept about a commit seven behind, whose fix has passed: an…
- NS-793: One forbidden import that closes a cycle is reported among the hundreds of allowed imports the cycle catches…
- NS-794: Nothing in hs says that a GitHub issue is open that no item answers: two requests of an adopter waited…
- NS-796: hs readiness counts capabilities that were retired: pals, page and others left with needle, and hold our own…
- NS-797: hs next says "nothing needs you", hs doctor "register readable" and hs readiness "no register" when the…
- NS-798: hs readiness measures refuses when the register was not read, though it shows only the measures a repository…

Commits since v0.4.4:

- e0fc7b6 Place NS-800 and record it; the close lints after the retro
- 19fa2c8 S-35's retro and baselines
- 512cfe1 Land NS-798: close its register item
- 276ecdb NS-798: the measures a repository shows are answered when the register was not read
- 841e515 File NS-798 and NS-799; NS-798 joins S-35
- 0a31300 Land NS-797 NS-796 NS-795 NS-792 NS-793: close their register items
- f52e7d6 NS-797: a register that was not read is never answered as an empty one
- 4c9641b NS-796: the feature map says what is retired, readiness leaves it out, and living parts are no longer filed under Retired
- fb788c3 NS-795: hs readiness shows the measures a repository chooses, dated by their source
- 1079e20 NS-792 NS-793: a boundary says what it read, and which import is the wrong one
- 52cd631 File NS-797 and add it to S-35
- f4e2013 Land NS-794 NS-791 NS-790: close their register items
- 756b310 NS-790: a report joins what specs read in one order only, and a test holds it
- 4022a52 NS-794 NS-791: hs says which open GitHub issues no item answers, and that a red trunk was red some commits ago
- 272eae6 Close S-34 on v0.4.4 and plan S-35: what Kyrie's lead asked for

## v0.4.4 (2026-12-24)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.4.4/install.sh | sh`

### Enhancements

- NS-783: A test records an adopter-sized repository for the first time, with nothing kept, and most of its specs are…
- NS-784: hs land refuses a lane with a commit whose subject says nothing (a character or two, wip, tmp, an unsquashed…

### Fixes

- NS-785: hs next and hs lane list count a lane's commits from its recorded base, so one that was rebased, or that took…

### Friction

- NS-789: a gate prints '✓ repo:test 0.0s' for a task that an earlier step of the same gate ran, or whose last pass was…

### Other

- NS-781: hs context fills and reads a table of every word of every item, pin and file to use the few words asked…
- NS-782: hs repo at-stake and hs proofs look at 18,000 recorded files, folders and patterns one at a time to say what…
- NS-786: hs proofs keeps the 35,000 inputs of an adopter's records as 2.2 million numbers: 15 MB of JSON read, and…
- NS-787: hs context PATH takes 0.43 s and hs repo at-stake 0.38 s on the largest adopter's copy: one query scans the…
- NS-788: hs facts report begun, which hs sprint plan asks, takes 0.68 s on the largest adopter's copy: 0.51 s is…

Commits since v0.4.3:

- e212c27 S-34's retro and baselines
- 803ed63 Land NS-789: close its register item
- 23ff009 NS-789: a gate's line for a step that was not run now says whose pass it is
- 27f2b2f The test of the kept trunk check has commits of its own (NS-787)
- 43bc4d3 File NS-789 and add it to S-34
- a311aaf Land NS-788: close its register item
- 853e9d6 NS-788: an item's row says which others its text names, and hs facts report begun asks that
- 29b4ecf File NS-788 and add it to S-34
- ba2c680 Land NS-783 NS-786 NS-787: close their register items
- 7cec0ae NS-786 NS-787: records mark their inputs with bits, and a brief asks git and the register once
- ef8b9b5 NS-783: a repository of an adopter's size is recorded once, from nothing, and its specs are proved
- f79d8ff File NS-786 and NS-787 and add them to S-34
- 08e6cca Land NS-782: close its register item
- d3d72cf NS-782: a listing or a pattern is found again only when a folder it was found in moved
- 236b981 Land NS-781 NS-784 NS-785: close their register items
- 34dc551 NS-784 NS-785: a commit that says nothing does not land, and a lane counts its own commits
- fbebd9b NS-781: hs context is given the words it asks about, not every word there is
- ecc5ee3 Close S-33 on v0.4.3 and plan S-34; file NS-785

## v0.4.3 (2026-12-24)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.4.3/install.sh | sh`

### Enhancements

- NS-768: A command that a report prints is printed whole or not at all: a test reads every hs command on every front…
- NS-769: A report with nothing declared answers and exits 0, whichever report it is: hs domains still exits 2 #retro
- NS-770: Reports compose: a relation says its row, key, source and scope, a report declares its columns, and a plan…
- NS-771: hs repo nightly is a plan of two reports, and hs's own boundary check stops a view from importing anything…
- NS-772: hs repo at-stake: what my edits reach, in one screen: the specs recorded as reading them, the pins those…
- NS-776: an edit at a module's top level (one added constant or export) makes every spec that loaded it run: in 41…

### Fixes

- NS-777: hs proofs calls a spec proved after a change to code that a program it starts runs: bun's resolve hook is…
- NS-778: hs proofs does not see a new file that takes an import over: with ./a loaded from a.ts, adding a.tsx beside…
- NS-779: on a clone with no records, hs proofs run calls nearly every spec one that must run: a folder's names before…

### Other

- NS-773: hs attention asks git its questions one after another: 0.41 s of its 0.67 s on the largest adopter's copy…
- NS-774: hs facts report at-stake takes 0.7 s on the largest adopter's copy: the query, the judging of records and one…
- NS-775: hs context ITEM takes 0.67 s on the largest adopter's copy: its queries, the filling of its tables and git…
- NS-780: hs repo at-stake and hs context ask git one thing after another, and walk the files for git status twice at…

Commits since v0.4.2:

- eb9132f S-33's retro
- 93ba0c7 Ratchets for S-33's landings
- 3fbda84 Land NS-780: close its register item
- 265e298 NS-780: git answers what a report asks together and once, and a script checks that proved is true
- 5e87816 NS-780 and NS-781 have their capability
- 01190b9 File NS-781 and NS-782; NS-780 says what was measured
- 1a0a863 Land NS-776 NS-778 NS-779: close their register items
- 2ace80c NS-776 NS-778 NS-779: a changed member concerns the specs that ran code naming it, and a first run can prove
- e5b40cc File NS-780 and add it to S-33
- 5d37fd7 File NS-779 and add it and NS-778 to S-33
- dc14826 Close NS-775: it landed as 85ee5926, whose subject was lost
- 1187f88 Land NS-777: close its register item
- 3731395 NS-777: a program a spec starts counts with everything it imports, extension or not
- 85ee592 x
- 67895a9 File NS-778
- b492c01 File NS-777 and add it and NS-776 to S-33
- 4eb370f Land NS-774: close its register item
- 9e71daa NS-774: hs repo at-stake looks a changed file up in what was read, reads the records once, and lets git answer beside the rest
- 551182a Land NS-769 NS-768 NS-770 NS-771 NS-772: close their register items
- a67fe5b NS-770 NS-771 NS-772: hs repo at-stake says what my edits reach and what to run; it and nightly are plans of named reports, and a view can ask nothing else
- 3df9fe0 NS-769: with nothing declared, domains and streams answer and exit 0
- 511a69c NS-768: a command a report prints is whole or not there
- 68a6bdb Raise the notional line limit to 38,500 for S-33
- e37c45e File what a top-level edit reaches
- e38ff02 Land NS-773: close its register item
- e11fbd1 NS-773: hs attention asks git each question once and together, 0.67 s to 0.26 s on a large repository
- 1804b50 S-33's plan: two commands on reports that compose, and the slowest readers in half the time
- 720beee S-32 closed; S-33's plan: what a report tells you to run can be run

## v0.4.2 (2026-12-24)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.4.2/install.sh | sh`

### Enhancements

- NS-766: A report says its answer in one screen at any size of repository: a test counts the lines and words of every…
- NS-767: Removing a deleted file from a boundary's module list is not a loosening: hs land compares the lists by the…

### Other

- NS-749: The reports not yet drawn in the frame: atlas, context, decisions, domains, support and the others named in…

Commits since v0.4.1:

- ed0a6c4 S-32: the retro and its two actions
- 99f5fad Land NS-766 NS-749: close their register items
- 67172ce NS-766 NS-749: hs streams with none declared is an answer, and hs state knows its own locks: every report but ideas is one screen
- 8c98506 The list reports are one screen: the answer, the first few, and the rest behind --all or a word (part of NS-766)
- e6ea6ea health.ts leaves the module lists, as the file did (after NS-767)
- cafa6fe The other reports are brief and in the frame: state, capabilities, explain, tutor, doctor, upkeep, recon, domains, support, handoffs, guru, profile, plan, context and decide (part of NS-749)
- 2d80152 Land NS-767: close its register item
- d737403 NS-767: a deleted file leaves a boundary's module list without approval, judged by the files at the batch head
- 7578075 Ratchets: the tests and pins of the first half of S-32
- 654378e the specs of the old layouts, and stats never cuts a command in half (part of NS-766)
- 141bbaf readiness opens with its number drawn large, its word and the last twelve readings (part of NS-766)
- 5366d90 attention, news, stats, next, mission, sprint and landing say what is so in one screen, and five have a --short line (part of NS-766)
- b40d5d8 a report is one screen at any size of repository, by a test, and lists and short forms have one shape (part of NS-766)
- f6901c4 S-31 closed; S-32's plan: a report is brief

## v0.4.1 (2026-12-23)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.4.1/install.sh | sh`

### Enhancements

- NS-27: The same landing command as a CI merge gate
- NS-100: Landing scenarios as drydock fixtures (clean batch, culprit lane, register-row, lockfile, true conflict)…
- NS-301: Receipts say three things apart: the declared product effect, the logical grant, and what the runtime…
- NS-764: hs health says little of whether the project is ready: it becomes readiness, judged from the feature map…

### Fixes

- NS-754: A boundary can pass while judging little: layers places no file under commands/ and does not say so, and…
- NS-756: A mission can hold every target and miss its goal (r1 did), and its velocity counts closings per sprint where…
- NS-758: The porcelain gaps ratchet and the asks test skip hidden commands that hs itself sends people to (health…
- NS-760: Reported by the review and not yet reproduced here: for a register file with no table the native reader…

### Friction

- NS-759: Words hs uses in its own output have no page: hs help item, trunk, receipt, initiative, stream, epic, claim…
- NS-762: A bound only the release gate holds (source_lines) can be crossed by a landing without a word, and the…

### Other

- NS-396: One record behind ratchets, boundaries, the census and measure bounds (a number that moves one way, a set…
- NS-747: Pages written for needle and the pals still read as current: docs/space-needle.md, needle-cli.md…
- NS-757: One question has several answers: work with no owner (stats, attention, burnzone), questions awaiting a…
- NS-765: The at-stake question takes about 6 s at an adopter's size, and nobody knows on what: time it by phase on one…

Commits since v0.4.0:

- e60bfbc S-31: the retro, its two actions, and the rule for the next pass: a report is brief
- 6452cf9 Land NS-764: close its register item
- 89dbe49 A pin that was not run says it was not judged, and why, never that it does not hold
- 738a958 NS-764: the layers keep the old file's name, since taking it out reads as a loosening
- 295b58c NS-764: hs readiness is brief: one number, defects, features and debt, and --short is one line
- 116f38a NS-764: the cold trials ask for readiness, its reports are in a layer, and two hidden gaps are left
- a4111e3 NS-764: hs readiness replaces hs health, judged from the feature map
- 2fbcbdd S-31: the mission asks that its scope is closed; ratchets take what landed
- 58a12ad Land NS-27 NS-762 NS-100: close their register items
- e5f0ce6 The landing tests have 60 s each before they count as hung
- 4615749 NS-27: only GitHub's runners may leave parity to another job
- 2474daf NS-762: hs land says which bounds only the release holds the batch crosses
- 4dd8b91 NS-27: CI runs the land gate where one is declared, so a green pull request is one that can land
- 34c7219 NS-100: landing scenarios are a table with a test each, and two the tests found are mended
- 36f8d00 Land NS-758 NS-756 NS-754 NS-760: close their register items
- d85ba4d NS-758: hidden gaps are held by a test; the ratchet keeps counting what is listed
- 1d6fa10 NS-756: a mission's pace is by the week, and a target can ask that its scope is closed
- 6f688ea NS-758: hidden commands are counted and watched as listed ones are
- 34b1047 NS-754: the layers judge every file of hs
- 51dcb01 NS-760: a register file that holds no register is a fault to both readers
- 6102ddb Land NS-765 NS-757: close their register items
- bb6350f NS-757: one question has one answer, whichever command is asked
- 16a5145 Give the test that makes four landings the time of four
- ec4dffb NS-765: at-stake asks each input once and lists each folder once, and the doctor says when many packs slow git
- 2a04c08 NS-765: find what at-stake spends its time on; S-31 takes it after NS-757
- afe7cfe Land NS-759 NS-301 NS-747: close their register items
- 243d72e NS-759 NS-301 NS-747: every word hs uses has a page, a task's authority is called declared, and needle's pages say they are history
- ef32d74 S-31: readiness from the feature map, and the rest of the burndown's scope

## v0.4.0 (2026-12-23)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.4.0/install.sh | sh`

### Enhancements

- NS-67: haystack health: a trendcast of discovery, triage, investigation and resolution rates and velocities
- NS-149: The atlas shows proof density, not just coverage: claims per capability beside open items, so '20/20 pinned'…
- NS-746: hs notes a read as it starts, so that one that hung or was killed can be found afterwards; and a test holds…
- NS-748: Reports open about ten different ways and say nothing of where to look next: one frame for every report…

### Fixes

- NS-745: hs stats register cannot say how old items are: on Kyrie 1,751 of 1,751 open items are of unknown age and +0…
- NS-750: hs health counts a pin as holding when its test merely exists, and goes on saying so after hs pins --run…
- NS-751: Ages and weekly flow say at least where it is not so: the first visible register version is taken as filings…
- NS-752: hs recon says 1 of 1207 commits is by an agent: it reads only a trailer needle wrote, and 931 lines say…
- NS-753: Work that was refused reads as finished: hs epics and the atlas count items closed as wontfix, duplicate or…
- NS-755: Newcomers 100, 2 of 2 journeys pass, leaves out without a word the third journey (read-orchard, which a model…
- NS-763: hs ignores a word it does not know and answers something else, exit 0: hs lint zzqx says 0 errors, hs…

### Friction

- NS-294: On the Linux CI runner, git spawned by Bun.spawnSync did not see GIT_* variables set in process.env by a test…

Commits since v0.3.24:

- a988d17 Baselines after NS-763
- b9502d4 Land NS-763: close its register item
- 9fbcbb6 NS-763: hs refuses a word it does not know, and no longer answers as if it were not there
- 14250d6 NS-763 and NS-764 filed; S-30 takes NS-763
- 3aaaef1 The line bound goes to 37,000; NS-762: a landing should say which release bounds it crosses
- 9102ccd S-30's retro: one report for each question
- ed72be0 Baselines after the landings of NS-748 and the review's first five
- 604f485 Land NS-750 NS-751 NS-752 NS-753 NS-755: close their register items
- a421003 NS-750 NS-751 NS-752 NS-753 NS-755: hs no longer says what is not so
- ba13a70 S-30 takes NS-755
- be3b819 Land NS-748: close its register item
- 22bc80d NS-748: one frame for every report, and every word it shows can be typed
- 11bf1b2 File the review's findings (NS-750 to NS-760) and the frame (NS-748, NS-749); S-30 takes the ones where hs says what is not so
- 03ae8c0 Baselines after the landings of NS-745, NS-67 and NS-746
- afea011 Land NS-746: close its register item
- ad77efa NS-746: a command that hung or was killed is found afterwards, and every command hs names exists
- cdef80b NS-149 and NS-294 were done, NS-84 is refused; NS-747: pages about what was retired
- 746f942 Land NS-745 NS-67: close their register items
- df840a0 NS-745 NS-67: hs stats register says how old the open work is, and how fast it moves
- b4cc044 S-29 closed on v0.3.24; m1-alpha-r1 ends and r2 opens as a backlog burndown: 16 held items closed with reasons, 9 taken on; S-30's plan

## v0.3.24 (2026-12-23)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.24/install.sh | sh`

### Enhancements

- NS-738: A refresh of the GitHub mirror that finds nothing new leaves no record, so 'last refreshed' is the newest…
- NS-740: slow-reds: the spec files red and over 5,000 ms in each of the last three scheduled runs of a workflow, with…
- NS-741: A copy of facts is tested by rebuilding it from its sources after each kind of change and comparing the two…

### Fixes

- NS-734: hs facts keeps old rows when a log is replaced by one of the same length and the same first 256 bytes.…
- NS-735: Questions asked together (askedAll) each open facts.db again, and so do an answer's CI caveats, so one batch…
- NS-736: Which tables a question needs is guessed from its words: select 'ci_run' as label makes a warehouse and adds…
- NS-737: A JUnit suite with no time is recorded as 0 ms, the same as a measured zero: junit() gives 0, 0 and 5001 ms…
- NS-739: A read that may not start a provider says 'as accepted at REV' of every provider's result, also of one…
- NS-742: Commands that bring the warehouse up to date at once each add the same new commits: after one commit, three…
- NS-743: hs repo hangs for ever: in a partial clone (git clone --filter=blob:none) git asks the remote for each old…
- NS-744: hs does not explain itself: hs health gives debt 100 where nobody ever recorded any, and names cold tests…

Commits since v0.3.23:

- 24f94fc S-29's retro, its action NS-746, and NS-745 from the owner; baselines after the landing
- 11be207 Land NS-743 NS-744: close their register items
- aede682 NS-743 NS-744: no read waits for a remote, and hs explains its meter and its own words
- e7dd965 File NS-743 and NS-744, both from the owner, and take them into S-29
- a0b148c Baselines after S-29's landing: 16 more tests, 10 more identities
- bbd979c Land NS-741 NS-742 NS-740 NS-737 NS-738 NS-734 NS-735 NS-736 NS-739: close their register items
- 5cc70eb NS-741 NS-742: every copy of facts is held to what reading again says; commands at once no longer add a commit twice
- 7eeb399 NS-740: the spec files red and slow in each of the last three nightlies, confirmed or not known and why, through every layer
- 148c30c NS-737 NS-738: a test file's time says how it is known, a report says whose attempt it is, and each look at GitHub is kept
- e0e6e22 NS-734 NS-735 NS-736 NS-739: adding to the warehouse equals rebuilding it, a batch of questions sees one state, and only what a question reads is loaded
- 1b13383 Close S-28 on v0.3.23; plan S-29: the database's answers can be trusted

## v0.3.23 (2026-12-23)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.23/install.sh | sh`

### Enhancements

- NS-729: Time every read command of hs on an adopter's clone when a sprint is planned, with a script that names the…

### Fixes

- NS-730: No brief names a document on Kyrie: the doc table reads only docs/design and docs/decisions, and Kyrie keeps…
- NS-731: hs decide lists 462 questions on Kyrie and hs next points at them; every one is a direction with no owner…
- NS-732: hs proofs takes 1.6 s on Kyrie when bun.lock has changed: it works out what each changed function concerns…
- NS-733: What a command declares it reads (facts in the command registry) is written by hand and nothing checks it…

Commits since v0.3.22:

- 81666f5 S-28's retro; baselines after NS-733
- 5a2a99c Land NS-733: close its register item
- 0f1fea1 NS-733: the guard on SQLite's importers names the spy
- b1af8c6 NS-733: the tables a command says it asks for are checked by running it
- 3d527f6 Silver is the reference: the outside review, what we checked of it, and the new order; its gaps filed as NS-734 to NS-740
- 05327f5 Silver first: a design note for an external architecture review; baselines after the kyrie-answers lane
- e7e36dc Land NS-729 NS-730 NS-731 NS-732: close their register items
- 019ee94 NS-729 NS-730 NS-731 NS-732: hs is timed on an adopter's clone, briefs name its documents, and nobody is asked what nobody waits for
- 42f4787 Close S-27 on v0.3.22; plan S-28: what hs says on Kyrie is of use (NS-730 to 733 filed)

## v0.3.22 (2026-12-23)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.22/install.sh | sh`

### Enhancements

- NS-348: Decide whether to publish hs to npm with per-platform optional packages, so a fast hs needs no extra step
- NS-722: Read the adopter's own CI runs of hs at the start of each sprint, and plan from what they print #retro

### Fixes

- NS-723: apps/haystack/src/notes.test.ts, 'a note is written without asking a model' (NS-431), failed in a landing's…
- NS-724: hs measures from the local main when that is behind origin/main: in a fresh lane of Kyrie (cut from…
- NS-725: hs register tidy takes 14.4 s on Kyrie (time hs register tidy, 2026-12-23): each of about a thousand open…
- NS-726: hs upkeep (2.5 to 4.6 s) and hs recon (2.0 s) on Kyrie walk git for the commits and files the warehouse…
- NS-727: hs context PATH takes 1.1 to 1.3 s on Kyrie: 0.5 s of it reads 14,000 files to count their lines, and 0.25 to…
- NS-728: hs lane takes 0.9 s with three worktrees on Kyrie: each count of commits ahead and behind waits for the one…

Commits since v0.3.21:

- 90dcc5a Retro S-27: hs on Kyrie's current main (NS-729 filed)
- 0b2590e Baselines after the trunk-tip lane
- 285a41d Land NS-727 NS-725 NS-726 NS-724 NS-728: close their register items
- ece13d6 NS-727: context counts a file's lines once for its content, joins files with their sizes known, and asks git once
- 14d9c68 NS-725 NS-726: tidy splits each item once, and upkeep and recon read the trunk from the warehouse
- a92e4af NS-724 NS-728: what is read is measured from origin's main while the local one lags, and lanes are counted at once
- de0fc31 Plan S-27: what hs says and how long it takes on Kyrie's current main (NS-724 to 728 filed)
- b65e390 Close NS-348: decided, GitHub releases and not npm
- 0b08485 Decide NS-348: hs ships through GitHub releases, not npm
- 90f9eed Baselines after the adopter-runs lane
- 51451c7 Land NS-722: close its register item
- 0b69805 NS-722: a sprint's plan starts from what an adopter's own runs of hs say
- fc2d95e Baselines after the flake lane
- 5e5fd15 Land NS-723: close its register item
- b9ccda2 NS-723: a flake keeps the line that says what failed
- 0b943ef Close S-26 on v0.3.21; plan S-27: hs learns from an adopter's own runs

## v0.3.21 (2026-12-23)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.21/install.sh | sh`

### Enhancements

- NS-716: Ask the owner to put a release with these fixes in front of Kyrie before planning more features, and plan the…

### Fixes

- NS-701: hs ratchets --update after a landing answers from the pass the landing's gate has just earned: it wrote the…
- NS-717: hs provider check and hs adopt parity can report parts that add up to more than their total: each run's time…
- NS-718: hs shadow report --gate-readiness calls provider and census integrity ready while the census is out of date…
- NS-719: hs verify runs the whole suite again after hs ratchets --update moves the passing-tests count…

### Friction

- NS-720: When a census ID disappears hs verify says to restore it but not where it is still named: Kyrie's OR-10431…
- NS-721: hs shadow report --gate-readiness says '131 of 5 revisions observed' once the window is past what it needs…

Commits since v0.3.20:

- 3458247 Baselines after S-26's lanes; record S-26's retro; file NS-722
- 7e22ab3 Land NS-720 NS-721: close their register items
- 8254210 NS-720 NS-721: a vanished ID says where it is still named, and a full window reads as one
- 3bc2f8a Baselines after the count lane; file NS-720 and NS-721, met trying hs on Kyrie
- 187c3d8 Land NS-719: close its register item
- 7e31ce0 NS-719: recording the suite's count does not throw away the pass that gave it
- 69b1624 Baselines after the census lane; file NS-719: a recorded count throws away the pass that gave it
- 3e6811b Land NS-718: close its register item
- 5ff093f NS-718: readiness and promotion say when the census does not hold what the provider gives
- 1474594 File NS-718: readiness does not see a census that is out of date
- 9f911e9 Baselines after the keys lane: 1,536 tests
- 074ccac Land NS-717 NS-701: close their register items
- 15e7d6f NS-717: a provider report's parts never add up to more than its total
- fc61872 NS-701: a test keeps tracked files out of the folders the gates' keys leave out
- 2f4e9cc NS-701: folders git ignores are out of the suite's and parity's keys, so a landing's pass is found in the checkout
- 4769d1a File NS-717: a provider report's parts can exceed its total by a millisecond
- b937fe7 Close S-25 on v0.3.20; plan S-26: an adopter tries it

## v0.3.20 (2026-12-23)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.20/install.sh | sh`

### Enhancements

- NS-710: hs land says first when the suite its gate runs has no recorded pass at the lane tip, and how to run it…
- NS-713: A check asks every named report of a warehouse of an adopter's size (thousands of commits, a hundred thousand…

### Fixes

- NS-711: Sprint days are written in UTC and read as local midnight, so west of Greenwich an evening's landings fall…
- NS-712: hs facts report changes-together takes 69 s in Kyrie's clone (8,931 commits, 85,998 file changes), where…
- NS-714: hs sprint plan marks an item with no owner as a person's: S-25's draft printed 'NS-710 P2 requirement · a…
- NS-715: Two hs facts questions asked at once can fail with 'database is locked': 12 hs facts report red-jobs at a…

Commits since v0.3.19:

- c2de07d Baselines after S-25's lane; record S-25's retro; file NS-716
- f6fe42f Land NS-710 NS-711 NS-712 NS-713 NS-714 NS-715: close their register items
- d8da7ee NS-710 NS-711 NS-712 NS-713 NS-714 NS-715: hs answers at an adopter's size, on its clock, several at once
- e837772 File NS-715, questions asked at once can fail; into S-25
- 5f3bcff Baselines: S-25's four new items
- 1973988 Close S-24 on v0.3.19; plan S-25: an adopter's size and clock

## v0.3.19 (2026-12-23)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.19/install.sh | sh`

### Enhancements

- NS-706: hs sprint plan names a candidate whose id later commits or closed items already cite, so it is looked at…

### Fixes

- NS-707: A long hs mcp session keeps the revision and the configuration it started with: after a commit…
- NS-708: A key hs does not read in .haystack changes nothing and nobody says so, so a check that was meant to hold…
- NS-709: hs facts report at-stake, and any question that reads the reads table, crashes in a repository with many…

### Other

- NS-210: Pins say what kind of question they ask (presence, absence, causality, contrast, continuity, parity…
- NS-366: MCP as an agent's front door: short verbs with deep answers. context ITEM|PATH|QUESTION (the brief: item…
- NS-398: A judge kernel op: verify becomes observe, then judge; judging (sources + observations → verdicts) is pure…
- NS-402: A warm hs kernel session is the default for agents and gold queries (MCP and the agent front door): warm…

Commits since v0.3.18:

- c295145 Record S-24's retro; file NS-710
- 4d5fc4d Baselines after NS-709
- 32b314f Land NS-709: close its register item
- d2b25b1 NS-709: a table asked by name is a question too; the answers' cost at size
- d4ae0a5 NS-709 NS-366: questions of what specs read, and briefs, answer at Kyrie's size
- 6c0f6df File NS-709, at-stake crashes at Kyrie's size; into S-24
- c00701c Land NS-398 NS-210 NS-708: close their register items
- 950e5f0 NS-398 NS-210 NS-708: each way verify judges is a written case, pins say what they ask, and a key hs does not read is named
- 07d8068 File NS-708, a key hs does not read passes in silence; into S-24
- 13fcb4d Land NS-366 NS-706 NS-707 NS-402: close their register items
- 0152763 NS-366 NS-706: the brief and the plan ask the facts through asking.ts, and the guard says so
- fa9dc27 NS-366: the brief is where a new agent starts
- aeda796 NS-706: a plan names the candidates that later commits or closed items already cite
- 51d5ed9 NS-707 NS-402: a warm MCP session answers for the commit and files as they are, and does nothing under a changed .haystack
- 35a5226 NS-366: hs context, the brief before work, for people and agents; adding, setting and enqueueing over MCP each behind its own grant
- 2bc5d37 File NS-707, a warm session's receipts name an old commit; into S-24
- 8489397 Close S-23 on v0.3.18; plan S-24: an agent's front door

## v0.3.18 (2026-12-23)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.18/install.sh | sh`

### Enhancements

- NS-303: Health as a profile first (delivery, risk, drift, flow, adoption) with the scalar labelled a local indicator…
- NS-329: One look for porcelain (ui.ts): headline, detail, next step; shared marks, meters and tables; colour only on…
- NS-376: A capacity-aware active set (issue #10): .haystack holds limits on active items per kind or stream; the plan…
- NS-381: Subscriptions (issue #10): notify only on material transitions (a new P0/P1, the accepted snapshot stale, the…
- NS-439: Dogfood the ways of working: needlestack declares m1 (integration readiness) with a brief and gate, its epics…
- NS-705: Before a release, the tree to be released lands a trial lane with its own hs in a scratch clone, so a fault…

### Other

- NS-384: One behaviour spec for every implementation: the conformance suite (scripts/parity.ts's cases: inputs, argv…
- NS-432: The daily view answers three questions with a reason and a drill-down command each: what needs a decision…

Commits since v0.3.17:

- 98294e3 S-23's retro, its action placed; baselines after its lanes
- 1abac2a Land NS-303 NS-329 NS-439 NS-384: close their register items
- b1900ed The journey reads health's parts first (NS-303)
- b066f59 NS-303 NS-329 NS-439: health leads with its parts, one place decides colour, and the ways of working are declared
- 98e5d8b NS-384: the contract both implementations pass is written down, and hsr answers all of it
- 0361220 Land NS-705 NS-432 NS-381 NS-376: close their register items
- 627daa6 NS-705: a release's own hs lands a trial lane before it ships
- 26a01d5 NS-432 NS-381 NS-376: what needs a person, and only what changed
- fd82792 Close S-22 on v0.3.17; plan S-23: what needs a person

## v0.3.17 (2026-12-22)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.17/install.sh | sh`

### Enhancements

- NS-375: No 'partly' (issue #10): lint names an item whose state or words mix done and not done, and proposes closing…
- NS-532: A GitHub issues provider as a worked example (owner, 2026-12-11): items from gh issue list, writes through an…
- NS-587: Document register choices for teams that triage together. Show how to enable the Markdown row-ID merge…
- NS-648: A Code page in hs site: /code live under hs site --serve and built by hs site, server-rendered HTML and…
- NS-650: Where defects are found against where they are fixed (from the component-risk spike, 2026-12-17…
- NS-700: hs lane remove takes a lane whose every patch is already on trunk, however it landed, without --discard #retro
- NS-702: What hs lint says, the questions that need a ruling, design documents and id leases are tables of facts, so…

### Fixes

- NS-703: A landing's kernel parity check failed once and named no case: the receipt (land-mxzb3842-xcdk) kept only the…
- NS-704: Tests that need hsr (native-truth, lint-parity, front-provider-scale: 23 tests) are skipped by every landing…

### Other

- NS-431: Capture quick, triage deliberate (external review): hs note returns at once with a durable receipt and…

Commits since v0.3.16:

- d8b18a6 S-22's retro, its action placed
- 8c2ee39 Baselines after the teams lane
- c283148 Land NS-704 NS-648 NS-532 NS-431: close their register items
- d0f7ed6 NS-704: the tests that need hsr are run by the gate, and .git is no input
- 455d9fe NS-648: a report says what it needs, and its page asks for it
- 7648c4f NS-648: hs site shows the code's risk, how defects were found, and every report
- 6ae7d18 NS-532 NS-431: a backlog on GitHub, and notes that become items
- 5a3e02b Baselines after the found lane; NS-701 reopened, NS-704 filed
- a24613d Land NS-703 NS-702 NS-701 NS-700 NS-650 NS-375 NS-587: close their register items
- 286f9bf NS-703: a run keeps only the short id git gave it, so hs and hsr name a landing's commit alike
- ec6a278 NS-703: a failed parity check names its cases on (fail) lines
- 4dc96f1 NS-702: lint's findings, open questions, design documents and id leases are tables
- 6e7cafe NS-701: hs ratchets --update reuses the pass a landing has just earned
- e3590da NS-700 NS-650 NS-375 NS-587: how defects were found, items partly done, a team's register
- afc7efc NS-703: the cause
- adcb81b S-22: NS-703 added, it stopped the sprint's own landing
- acf8324 NS-703: filed, a parity failure that named no case
- ff82ce6 S-22: the share is a fifth
- b78dc94 Close S-21 on v0.3.16; plan S-22: less to wait for, more to ask

## v0.3.16 (2026-12-22)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.16/install.sh | sh`

### Enhancements

- NS-298: Cache policy per check (none, revision, inputs, ttl) with a fingerprint of hs's version, declared environment…
- NS-371: Generated outputs are known as generated (issue #10): .haystack declares outputs and the command that…
- NS-380: Batch suggestions for the landing queue (issue #10): propose compatible batches from touched capabilities and…
- NS-693: hs gate land, run in a lane, also says what hs land would refuse before its gate: a defect or item the…
- NS-694: hs verify spends its own time beside the provider, not before it: on Kyrie (2026-12-22, profile) 1.25 s after…
- NS-698: One provider selection, with its basis: accepted, provisional, or unavailable with the fault, carried through…
- NS-699: A gate records the order its requirements ran in, by position, and its verdicts can be judged again from that…

### Fixes

- NS-695: A gate's verdict cites what it judged: one register-read observation (sources, coverage, faults, the provider…
- NS-696: Accepted rows and what is said of them are published by one rename. Reproduced 2026-12-22 at 3d332667: accept…
- NS-697: A read of a provisional provider result says whether its inputs changed since. Reproduced 2026-12-22 at…

Commits since v0.3.15:

- e349538 S-21's retro, its action placed
- ef21733 Baselines after the small21 and evidence lanes
- dfa2fb6 Land NS-693 NS-380 NS-695 NS-696 NS-697 NS-698 NS-699 NS-694 NS-298 NS-371: close their register items
- fa4c895 NS-695: a task's observation keeps its run id apart from what it saw
- 421586c NS-695 NS-696 NS-697 NS-698 NS-699: a verdict cites what it judged; what a read shows says on what basis
- 503df25 NS-694 NS-298 NS-371: a check says what it cost and why its result was reused
- ae35c42 NS-693 NS-380: a landing reads the sprint its batch leaves; hs landing batches says which changes could land together
- 497b984 The kernel review: provider selection, gate evidence, acceptance, freshness and replay
- 6ede639 File the kernel review's five findings, reproduced; resequence S-21 around them
- 3d33266 Close S-20 on v0.3.15; plan S-21: a check costs only what it must, and says where the time went

## v0.3.15 (2026-12-22)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.15/install.sh | sh`

### Enhancements

- NS-406: A verify receipt keeps the tally and per-pin observations live only in evidence/verify.json, so receipts stop…
- NS-457: register add --from-issue N files an item from a GitHub issue with its link kept as a field, and lists issues…
- NS-469: The rest of the plumbing contract (NS-335): register, atlas and lint --json carry a schema number (hsr…
- NS-563: hs lane add can make a sparse working copy (NS-554: Kyrie excludes a 1.7 GB assets/ from its worktrees)
- NS-564: Landing names the register rows that cite a spec it changes, to read again (NS-554, Kyrie's land.sh READ…
- NS-572: hs mission reads an adopter's mission layout (Kyrie: doc/architecture/mission-22/beta/BRIEF.md…
- NS-652: Feature-map coverage over time (from the component-risk spike, 2026-12-17…
- NS-681: hs land makes generated files again: a [land.merge] rule for a file a command writes (Kyrie's web bundle…
- NS-690: hs land and hs next name a CI run on main that failed since the last landing, even when a later run passed…
- NS-691: hs mission counts velocity by the sprints as they were closed, not by windows of [sprint] days, so a…

### Fixes

- NS-692: On a clone where a pin is red, hs verify never accepts a provider's result, so every read shows an empty…

Commits since v0.3.14:

- b8be5d4 S-20's retro, its action placed; baselines after the kyrie lane
- e56c2f4 Land NS-564 NS-692 NS-563 NS-681 NS-572: close their register items
- 8f904b8 NS-692: an accepted result that cannot be read is a fault, not none yet; hsr's kernel counts a wontfix as not delivered, as hs does
- ecdbd08 The adopter's table and the configuration page know NS-563, NS-564 and NS-681
- a502264 NS-564 NS-563 NS-681 NS-572 NS-692: what Kyrie's own scripts did and hs could not
- decdede File NS-692 and add it to S-20; baselines after the small lane
- de1c38c Land NS-690 NS-457 NS-691 NS-469 NS-406 NS-652: close their register items
- 7379e2e NS-457: the field list an unknown selector names has issue in it
- 7dd66f9 NS-690 NS-691 NS-469 NS-406 NS-457 NS-652: S-20's small end
- bb9df95 Close S-19 on v0.3.14; plan S-20: the backlog's small end, and what Kyrie's scripts do that hs cannot

## v0.3.14 (2026-12-22)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.14/install.sh | sh`

### Enhancements

- NS-379: Cost by gate (issue #10): wall time, lock time, cache hits, retries, CI minutes and false failures per gate…
- NS-405: A stale-capability check: a capability whose code changed across N commits while its pins and tests did not…
- NS-544: hs never passes its own state to a child through the environment unless the child is meant to read it, and…
- NS-545: Measure before building a fix for slowness: profile first and write the numbers in the item, as NS-530 did…
- NS-574: A view of the ratchets a branch moves and which way (Kyrie, issue #10: ratchets.json {direction, value}…
- NS-647: Code risk from history: one pass over git log --numstat, cached by HEAD, records each source file's commits…
- NS-651: How long a defect lives, by component (from the component-risk spike, 2026-12-17…
- NS-653: Place the open backlog on components (from the component-risk spike, 2026-12-17…
- NS-682: A landing that fails says so sooner: the gate stops at the first requirement that fails, and a batch of one…
- NS-683: hs proofs follows a spec into the bun it starts, so a spec that runs a program of the repository can be…
- NS-685: Every table of facts answers the register's own flags: hs facts TABLE [--where SELECTOR] [--by F,F] [--fields…
- NS-686: The code's history is facts: which commit changed which file by how many lines, so code risk, defect…
- NS-687: Porcelain shows nothing plumbing cannot give: each command names the tables it reads and the acts it…

### Fixes

- NS-684: hs sprint retro --answers FILE --apply drops the answers without a word when their headings are ### and not…
- NS-688: The warehouse holds the register's history only as far back as the last 200 commits that touched it, and…
- NS-689: hs facts refresh register loses a run of commits now and then: it adds its worktrees four at a time, and git…

### Friction

- NS-585: When hs cannot write its state or a throwaway worktree (a sandboxed agent with read-only git metadata, Kyrie…

Commits since v0.3.13:

- c29ceab Record S-19's two retro items in the census
- 4f23223 S-19's retro, its two actions placed
- a48a44f Baselines after kids and ro; 27 notes triaged
- c20d3d0 Land NS-683 NS-585 NS-689: close their register items
- 1a47d8f NS-689: worktrees are added one after another; hs support run NAME, bun run gen:commands, no proof asked of a won't-fix
- 37fee3f NS-585: where hs may not write to .git it says where and what to do
- 36d0a22 NS-683: proofs follow a spec into the bun it starts, and keep what it asked git; --root . works with a repository's preloads
- 0d0c72c The suite's count no longer depends on whether hsr is built: 1,442 was 1,440 tests and two skipped hooks; file NS-689
- f6e2fc2 Close NS-544 (already so) and NS-654 (a cost paid once)
- ddec5f3 Close twelve items: answered by the new reports, or decided against with the reason
- 70baae9 Baselines after fails and whole
- 9f6a805 Land NS-682 NS-684 NS-688: close their register items
- 07f3804 NS-688: the warehouse reads the register's whole history on the trunk once, and adds to it
- c2b5435 NS-684: an answer under a deeper heading is read, text under no question is refused; a sprint heading may have several words
- 9a50980 NS-682: a lane that fails is compared with trunk on what it failed; the landing gate stops at its first failure
- 942ce8b File NS-688: the warehouse forgets the register's oldest history
- 651b59d Baselines after ask
- e231d0f Land NS-685 NS-687 NS-686: close their register items
- b76054d NS-687: the pin on what a command is made of keeps its name
- 32c7dc9 NS-686: a commit whose provider fails once is asked again before it is written off
- fdbd51f NS-686 NS-687: the code's history is facts, and each command names the facts and acts it is made of
- 111be9e NS-685: every table of facts answers --where, --by and --fields, in the register's own language
- 1c9ad53 Replan S-19 with the owner: one way to ask, and a smaller backlog
- e615f68 File NS-685, NS-686 and NS-687: questions over every table, the code's history as facts, porcelain made of plumbing
- 656f304 Note: hs sprint drops a section whose heading has no name
- 95ab95a Close S-18 on v0.3.13; plan S-19: nine items, the inner loop's last slow parts first

## v0.3.13 (2026-12-22)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.13/install.sh | sh`

### Enhancements

- NS-561: Mechanical conflict rules by path for hs land (NS-554, Kyrie's fold.sh, stack.sh, rebase-register.sh): drop…
- NS-677: A spec is due when a function it ran changed, not when any module it loaded did: the recorder keeps the…
- NS-678: hs proofs due can run what is due in shared workers, as Kyrie's test:small does (54 s for 3,543 tests on this…
- NS-679: hs update (and hs --update): finds the installed hs on disk, asks which release is newest, downloads it…
- NS-680: The warehouse can answer questions about a register item over time in a repository whose register comes…

### Friction

- NS-569: hs lint warns command-shell-undeclared for a support command containing && until shell = true is set, with no…

Commits since v0.3.12:

- 10e0d33 S-18's retro, its two actions placed, and a defect it found
- ba9b936 Baselines after NS-561, NS-569, NS-679 and NS-680; file NS-681
- 88d4d41 Land NS-680 NS-561 NS-569: close their register items
- 2d09d30 NS-569: lint's word on a command with && names shell = true as the fix, held by a test
- 6891356 NS-561: [land.merge] says how two lanes' changes to one file go together, and a conflict names its files
- 4104d92 NS-680: the warehouse answers questions about a register item over time, a provider's too
- 8650e76 Land NS-679: close its register item
- 87260bc NS-679: hs update (and hs --update) replaces the installed hs with the newest release
- e5f259d Baselines after NS-677 and NS-678
- c92cc96 Land NS-677 NS-678: close their register items
- 2c43577 NS-678: hs proofs due --shared runs what is due in a few shared processes
- 12924e5 NS-677: a spec is due when a function it ran changed, not when a module it loaded did
- e0e5cb9 S-18 replanned: Kyrie's inner loop by function, hs update, and facts about register items
- 445fdd2 Record hotfix v0.3.12 (NS-674)

## v0.3.12 (2026-12-22)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.12/install.sh | sh`

### Enhancements

- NS-671: A test run that is stopped leaves nothing running: test:slot and hs's support runner end the task's whole…
- NS-672: A test's name is written the same way from GitHub's results as from a local run: the mirror reverses nested…
- NS-675: The suite costs a landing 2m16s, and half of it is not testing: 1,385 tests start 27,409 git processes (2,036…

### Fixes

- NS-674: An installed hs (compiled) cannot start itself: hs land's register merge driver and hs release's gate run…
- NS-676: hs release --version X.Y.Z, as its own help writes it, prints hs's version and exits 0 instead of naming the…

Commits since v0.3.11:

- 9f1adaf Baselines after NS-674, NS-675 and NS-676
- 20732e4 Land NS-675: close its register item
- b69de28 NS-675: the suite takes 108 s, not 144, with every test still run: tests start the compiled hs, git's upkeep is off in them, sleeping tests run side by side
- 27b64c2 Land NS-674 NS-676: close their register items
- d2ed974 NS-674: an installed hs starts itself by its own path, so its landings merge the register by row as one from source does
- 9a4655a NS-676: hs release --version 1.2.0 names the release, as its help says; it printed hs's own version and exited 0
- 9a189c7 S-18 takes NS-676
- 458395f File NS-676
- adf08f5 File NS-674 and NS-675; S-18 takes them and gives back NS-630
- 535809c Baselines after S-18's first landing
- 3e89c23 Land NS-671 NS-672: close their register items
- 522b00b NS-671: hs support slots names what a killed run left running, by a marker every command hs runs carries
- 9420265 The parity and scale harnesses don't count as use: they had filled the invocation log with their own runs
- 377bf3b register add compares a new item with its 80 nearest by words, not the whole register: 5.9 s to 0.9 s
- d7f846d NS-672: a mirrored nested test is named outermost suite first, as bun prints it
- 3d7bfaa NS-671: stopping a run ends every process group it started, not only the first: a stopped suite's helpers held this machine for hours
- 0f3fc77 Close S-17 on v0.3.11 and plan S-18: leftovers, the fast layer under the warehouse, and the inner loop

## v0.3.11 (2026-12-22)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.11/install.sh | sh`

### Enhancements

- NS-401: Count real invocations: the front door (and hs-ts) appends one local line per command (argv shape, native or…
- NS-543: A large-tree performance check: a generated register of about 3,000 rows and 7,000 input files, with budgets…
- NS-645: The status read budget NS-609 set is not met yet: first hs stats --json after a register edit 133-144 ms…
- NS-656: Track tests that are flaky under load: the land gate retries a failed test file once alone and, if it then…
- NS-657: `hs register add` can print only the new id (--json or --quiet), so scripts never pick up a look-alike's id…
- NS-658: The warehouse: <git common dir>/haystack/facts.db (bun:sqlite), a projection built from the stores hs already…
- NS-659: GitHub mirrored as point-in-time facts: one collector (hs facts refresh github) records workflow runs, jobs…
- NS-660: Questions of the warehouse: hs facts lists tables, rows and freshness; hs facts query SQL runs one statement…
- NS-661: A pin or spec already proved at the same inputs is looked up, not run: every run, local or CI, records (spec…
- NS-662: Commands live in families: every command in the registry declares its family (the noun it is about), its…
- NS-663: Commands compose: every listing takes --ids (ids only, one a line) and every command that takes ids reads…
- NS-664: Hold startup itself, not only lines: a measure of what an everyday read loads and takes when it falls through…
- NS-665: The repository's current state is parsed once, not once per process: rows of the register, pins, ratchet…
- NS-667: A proof lookup reads only files that changed: hs proofs shares the per-file size, mtime and inode memo hs…
- NS-668: hs proofs can run only the specs that are due: an opt-in for a person's inner loop, never for CI or a…
- NS-669: The warehouse answers about now, not only history: tables for items, capabilities, pins, ratchets, specs and…

### Fixes

- NS-666: A command that only reads asks git for the worktree's status twice: once for the revision, once for its…

### Friction

- NS-670: The landing gate's parity step compares its repositories one after another: 1,841 comparisons took 2m57s to…

Commits since v0.3.10:

- bc27627 Startup is read against its platform's own baseline: a limit set on a Mac refused v0.3.11 on Linux, where nothing was slower
- cb7210e S-17's retro, its three actions placed, and the census
- 9451007 Baselines after S-17's last landings
- 706b4ef Land NS-670 NS-543 NS-645: close their register items
- 80f6fab A child a test starts inherits the preload's environment: without it a test reached the machine's own embedding server, passed here and failed in CI
- 2903677 NS-670: the parity gate compares its repositories side by side: 47 s instead of three minutes
- 359edc0 NS-543: read_times holds the largest adopter's size too: 3,000 rows and 7,000 input files, and the first stats --json after an edit
- 77351c7 NS-645: a mission's gate no longer asks git for scripts: the first stats --json after an edit takes 78 ms installed
- 3264dce NS-645: stats --json keeps its health meter with the rest of the report
- c1f2b16 Register NS-670 and take it into S-17
- be444cf Land NS-664 NS-663 NS-657 NS-401 NS-656 NS-662: close their register items
- cef06c2 NS-662: the help test looks for a listed status command, not for the status family's heading
- eb4bb5c A test's spinning writers stop after 15 s: a suite cut short left eight of them holding the machine for hours
- c9ad0e4 NS-662: commands live in families: help and the pages list them by what they are about, each names its other half, and a test fails when one is missing
- 2c81259 NS-656: a test file that fails a landing's suite runs once alone; if it passes it is a flake, recorded with the load, and the batch lands
- b8ef07d NS-401: the invocation log is not something hs stats reads: writing it no longer discards the kept answer
- a5ed75d NS-401: count the commands really run, by shape and by who answered, and add them up in the warehouse: hs facts report commands
- 9ed505c NS-663, NS-657: commands compose: --ids prints a listing's ids alone, - takes ids from stdin, and register add --ids gives a script the new id
- 74f68f6 NS-664: hs starts in half the time, and startup is held by itself: the binary carries bytecode, and the release gate bounds startup and what loads with it
- e9233fc The line bound goes to 35,000, with the owner: its purpose is thin TypeScript over a fast Rust and SQL layer, which startup and read times hold
- f70a897 Baselines after NS-667, NS-668 and NS-669
- 33114fc Land NS-669: close its register item
- fafcede NS-669: questions about now: the register, atlas, ratchets, recorded reads and changed files as tables, filled for the question that names them
- 79eec06 The proofs test puts back what its runs without CI recorded: it failed on main in CI, where the next test read them
- f5c0a9f Land NS-668: close its register item
- 357a1a3 NS-668: hs proofs due runs only the specs not proved, for a person's inner loop: never in CI, and only after ten full runs that were right
- 68ee30c The warehouse reopened for current state: the Kyrie lead's hunch tested on nine questions; NS-669 filed
- 8ca5cd0 Land NS-667: close its register item
- d78d1cf NS-667: a proof lookup reads only files that changed: hs proofs shares the per-file hash memo
- 7156c07 The Kyrie inner-loop audit; NS-667 and NS-668 filed; baselines after NS-661
- 3b13cdf Land NS-661: close its register item
- 8bb4fd5 NS-661: hs proofs: a spec's reads are recorded, and which specs and pins are proved at these files is looked up; nothing is skipped yet, and every run reports what a lookup would have got wrong
- 8e13ff1 NS-661 measured before building: a spec's reads can be recorded, isolated runs only, and what that would save on Kyrie
- 6ebc9c0 S-17: baselines after NS-666
- d7e6289 Land NS-666: close its register item
- bd5dd20 NS-666: hs pins and hs ratchets ask git for the status once, and again only after something they ran
- f42bf75 S-17: NS-665 measured and closed unbuilt, NS-666 filed (git status asked twice), source_lines bound raised once to 30,200
- c0e23f0 S-17: baselines after NS-660
- 554d1a8 Land NS-660: close its register item
- 6d3103d NS-660: questions of the warehouse: hs facts report NAME and hs facts query SQL, read-only, with what the answer cannot see
- 8edf1ce Land NS-659: close its register item
- fbe00aa The fail-fast gate-order test sets its recorded times, so load cannot tie the instant task with the 100 ms one (follows NS-655)
- f2453b7 NS-659: GitHub mirrored as point-in-time facts: hs facts refresh github records runs, jobs, failed steps and JUnit results
- 40d1590 S-17: baselines after NS-658; NS-665 added (current state parsed once, not once per process)
- 5a6778f Land NS-658: close its register item
- 614738e NS-658: the warehouse: facts.db holds receipts, readings, landings, queue events and register history as a projection
- 4f3a970 Plan S-17 by hand: a warehouse of facts, proofs looked up before they run, commands that compose (NS-658..664)
- c1f858c Close S-16 (v0.3.10, 9 of 13; needle retired); S-17 drafted by hs sprint cycle, to plan by hand around Kyrie

## v0.3.10 (2026-12-17)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.10/install.sh | sh`

### Enhancements

- NS-638: hs sees open pull requests: an explicit collecting command (e.g. hs ci --pulls --refresh; reads never…
- NS-639: hs land --dry-run reports every refusal a batch would meet (config loosening, the reverts guard, lost…
- NS-640: Any hs behaviour that only the frozen suite exercises gets a tier-0 test in apps/haystack, so freezing an app…
- NS-641: Retire needle from this repository (owner, 2026-12-17; docs/decisions/2026-12-17-retire-needle.md): tag…
- NS-642: Every line of hs that served only needle leaves with it (after the needle retirement…

### Fixes

- NS-643: A warm hs kernel misses a new register file that matches a source glob: with [register] sources =…
- NS-644: A cold history read costs about 0.9 s and 270 MB: hs stats --json on a fresh clone of this repository took…
- NS-646: Integration worktrees from earlier landings are never cleaned up: hs lane list shows six…
- NS-655: The land gate's NS-525 ordering test flakes under load and blames whichever lane is landing…

Commits since v0.3.9:

- 90b5fd6 Release bound 29,000 (NS-642's 28,900 predated NS-638 and NS-644; still under the owner's 29,100); census records NS-656, NS-657
- 01953ac S-16 retro recorded; actions NS-656 (land-gate flakes), NS-657 (register add prints only the id)
- 55949d8 S-16 baselines: tests 1304 → 1328, 15 new identities, architecture crossings 104 → 0 (needle gone)
- 6b82023 Land NS-644: close its register item
- 54f4033 NS-644: a cold history read normalizes each distinct row once (rows memoized by cells), and reads blobs in chunks of 20
- d3eef9a Land NS-638: close its register item
- f71adb2 NS-638: GitHub text reaches the terminal without control characters; each GitHub call times out after 10 s
- ee57a3c NS-638: hs ci --pulls --refresh records open pull requests; hs ci and hs next show them with age
- 435cd2b Close needle's 63 held items as wontfix (retired with needle; 26 hs ideas stay held); atlas: plan and cli back in hs's section
- 1fe8556 Land NS-655 NS-641 NS-642: close their register items
- a6dfe08 NS-642: the fleet pin goes with hs fleet (atlas and identity census; docs/decisions/2026-12-17-retire-needle.md)
- 9989c14 NS-642: remove what served only needle from hs: the moved-with-needle redirects, hs fleet, nominations.ts, the [agent]/[work]/[pals] config and its types, needle emoji and authorship regex; source_lines bound 29,100 -> 28,900
- ffd5701 NS-641: retire needle's 49 pins from the identity census (docs/decisions/2026-12-17-retire-needle.md)
- 5695fea NS-641: retire needle from this repository (docs/decisions/2026-12-17-retire-needle.md); tag needle-final holds it
- fc129be NS-655: the gate-order test's slow task sleeps 3 s, so load cannot make it tie with the instant one (a 2 s margin over the 1 s tie window)
- 4568842 Note: register add output is hard to script
- 567b990 S-16: NS-655 (the gate-order flake), not NS-30, which a script picked up from a look-alike warning
- b230a77 File NS-30 (gate-order flake under load); add to S-16
- eac4087 Land NS-639: close its register item
- 5787f37 NS-639: hs land --dry-run lists every refusal judged before the gate (config loosening, lost identities, reverts guard) in one run
- 94e1585 Land NS-640: close its register item
- ca51c94 NS-640: tier-0 guards in apps/haystack for hs behaviour only the frozen suites asserted; atlas pins re-pointed
- 5a2a9b2 Land NS-646: close its register item
- c89e8ab NS-646: landings always remove their integration worktree; hs lane prune removes orphans; integration worktrees are not lanes
- f1691e1 File the rest of NS-644 (cold history streaming, checkpoints, RSS budget)
- 36ef18a Land NS-643: close its register item
- 7f5370b NS-643: a warm kernel rechecks the directories its globs expand from
- 96f2f83 Note: gate-order timing test flakes under load
- 92091f4 File the spike's four other views: defects by how found, defect lifetime, coverage over time, open work by component
- 6c48e29 Decision: code insight in hs (history risk in domains and repo, a /code page in hs site, one stats line); NS-647 rescoped, NS-648 and NS-649 filed, 647 and 648 added to S-16
- 40120c5 File: hs domains learns risk from history (from the component-risk spike)
- fcf06c2 Note: mission velocity sees no sprints
- 5910ab5 Retire needle (decision record, vision); S-16 planned by hand: retire, reads, landing, breadth (NS-641..646 filed)
- d2f58d5 Close S-15 (v0.3.9, 10 of 10); S-16 drafted by hs sprint cycle, to trim by hand

## v0.3.9 (2026-12-17)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.9/install.sh | sh`

### Enhancements

- NS-560: Key-by-key merge drivers for JSON register and ratchet sources (NS-554: Kyrie's features-merge.ts…
- NS-571: hs next ranks as Kyrie's lead does (issue #10, 11 Dec), beyond NS-531's slice and queue caps: an urgent…
- NS-573: hs register add writes to the home the adopter keeps for the kind (Kyrie, issue #10: a defect to…
- NS-632: A landing reports which path answered each native read it timed, so a change that hands this repository to…
- NS-633: test:slot prints the names of failing tests, not just the counts #retro
- NS-634: Retire pals from this repository (owner, 2026-12-17; lifts docs/decisions/2026-12-09-haystack-alone.md's open…
- NS-635: Every line of hs that served only pals leaves with it (after the pals retirement): find hs code reachable…
- NS-636: An operating guide for needlestack, so the owner can run sprints without this session: the sprint ceremony…
- NS-637: Map needle's capabilities against hs (owner, 2026-12-17: move some of needle's capabilities into hs): for…

### Fixes

- NS-631: Two frozen-suite tests fail on main and at v0.3.7 (not gated, so unseen): bun scripts/test-frozen.ts…

Commits since v0.3.8:

- c9411bb Census: retired capabilities pals, lobby, postbox are mapped again
- 1aaffe6 Atlas: a Retired section for pals, lobby and postbox, so the items that cite them stay mapped (release lint:strict)
- 904426e Operating guide: check main's CI after every push
- 0f72168 NS-633 follow-up: read test:slot's summary from stdout alone (CI interleaves bun's stderr report after it)
- 921a903 NS-633 follow-up: test:slot reads bun's GitHub Actions output (::group:: headings, ::error annotations); main was red in CI since aafc033
- 565d5da S-15 retro; file NS-639, NS-640 (#retro)
- 1f720e0 Land NS-635: close its register item
- 052b816 NS-635: keep nominations.ts in hs (a move adds a boundary crossing) and the kernel pin's title
- b87fc64 NS-635: remove what served only pals: plan nominations, the nominations kernel op (ts and hsr), pal emoji; nominations.ts moves to needle
- 6b59a40 Land NS-631: close its register item
- 30fda77 NS-631: measure add takes --inputs again; frozen hs stats test reads today's layout
- a1f2055 Close 32 pals items as won't fix (retired with pals); notes; ratchets after S-15 landings
- e870292 Land NS-634: close its register item
- 03d4614 NS-634: retire pals's 3 capabilities and 63 pins from the identity census (docs/decisions/2026-12-17-retire-pals.md)
- 3475fcd NS-634: retire pals; needle keeps postbox, cron and lobby; drop the wake-up huddle
- fb490dc Land NS-632: close its register item
- 32f1042 NS-632: a native guard in the parity gate fails when a read the baseline records native is handed over
- b1215a5 Land NS-560: close its register item
- bd01cb2 NS-560: ratchet mode refuses a weakening against the base from either side
- 8726917 NS-560: JSON and ratchet merge drivers in hs register merge
- aafc033 Land NS-633: close its register item
- d94a5b0 NS-633: test:slot repeats each failing test's file, name and error at the end
- 6246e9b Land NS-573: close its register item
- 39940e8 NS-573: [register] homes files each kind where the adopter keeps it
- 2733701 Land NS-571: close its register item
- fad0c8e NS-571: urgent defects are a live P0 plus the repository's own [plan] urgent phrases
- 6e5b5e3 NS-571: hs next ranks urgent defects over the queue, blockers by rows unblocked, and recent asks
- 8431400 Land NS-637: close its register item
- ee1dec5 NS-637: record what was filed (NS-638)
- 2f5e566 NS-637: decide: observe github comes into hs; report folds into hs news if asked
- c87aed8 NS-637: draft decision on which needle capabilities come into hs
- 6de2ca1 File NS-638 (hs sees open pull requests, from the needle map)
- 7af8fbc Land NS-636: close its register item
- 4600064 NS-636: an operating guide (docs/operating.md) and the cold trial as scripts/cold-trial.sh
- 8ebc47b Plan S-15 by hand (retire, handoff, breadth); file NS-634..637; decide to retire pals
- 5e558a9 Close S-14 (v0.3.8, 13 of 13); S-15 drafted by hs sprint cycle (30 items, to trim by hand)

## v0.3.8 (2026-12-17)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.8/install.sh | sh`

### Enhancements

- NS-549: Cut shipped code below 27,701 lines (the S-8 budget; 30,192 at the S-9 close, raised once more with the owner…
- NS-556: A queue entry can require a green full CI run on its own branch before it may gate (Kyrie's lesson 1, issue…
- NS-559: A reverts guard in the landing gate (NS-554, Kyrie's reverts-guard.sh, exit 5, REVERTS_OK=1): refuse a…
- NS-612: Landing throughput is unmeasured by phase: of 40 recorded transitions the median from first gating to landed…
- NS-621: hsr's kernel verify (snapshot.rs) reuses lint::report, so it lacks every rule NS-619 made the front door hand…
- NS-622: hs land refuses a batch that needs --accept-config before it gates, not after #retro
- NS-623: The landing gate survives a stalled machine: a suite whose every test times out at the same instant is…
- NS-624: Every native command answers only shapes it can prove: hsr hands over on any .haystack table or key it does…
- NS-625: A stricter identity census counts toward parity only when declared: pin OR-1151's mutation removed the…
- NS-627: Declaration search ranks structural forms before prose (Kyrie issue #11 retest of v0.3.7): capability access…
- NS-628: A structured mutation for an identity declared in JSON (Kyrie issue #11 retest of v0.3.7): deleting the…
- NS-629: A provider may emit where each identity is declared (Kyrie issue #11 reqs 1 and retest option 1): an optional…

### Fixes

- NS-626: hs adopt mutations check never searches an input over 1,000,000 bytes (MAX_FILE_BYTES), so on Kyrie the item…

Commits since v0.3.7:

- 1b98829 Census: NS-631..633
- 992f797 S-14 retro; file NS-631 (stale frozen e2e), NS-632, NS-633 (#retro)
- 9d612dd Ratchets after S-14 landings: census +6, tests 1261 → 1284
- ff9d40f Land NS-549: close its register item
- 33fbc6f NS-549: restore two string literals the import rewrite touched (a test fixture, a CLI path)
- feeedc3 NS-549: one git wrapper: leases, the landing queue and register history use git.ts; one batch blob reader; health's spark is measure's sparkline
- 157045f NS-549: move the postbox's lobby, cron and shelf (and their tests) into apps/pals; names.ts stays for hs's missions; needle may import pals
- b3830fb NS-549: move test-only helpers (asChanges, plumbingFaults, plumbingGaps, defaultWorkflow) into their tests; drop an unused type and import
- b087b6d Land NS-621: close its register item
- 8483062 NS-621: kernel verify hands over where lint does; the selector rules (stream-where, epic-where, epic-uncovered) are judged natively, worded as the TypeScript words them, with parity shapes
- 1d41db1 File the rest of NS-621's native lint port
- a7343ba Decision addendum: postbox's needle/pals-only files move to apps/pals (NS-549)
- f13df12 Land NS-629: close its register item
- 5ce7a22 NS-629: a declaration must stay inside the repository; provider check reads each declared file once, not once per identity
- 5cbed4a NS-629: a provider may emit where each identity is declared; mutations check and parity use it before any search
- 385360b Land NS-624: close its register item
- 3d11ad4 NS-624: list the keys no native answer consults (descriptions, shell, about, sprint days and scope, land tidy, named gates, boundary capabilities); a test holds this repository's own .haystack native
- d1277df NS-624: list the tables no native answer consults (run-only and frozen-needle tables) and [land] reverts_days, so needlestack stays native
- 422dd3f NS-624: the read list names the tables lint already judges (adopt, land, landing, alias, assess, initiative) so a repository like Kyrie's stays native
- 66011d3 NS-624: hsr answers only the .haystack tables and keys it reads; any other is handed over
- 3ee99c3 Land NS-612: close its register item
- 447b05b NS-612: landing time recorded by phase (slot, candidate, each gate attempt, publish, CI), shown in hs landing queue; queue transitions validate and append under a lock
- be918e1 Notes: test:slot hides failing names; land --dry-run silent for minutes
- 1c17eb4 Land NS-626 NS-625 NS-627 NS-628: close their register items
- 343be76 NS-625, NS-626, NS-627, NS-628: stricter census is declared; large inputs searched; structure ranks before prose; JSON declarations removed whole
- 6858204 NS-625..628: acceptance tests for Kyrie's v0.3.7 retest (stricter census, large files, ranking, JSON removal)
- bdf0050 Land NS-622 NS-623: close their register items
- 41420cc NS-622: hs land refuses a batch that needs --accept-config before it gates; NS-623: a gate whose every test timed out is a stalled machine, retried once
- 3ef489e Land NS-556 NS-559: close their register items
- d91d401 NS-556, NS-559: needs-ci queue entries and the reverts guard (exit 5)
- a180d26 File NS-625..629 from Kyrie's v0.3.7 retest (#11); decide stricter census is declared; add to S-14
- 9d470ea Note: sprint themes with a space vanish
- 5d8ae06 S-14: one-word theme name (gates)
- b69764d Close S-13 (v0.3.7, 14 of 15, NS-549 carried); plan S-14 by hand: honest gates, native, adoption, lean

## v0.3.7 (2026-12-17)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.7/install.sh | sh`

### Enhancements

- NS-598: At each sprint close, run the landing and register quickstarts cold on a fresh repository with the released…
- NS-609: One read snapshot per report: stats, its --json health and the mission headline each reread the register (5…
- NS-613: Native porcelain reads, second slice (NS-350's first slice landed 2026-12-16: register list with filters 35 →…
- NS-614: The observation policy (NS-605) defaults to collect, so a new read that forgets observed(...) runs declared…
- NS-615: A test that skips by machine (it needs a built hsr) never moves the tests ratchet: ratchets --update counts…
- NS-616: Every native route gets a speed case beside its parity case: native must beat its hand-over on a fixture of…
- NS-617: After a landing that stays on local trunk (no [land] publish), bare hs and hs next do not say trunk is ahead…

### Fixes

- NS-604: hs land stops at the final fast-forward when trunk moved during the gate, even when the new trunk commit…
- NS-607: The stats report cache says a removed proof still exists: populate hs stats proof, rename the test a pin…
- NS-608: Accepted provider results can be read across generations: the acceptance writer in facts.ts renames provider…
- NS-610: hs plan recurses per dependency and overflows the stack on a 30,000-item needs chain, and rescans initiative…
- NS-611: withProvided in atlas.ts copies a capability's whole pin list on every append: 10,000 provider pins on one…
- NS-618: hs landing run prints 'trunk status unknown (no [land] trunk_status declared); proceeding' twice on every…
- NS-619: hsr lint --json omits two warnings the TypeScript hs emits, epic-uncovered and pin-test-name, so on a…
- NS-620: The front door answers differently from hs in two more shapes (found 2026-12-16 by the NS-619 agent running…

Commits since v0.3.6:

- 1bdc9e7 S-13 retro; file NS-622..NS-624 (#retro)
- 8c49cc7 NS-518: the landing run command turns gate progress on, not runQueue, so an in-process caller (a test) never leaves it on (an order-dependent failure in gate-progress.test.ts at c424ed9)
- 2cf6d76 Note: order-dependent NS-518 test
- 1023adc NS-608: a sweep with grace 0 removes at once (flake at 8873dc2 in CI and locally at c424ed9)
- c424ed9 Release bound source_lines back to 29100 after NS-549's slice (29,044); reopen NS-549; note land's late config refusal
- 697b2a3 Land NS-549: close its register item
- 5d08558 NS-549: accept the baselines the move needs
- 729d9ab NS-549: keep the telemetry pin's identity; its test is renamed
- 546bdb4 NS-549: pins for the telemetry tests that moved or went
- 036c436 NS-549: move publish, nominations, intake and Space Needle telemetry out of hs to apps/needle/src/from-hs
- 067f309 Land NS-620: close its register item
- d4bffa5 NS-620: atlas --json prints a derived capability last, as hs does; a stream or epic selector hsr rejects is handed over; parity runs every native command over the lint shapes
- c095522 NS-620 acceptance: every native command equals hs or hands over on a repository without [atlas] and on invalid epic and stream selectors
- f3bb211 Land NS-619: close its register item
- 458e059 NS-619: hsr lint ports pin-test-name and hands over where TypeScript-only lint rules could fire; parity shapes for each
- 03e0b30 NS-619 acceptance: the front door's lint --json equals hs's or hands over, on an uncovered epic, a pin naming a missing test, and a malformed mission register
- be150ea File NS-620 (P1, two more native/hs differences) and NS-621; NS-620 joins S-13
- 8873dc2 Decision addendum: publish, nominations and Space Needle telemetry leave hs (NS-549)
- 1e2c15b Ratchets after NS-604, NS-617, NS-618, NS-613
- 4b5e7bb Land NS-613: close its register item
- f261603 NS-613: hsr answers register show ID... natively; the native list is one file
- 9a76a19 File NS-619 (P1: hsr lint omits two warnings) and add it to S-13
- 769ca03 Land NS-604 NS-617 NS-618: close their register items
- 33743be NS-604: document the rebase-or-regate landing when trunk moves, and the --verbose trunk-status line (NS-618)
- 1e6bcdc NS-617: read trunk's upstream from the branch listing already made (no extra git process); NS-604: the gate that moves trunk every time still stops the regate
- 7d112ba NS-604: rebase onto a trunk that moved during the gate; regate only when the moved paths could be read
- ee29989 NS-617: bare hs and hs next say when trunk is ahead of its upstream (git push)
- 672d331 NS-618: say an undeclared trunk_status only under --verbose, once
- 544df09 Ratchets after NS-609, NS-607, NS-614, NS-608, NS-615, NS-616 (tests 1243, pass + skip: the same on every machine now)
- 5ab8739 Land NS-608: close its register item
- 5aed3d1 NS-608: e2e tests read the accepted manifest, not the old per-provider file
- 0173bed NS-608: accepted provider results are generation-qualified; one manifest names the generation, published by rename
- 68fb36a Land NS-614: close its register item
- b2dfbd1 NS-614: observe is the default policy; the commands that run declared commands ask for collect
- 11b781e Land NS-609 NS-607: close their register items
- 315be5b NS-609: an unobserved headline target names its own refresh command (hs measure NAME, hs run repo:TASK), else hs verify
- baa1194 NS-609: one read snapshot per report; the mission headline reads recorded verdicts
- 389e324 NS-607: the stats cache is checked against the proof files the atlas names
- 39056b7 Land NS-616 NS-615: close their register items
- 651a586 NS-616: a speed case for every native route: scripts/speed.ts times native against its hand-over on a 3,000-row Kyrie fixture and a large census repo, in CI
- 95531ab NS-615: tests_haystack counts declared tests: a ratchet's plus patterns add skips to passes, so every machine reads one number
- f7b42ed Land NS-611 NS-610: close their register items
- f0d0377 NS-611: withProvided accumulates pins per capability instead of copying on every append
- 634617e NS-610: plan walks dependents with an explicit stack and groups initiative membership once
- 1203a79 Close S-12 (v0.3.6, 11 of 12, NS-549 carried); plan S-13 by hand: snapshot, scale, first, lean
- ac1b358 S-12 cold trial of v0.3.6 (NS-598 done); file NS-617, NS-618

## v0.3.6 (2026-12-16)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.6/install.sh | sh`

### Enhancements

- NS-350: Native porcelain reads: hsr answers stats, next, register filters and show, then sprint, landing and lane…
- NS-595: The front door answers repositories with a provider or an identity census: today it hands every such…
- NS-597: A per-command time ratchet: the everyday reads (bare hs, next, stats, register, landing) are timed in-process…
- NS-599: test:frozen fails when it selects no test files, so a frozen suite cannot pass by running nothing #retro
- NS-602: hs next and bare hs offer one branch's dry run when several branches are ahead of trunk (reproduced…

### Fixes

- NS-596: The first hs stats after any commit or register edit costs 0.37 s on a quiet machine and 0.6-1.2 s under load…
- NS-601: When the land gate fails on trunk itself (the test task cannot run in the gate's environment: npm test with…
- NS-603: hs init proposes command = npm test for a package.json whose test script is bun test and which has no…
- NS-605: A read runs declared commands: hs stats --json executes a provider command (via the register census), a…
- NS-606: The NS-595 native provider route is slower than the TypeScript hs it replaces and never answers on a large…

Commits since v0.3.5:

- 0100ddd Ratchet tests_haystack back to 1195: ratchets --update counted the three hsr-dependent tests again (NS-615)
- 1abfa7e Release bound source_lines 29100 → 29200 (NS-605 added 117 lines of safety fix after NS-549's cut); census +2
- a6efa8a S-12 retro; file NS-615, NS-616 (#retro)
- 2da437b Ratchets after NS-605 (tests 1195: the local 1198 counts three hsr-dependent tests CI's verify job skips); file NS-614 (observe by default); lane friction note
- 567f2a6 Land NS-605: close its register item
- 5088309 NS-605: reads observe, never collect: an observation policy enforced where declared commands start
- 5de5e1b NS-605 acceptance: no everyday read runs a declared provider, pin or measure; an unobserved target reads unknown
- 16a342a Note: tests ratchet counts machine-conditional tests
- 5849560 Ratchet tests_haystack 1159 → 1156 by hand: the three NS-606 front-door tests need a built hsr
- 7beb4ce NS-606 test: use a built hsr newer than crates/ instead of cargo --offline (CI's verify job has no crates); the parity job, which builds hsr, runs it
- b3cdd7b Ratchets after NS-549, NS-606, NS-350; reopen NS-549 (target not met); file NS-613 (native reads, second slice)
- 44c5fe7 Land NS-606 NS-350: close their register items
- 97a0225 NS-350: hsr answers register (list with filters) and sprint (the board) natively, with parity cases
- f4196a0 NS-606: file identity is integer nanoseconds in a versioned memo; hsr asks git once and skips the walk when the set's memo holds
- 3393f5f NS-606 acceptance: a 3,000-row, 7,000-input accepted provider repository is answered natively, same bytes; a changed input hands over
- 8d379f8 Land NS-549: close its register item
- adf3f79 NS-549: one git module for hs's process wrappers; drop unused imports and the per-command header boilerplate
- d7dcce5 File the architecture review's findings (NS-605..NS-612); NS-605, NS-606 join S-12 as P1s; decision: reads are observations
- d570ed5 Land NS-595: close its register item
- d182296 NS-595: input freshness reads the TypeScript hs's stat memos, never file contents
- 08edb2f NS-595: hsr answers provider and census repositories natively
- 1671f98 Ratchets after NS-596, NS-599; file NS-604 (land gives up when trunk moved by disjoint commits)
- bf89a69 Land NS-596: close its register item
- 1d2ecfe NS-596: a stats cache miss starts 5 git processes, not 17
- 55e2c5b Note: stats cache key moves on every run in a lane
- 640215b Land NS-599: close its register item
- f86c5f7 NS-599: keep the frozen paths in the package.json script (gates.test.ts reads them)
- 0c0cf84 NS-599: test:frozen fails when it selects no test files, and prints how many it ran
- 12c62a9 Ratchets after NS-597, NS-601
- 81278e4 Land NS-601: close its register item
- 385ac34 NS-601: tests learn that trunk is gated alone first (one more run; trunk fixture must pass)
- 6efa8de NS-601: gate trunk alone before bisecting; a trunk that fails its own gate blames no branch
- df3b534 NS-601 acceptance: the gate failing on trunk itself blames no branch
- d3379b8 Land NS-597: close its register item
- 80104d9 NS-597: the release gate bounds read_times at 3x, not 2x: 3.67 was read under ordinary load
- 4572670 Add a read-time measure the release gate bounds for the everyday reads (NS-597)
- 3691c09 Ratchets after NS-602, NS-603
- 844a301 Land NS-602 NS-603: close their register items
- 3ba6d0b NS-602: branches ahead of trunk are listed oldest first, ties by name, the same in next and the headline
- 5ad9f09 NS-602: the quickstart test expects the batch offer
- 60adc28 NS-602: next and bare hs offer the batch when two or more branches are unlanded
- 0ccce42 NS-603: init prefers bun when no lockfile and a script starts with bun
- 5a11b02 Note: hs support run NAME is rejected though people guess it
- 76e59df Close S-11 (v0.3.5) and plan S-12 by hand: the first hour obvious, every read fast, lean

## v0.3.5 (2026-12-16)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.5/install.sh | sh`

### Fixes

- NS-600: With [land] publish = "push" and a trunk that tracks no remote branch (a new repository pushed without -u)…

Commits since v0.3.4:

- 2c25fef Ratchets after NS-600
- 434783a File NS-601..NS-603 from the cold trial of the released v0.3.4
- b79a662 Land NS-600: close its register item
- a56fb66 NS-600: publish = push with no upstream refuses before anything lands, and names the fix
- 7458e6b File NS-600 (P0 #hotfix): publish with no upstream lands locally and blocks the queue

## v0.3.4 (2026-12-16)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.4/install.sh | sh`

### Enhancements

- NS-546: Plan S-10 smaller, at most ten items, leaving room for adopter feedback; carry the rest of S-9's plan as…
- NS-547: After v0.3.2, Kyrie's road test is the signal: answer issue #10 with the release and the measured numbers…
- NS-558: hs landing waits on CI around a landing (NS-554, Kyrie's land.sh): wait for main's push run to be idle…
- NS-575: Reply on issue #10 with v0.3.3: the replay first, the script map with its honest totals, the adapter's one…
- NS-576: A test that reads fixtures fails when a fixture is not tracked by git, so an ignore rule cannot hide one…
- NS-580: hs adopt mutations check (Kyrie issue #11, reqs 2-4): for each identity kind (item, pin, capability), in a…
- NS-581: Readiness by responsibility, not one verdict (Kyrie issue #11 req 5): hs shadow report --gate-readiness…
- NS-582: The shadow observation window is bound to exact identities (Kyrie issue #11 req 6): each observation records…
- NS-586: Keep the batch landing example and add a landing-first quickstart with the minimum config, existing checks…
- NS-588: Start the adoption walkthrough with a pinned standalone hs release and hs --version. Label Bun commands as…
- NS-591: hs init proposes the landing setup the README leads with (reproduced 2026-12-16 on a fresh scratch repo (bun…

### Fixes

- NS-578: A landing can publish a commit its gate never judged, and a restart can call an unpublished landing landed…
- NS-579: CI passes with a failing test: .github/workflows/haystack.yml runs hs verify --pure, whose default gate reads…
- NS-583: Two different dirty edits at one HEAD share an observation identity (review §2): pins recorded as SHA+dirty…
- NS-584: A provider response refreshed by a read overwrites the snapshot verify accepted (review §2): NS-520's…
- NS-589: hs next and bare hs are blind to landing work on a repository new to hs (reproduced 2026-12-16 on a fresh…
- NS-590: A landing with no [land] publish says landed while the remote is unchanged (reproduced 2026-12-16 on a fresh…
- NS-593: A landing entry can never be retired: failed, held, remote-red and unpublished may only go back to queued, so…
- NS-594: The first read after one new commit, or after an uncommitted register edit, rebuilds the register's history…

### Friction

- NS-592: hs help's 'start here' lists land but not landing, the command the README leads with (reproduced 2026-12-16…

Commits since v0.3.3:

- cffcaae Retro items get capabilities (lint:strict for the release); note on retro and release wording
- 0b8ab84 S-11 retro: NS-597..NS-599 filed; NS-549 to P2, carried to S-12
- 88c8114 NS-549 stays open at 29,064 lines (target 27,701); note on --accept-config
- 44a6851 Land NS-549: close its register item
- 5b1cb71 NS-549: the lobby and cron pins point at postbox again
- b2863b7 NS-549: accept the moved code's imports of hs (63, frozen apps/needle → haystack, never back) and count 1,129 haystack tests (30 moved to test:frozen, none deleted); owner approved 2026-12-16
- 20371a1 NS-549: keep lobby and cron in postbox (no pals → needle cycle); source_lines bound 29,100; the decision says what moved
- 8944337 NS-549: point the atlas pins at the tests that moved
- 9f639a8 NS-549: the cold run side no longer starts hs from hs; its test follows
- c87d3ba NS-549: drop dead exports, move projectId with its commands, lower the source_lines bound to 28900
- 189eaff NS-549: move cold's run side (runCold, judge, check, profileAgent) to needle with the cold command
- 69bef33 NS-549: move the agent commands to apps/needle (decision 2026-12-16)
- aa823cf Decide: the commands that serve needle, pals and agent-driving leave hs's catalogue, moving to apps/needle (NS-549)
- efd8424 Ratchets after NS-594
- 6f191c5 Correct the native-reads decision: the first read after a change is stats recomputing, not a history rebuild (NS-594); file NS-596
- 1a31deb Land NS-594: close its register item
- cb65fd0 NS-594: extend the history window from the cached HEAD; read blobs in chunks
- 9d76961 Ratchets after NS-558
- 076e7f1 Land NS-558: close its register item
- 861f674 NS-558: a CI timeout is exit 6, keeping 5 for the reverts guard (NS-559) as in Kyrie's land.sh
- 4bb8592 NS-558: landing queue journey expects exit 4 for a remote-red stop
- c3bc35a NS-558: hs landing run waits on CI around a landing (ci_status, exits 3/4/5)
- 3aa9aee S-11: add NS-594 (history rebuild after each commit)
- 4fcc708 Ratchets after NS-582
- 1c10b06 Decide: Rust answers the reads, Bun starts only for work that runs or writes (measurements 2026-12-16); file the history rebuild and front-door reach items, widen NS-350
- c8ccd04 Land NS-582: close its register item
- 9bcf962 NS-582: Bind the shadow window to exact identities: record them, keep or drop by rule, say why
- 5ff65cf Ratchets: tests_haystack 1120 → 1144, census (NS-580, NS-581)
- 5555fca Land NS-581 NS-580: close their register items
- 5a37075 NS-581: An observed external queue keeps active landing blocked, naming the gaps (issue #11)
- 7d730ff NS-580: Add hs adopt mutations check, locator declarations and the ineffective parity verdict
- 0c707dc NS-581: Report gate readiness by responsibility, never ready while the window is incomplete
- e96f981 NS-581 acceptance: readiness by responsibility in hs shadow report --gate-readiness (test.failing until built)
- 528c969 NS-580 acceptance: hs adopt mutations check, locator declarations and parity from confirmed mutations (Kyrie-shaped fixture, test.failing until built)
- 10d4b48 Notes: hs blocking on stdin when spawned; gen-commands has no script
- 059acb1 Ratchets: tests_haystack 1106 → 1120, census +8 (NS-589..NS-593)
- 8b1a861 Land NS-592 NS-591 NS-589 NS-593 NS-590: close their register items
- 73ca496 NS-592: Keep the offboard journey and the init land test honest after init stops rewriting scripts
- 61a23ad NS-592: Add landing to help's start here, and stop hs init rewriting the test script by default
- 5fe86e3 NS-591: Propose a landing gate and a commented publish line in hs init
- 3997af7 NS-589: Let hs next and bare hs see a failed landing entry and a branch ahead of trunk
- 23646c8 NS-593: Add hs landing retire, a terminal state for entries that will not land
- 0374cc1 NS-590: Say a landing without [land] publish is on local trunk only, not pushed
- 38e5ef5 File NS-593 (a landing entry can never be retired) into S-11; notes on verify's cost and leftover gate worktrees
- 4d4303d File NS-589..NS-592 from a cold run of the landing quickstart, and add them to S-11
- 12ac8f9 Land NS-584: close its register item
- 7918171 NS-584: Keep provider reads tied to accepted verification evidence
- 2edde56 Land NS-578 NS-588 NS-586 NS-583: close their register items
- 4e1c9ee NS-583: Bind dirty pin evidence to worktree contents
- f28224a NS-588: Update the adoption guide pin with each release
- 8fe89ad NS-586 and NS-588: Make landing and checks independent adoption paths
- 96e725f NS-578: Persist and publish the judged landing candidate
- 640ce0b Record S-11 adoption intake and sprint admissions
- e3bd58e Land NS-579 NS-576: close their register items
- 338b70c NS-576: Require Git-tracked landing adapter fixtures
- 946135a NS-579: Use the reference evaluator for configured Rust verify
- 7ac6748 NS-579: Require the test suite to pass in CI
- 4c298bc Plan S-11 around gate integrity and Kyrie's parity (issue #11): file NS-578..NS-585 from issue #11 and the 2026-12-14 code and register review (kept here, since the items cite it); close NS-546 and NS-575, done
- 0a0b0b2 NS-547: answered issue #10 with v0.3.3 (the replay, the script map, the adapter, the numbers)
- dd27e55 Close S-10 (released as v0.3.3) and open S-11

## v0.3.3 (2026-12-14)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.3/install.sh | sh`

### Enhancements

- NS-552: Kyrie's landing day, replayed with hs (owner, 2026-12-14: the landing pattern never came across in issue…
- NS-553: A [landing.external] adapter for Kyrie's queue (issue #10, 15 December): a script that reads queue.sh's…
- NS-554: Map Kyrie's landing and machine scripts (18 files, about 750 lines in scripts/landing and scripts/machine) to…
- NS-555: Lead with landing (owner, 2026-12-14: the landing flow was not advertised and the surface is large): the…
- NS-557: The integration worktree hs land gates in is prepared as the adopter's lanes are (NS-554 map of Kyrie's…

### Fixes

- NS-565: A failed landing entry's headline names the gate's command and a count, not the failing test, and gives no…
- NS-566: After a partial landing, the left-out lane is re-queued and gated again in the same run at the same sha it…
- NS-568: hs landing history prints UTC times while landing run's progress lines are local: reproduce…

### Friction

- NS-533: gh workflow run release.yml with a ~400-character -f summary got HTTP 500 twice from GitHub; without it the…
- NS-567: hs landing run --apply prints nothing for its first ~11 s: reproduce: docs/adopt/kyrie-landing-replay/run.sh…

Commits since v0.3.2:

- d272eac S-10 retro (NS-575..NS-577 filed as #retro items); release gate source_lines bound 30,341 → 30,489 with the owner (2026-12-14), S-11 starts with NS-549
- fe5c750 Land NS-533 NS-555: close their register items
- fc0c490 NS-555: the README and docs/adopt.md lead with landing: the replay's real run (a batch split, the bad branch named, main green), three commands, and the script-by-script map for a repository with its own landing script
- cfa367c NS-533: hs release --apply sends release.yml the version alone; the workflow groups what closed from the register itself, so a long -f summary (HTTP 500 from GitHub) is never sent
- d055642 Land NS-557 NS-568 NS-567 NS-565 NS-566: close their register items
- 9797cd6 NS-568: landing history shows local times and says the zone once
- 45774e1 NS-567: landing run --apply says trunk status and sha, then the entry and its lanes, before the gate starts
- a7a83af NS-565: a failed entry leads with the failing requirement and test, then a next: line
- 543e5b5 NS-566: a left-out lane is kept as failed at its sha and trunk, not gated again in the same run
- bb389c8 NS-557: the [land] example uses setup alone; say that a linked directory must not be one setup writes to
- 7bfd979 NS-557: [land] link and setup prepare the integration worktree once, before the gate
- 032a5d9 File NS-570..NS-574: Kyrie's issue #10 asks not yet filed (feature-map test selection, next ranking, mission layout, writes to the kind's home, ratchets a branch moves)
- e53534b S-10: add NS-567 and NS-568 (landing-words lane)
- 2de774c Ratchet after NS-552..NS-554
- 8c45085 Land NS-553 NS-554 NS-552: close their register items
- 1bc32cb NS-552: the rerun steps use a fresh temporary directory, not this machine's scratch path
- 0c1bfdb NS-552: Kyrie's landing day replayed with hs landing on a local sandbox
- beea58f NS-554: map Kyrie's landing and machine scripts to hs in docs/adopt.md
- c2a55d8 NS-553: commit the queue.log fixtures, which the repository's logs ignore rule had kept out
- ed6b41c NS-553: Kyrie adapter reads the queue file by path, batch lines and queue.log's red stops; fixtures in Kyrie's formats and a tier-0 test; the config line in landing.md
- ab6e84f File NS-565..NS-569 from the replay of Kyrie's landing day (NS-552), with reproductions; NS-565 and NS-566 enter S-10; NS-557 gains the replay's evidence
- 75374b3 File NS-557..NS-564, the gaps the map of Kyrie's landing scripts found (NS-554); NS-557 and NS-558 enter S-10
- 24c4e2d Plan S-10 with the owner: landing shown on Kyrie's own repository (NS-552..NS-556, filed here) and NS-549's cut; eight items, the planner's 24 carried back
- 6b0171f Close S-9 (29 of 47 done, 18 carried; released as v0.3.2) and open S-10

## v0.3.2 (2026-12-14)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.2/install.sh | sh`

Closed in the register:

- NS-326: Help from the registry: hs help groups commands; hs help COMMAND prints its man page (description, options, examples, exit codes, see also, antonym); docs/haystack/commands.md is generated; lint fails a command without summary, man page or group (docs/decisions/2026-12-07-surfaces-registry-and-scale.md)
- NS-328: hs support NAME runs the repository's own scripts, found one way: [support.NAME] first, then executable tracked files in script/ ([support] dir) described by a '# hs: …' line; hs NAME is short for it unless a built-in has the name, and lint names the collision (docs/decisions/2026-12-07-surfaces-registry-and-scale.md)
- NS-336: hs plan "my work": size the work (initiative, epic, story, defect), find and rank its register rows and propose missing ones as a dry-run patch, summarise recent changes and touched proofs, have a planning agent (local first, advisory) read the designs and decisions that mention it, show its numbers as progress bars, and end with one literal next step: an hs command, or a short script of hs commands to read and run (docs/decisions/2026-12-07-surfaces-registry-and-scale.md)
- NS-511: hs release knows the sprint: on 2026-12-11 it offered v0.3.1 on day 1 of S-8 with 9 of 37 planned items done and nothing said; a release is the close of a sprint ([sprint.retro] release = required), so hs release names the running sprint and its state, refuses before the sprint's retro is recorded, and allows an out-of-cycle release only as --hotfix --reason R, recorded in the sprint file
- NS-516: A queue entry whose lane no longer applies records only "hs land: nothing-to-land"; the dry run names the conflict and the file. Repro 2026-12-11: Q-ef39bb vocab@f7dcc165 after NS-300 landed → queue said nothing-to-land; hs land vocab said "conflict vocab (4 commits) — does not apply… behind main changes to apps/haystack/src/commands/kit.ts". The queue should keep that line and name the rebase.
- NS-517: Free words reach a support task only from a terminal (NS-217's decision, docs/decisions/2026-12-11-support-task-inputs.md): MCP run_capability tags its runs origin "direct", the terminal's tag, so only the absence of args keeps words out. Give MCP its own origin, and refuse args from any origin but a terminal.
- NS-520: Register reads are silently stale when a provider's inputs changed (Kyrie, issue #10, 2026-12-11, hs 0.3.1): after an uncommitted edit to doc/architecture/bugs.md, hs register show answered 'no item' for a row the provider emits, until hs verify ran, and nothing said the answer was stale. Check the provider's declared inputs (content hash) on read and re-run when they changed, or at least print 'snapshot at REV, inputs changed since: hs verify' #kyrie
- NS-521: hs stats reads in under 100 ms (owner, 2026-12-11: 0.65s): start git once per process, cache the summary by HEAD and worktree digest, compute only what it prints (today: about 12 git spawns, a scan of every test file, and health and gate work it never prints) #retro
- NS-522: hs stats says what it means (owner, 2026-12-11: 'blank', 'what is evidence?'): the evidence line becomes proof in plain words (claims checked here, tests holding up 3+ claims), unowned moves to the work line, kinds counts open items (91 defects ever, 1 open), and the summary opens with one sentence of what is in flight, blocked and next #retro
- NS-523: hs stats is stale while work lands (2026-12-11): next named NS-340 while it was landing, landing counted 14 failed entries that later entries superseded, and it said 0 active with 6 lanes in flight #retro
- NS-524: Tier the suite (owner, 2026-12-11: the inner loop is too slow): the land gate runs check, lint, boundaries, parity, fast tests and the tests of touched files in about 2 minutes (durations.json picks); the nightly and the release gate run everything; a red nightly opens an issue and bisects. Kyrie's feature-map-domain selection (issue #10) is the experiment to try for 'touched' #retro
- NS-525: A gate runs its cheapest requirements first and a bisect says so (2026-12-11: Q-2575b5 ran the 6-minute suite 7 times before reaching a 6-second parity failure each time): order check, lint, boundaries and parity before the suite; announce each bisect or retry step #retro
- NS-526: A lane's --item closes on landing even when no commit leads with that id: NS-461 was closed by 'Toward NS-461' commits (Q-601b06, 2026-12-11) and had to be reopened #retro
- NS-527: hs sprint retro --apply says it files the actions as #retro items but filed none: S-8's nine actions stayed only in docs/sprints/S-8.md (2026-12-11, hs sprint retro --answers … --apply)
- NS-528: hs register history prints a reason change as 'reason  → closed : fixed in save.ts'; it should read 'closed: fixed in save.ts' (repro: register set T-2 --state closed --reason 'fixed in save.ts' --apply; register history T-2) #retro
- NS-529: hs boundaries --mermaid: the module graph as a Mermaid flowchart (layers as subgraphs, crossings marked), to paste into a README or PR; hs site can draw it (owner, 2026-12-11)
- NS-530: hs verify is about 10x Kyrie's native gate (4-6 s vs 0.48 s, issue #10): most is the provider (2-2.5 s warm) and its 1.9 MB manifest. An incremental provider protocol (only sources whose inputs changed) and a compact transport #kyrie
- NS-531: hs next knows an adopter's plan (Kyrie, issue #10: 3.1 s, and it suggested '383 questions need a ruling' and a random row): read a declared supported slice and active queue (Kyrie's planning.json slice and active), rank slice P0/P1 defects first, respect queue caps, and run in under 0.5 s #kyrie
- NS-534: hs adopt parity separates agreement from completeness (Kyrie, issue #10, adoption report req. 1): --json says established:true while the item, pin and capability mutations were not run; add counts of cases run, not run and required, and established only when every required case ran
- NS-535: A provider names where an identity is declared apart from the proofs that vouch for it (Kyrie req. 2): the missing-pin mutation deleted a proof test line, but Kyrie's pin identity comes from a feature scenario, so the provider still emitted it; the manifest gives a declaration location, and the mutation removes that
- NS-536: The promotion parity test fails when a required case did not run (Kyrie req. 3): the focused provider test stays cheap; an opt-in promotion test asserts complete coverage, not only that executed cases agree
- NS-537: Generated subprocess tests are robust (Kyrie req. 4): the generated provider-contract test crossed bun's 5 s default on a cold run, then parsed empty stdout as a JSON error; assert exit status with stderr before parsing, and take the repository's timeout
- NS-538: Report setup and provider cost separately (Kyrie req. 5): provider 2-3 s, clean-worktree validation 29 s, parity 75 s, dominated by repository bootstrap; say which is which, so lane placement and optimisation are obvious
- NS-539: Adoption census plans authored identities without inventing them (Kyrie req. 6): 1,359 met scenarios, 200 with stable ids; list the 1,159 gaps and suggest reviewable ids, never derive durable identity from prose, test names, paths or lines
- NS-540: init and adopt respect test topology (Kyrie, issue #10): a generated test file changed Kyrie's modulo shard membership and exposed unrelated isolation failures; read explicit lane and shard configuration, offer workflow-only validation, and never write a discovered test file without showing which lanes or shards change
- NS-541: hs landing shows an external queue (Kyrie, issue #10, 12 Dec): a command prints the adopter's queue (Kyrie: <tag> <worktree> <sha> lines marked done or failed) and hs landing shows it with what bit Kyrie: a failed entry nobody requeued or retired, a dead watcher or held locks, a red nightly beside a green push lane; no change to how they land
- NS-542: Heavy runs take a machine slot (Kyrie's heavy.sh, issue #10): a support task declared heavy waits for one of [machine] slots (a lock directory shared by every checkout and lane on the machine, holders named, dead holders cleared) so a landing's suite is not starved by lanes' suites; on 2026-12-14 four agents' parallel suites (load 23) made a landing's suite take 4m51s instead of 90 s and time out land tests
- NS-548: register history on a large tree spends almost all its time in git grep over every tracked file (1.8 s on Kyrie's clone here): search the register's sources and text files only, or say what it searched #retro
- NS-550: The freshness check costs ~80 ms per read on a large tree (Kyrie: glob ~25 ms and stat ~50 ms over 7,297 input files; register show 0.09 s on 0.3.1, 0.19 s now, the price of never answering stale): keep the matched file list while no directory under the inputs changed, and stat in one pass; aim at 30 ms

Commits since v0.3.1:

- 6c02926 Release gate: source_lines bound 30,192 → 30,341 with the owner (2026-12-14), after the perf cycle (NS-548, NS-550); NS-549 still cuts back under 27,701
- 8a82ec9 Ratchet: tests_haystack 1085 → 1088 (NS-548, NS-550)
- 41f76ff Land NS-548 NS-550: close their register items
- 05607d3 NS-550: a read's freshness check on a large tree costs ~10 ms, not ~80: the input file list is kept while no directory under it changed, files are statted concurrently into one hashed array, and HEAD is read from git's files when it is the snapshot's own revision
- 1762fd0 NS-548: register history reads citations from a per-commit index, not a grep of every tracked file
- ebb8234 S-9: add NS-548 and NS-550 (a perf cycle before v0.3.2)
- c6d6415 File NS-550 (the freshness check's cost on a large tree) and NS-551 (an incremental provider protocol), from the perf review on Kyrie's tree
- fba388c Release gate: source_lines bound 27,701 → 30,192 with the owner (2026-12-14), against NS-549 (P1, S-10's first item: back under 27,701)
- aa0e5dd Place the S-9 retro items (NS-543..NS-548) under their capabilities
- 366d9e1 S-9 retro: what went well and badly, and six actions filed as #retro items (NS-543..NS-548); census +6
- e6e3a2a Tests forget the machine slot their parent holds: a suite run as a heavy task (NS-542) passed HAYSTACK_SLOT to its tests, and the slot tests found their slot already held (4 failed under hs run repo:test, passed under bare bun test)
- 973af0f Ratchets: tests_haystack 1062 → 1081
- 57c2d1d Land NS-517 NS-539 NS-542 NS-527 NS-526 NS-528 NS-516: close their register items
- 7614906 NS-526: refine: an item stays open only when the lane's commits name it in passing and none leads with it; a lane whose commits never name its item still closes it (the first rule broke lanes made for an item, whose commits say what they did)
- 7970494 NS-528: register history reads a reason given at closing as 'closed: fixed in save.ts'
- bdd60a0 NS-516: a queue entry that cannot land records the conflict, the file and the rebase the dry run names, or that its changes are already on trunk
- cafdc96 NS-526: a lane's --item closes on landing only when a commit subject leads with it; otherwise the landing says it stays open
- abc41d4 NS-527: sprint retro --apply files actions written one per line, says which ids it filed, and links an action that already has an item
- a0cb2ad NS-542: heavy support tasks take a machine slot
- 36ed3b2 NS-539: hs adopt ids, the identity census: authored vs unidentified claims (a provider's optional unidentified list), and a suggested id per gap for a person to review; never derives identity, never edits sources
- 61e3ee2 NS-517: free words reach a support task only from the CLI; MCP runs carry origin mcp
- e157325 S-9: add NS-526 NS-516 NS-528 (the S-8 retro's defects)
- 7c84d0b S-9: add NS-542 and NS-539
- 781bee0 Adopting hs leads with what a repository with its own control plane gets on day one, with nothing replaced
- 9128709 Close NS-530 (verify on Kyrie's tree is as fast as their native gate)
- 1d87620 Ratchets: census +1 (NS-542), tests_haystack 1022 → 1062
- 2bdc647 Land NS-541 NS-540 NS-534 NS-531 NS-537 NS-538 NS-535 NS-536: close their register items
- 7db59cb NS-531: hs next knows an adopter's declared plan ([plan] command: slice defects, queues with owners and caps, recent ids), and stops computing what it does not print
- 0be5d64 NS-534 NS-535 NS-536: hs adopt parity separates agreement from completeness, a provider names where an identity is declared, and the promotion test fails when a required case did not run
- 37dda4b NS-534 NS-535 NS-536 acceptance: parity completeness, declared identities, promotion test
- 901c3d2 Layers: staleness.ts (NS-520) is workflow: it runs a provider, and only the experience layer imports it
- 85f60bc NS-537, NS-538, NS-540: adoption respects test topology, the generated test is robust, and setup is timed apart from the provider
- 91245b5 NS-541: hs landing shows an external queue ([landing.external]), with the alerts a person needs; Kyrie adapter and worked example
- d2f5c23 File NS-542: heavy runs take a machine slot (a landing's suite starved by lanes' suites, 2026-12-14)
- c4834b0 Ratchets: census +8 (NS-534..NS-541)
- a58ce70 S-9: add NS-531
- d4af279 S-9: file NS-534..NS-541 (Kyrie's adoption report, test topology, a view of their landing queue) and plan them
- 0311853 NS-530: on Kyrie's tree, reads and verify stop re-reading 282 MB of inputs and stop asking git twice
- fcb4a4d Close NS-524 (met by --parallel; the tiers experiment stays on lane/tiers)
- 04144c7 NS-524: the suite runs its files in parallel, one worker per core: the whole suite in ~90 s, not 6.5 min, so the land gate keeps every test and the passing-tests ratchet
- a2eb931 Land NS-529: close its register item
- 65cb2c2 NS-529: hs boundaries --mermaid prints the module graph as a Mermaid flowchart
- 3710322 Ratchets: census +14 (NS-520..NS-533), tests_haystack 971 → 1022 after the S-9 batch
- d4e2338 Land NS-336 NS-520 NS-525 NS-521 NS-326 NS-328 NS-511 NS-523 NS-522: close their register items
- d7bdb37 Regenerate the command docs after restacking stats-fast
- 8388968 NS-523: hs stats is current
- 484916b NS-522: hs stats says what it means
- a3ab58f NS-521: hs stats reads in under 100 ms warm: git asked once, only what the summary prints, kept between runs
- 3444664 NS-525: a gate runs built-ins first, then its support tasks shortest-first by recorded time (the receipt keeps the declared order); bisect trials are fail-fast and announce what they gate
- 85443c4 NS-525 acceptance: a gate runs its cheap requirements first and a bisect says what it gates (tests first; they fail until the fix)
- b592fab NS-520: a register read re-runs a provider whose inputs changed since its snapshot (hs and the native hsr, which hands over), and says so; never a silent stale answer
- be79f89 NS-520 acceptance: register reads never answer silently from a snapshot whose provider inputs changed (tests first; they fail until the fix)
- 7ba7791 NS-326: the lane antonym says lane add, as the vocabulary test requires
- df53c83 NS-326: reconcile with the vocabulary work: main's see and examples (no hs prefix), one built-in words source, examples and see-also for site, antonyms for the remove verbs
- 1b4d0bc NS-328: the collision and undescribed-script warnings skip what config already names; hs init proposes NAME-script for a built-in's name
- b9c7975 NS-328: discover script/ tasks lazily (no git process for commands that never read tasks); adopt e2e allows the collision and undescribed-script warnings
- 13c09a5 NS-336: plan's examples and see-also (NS-326's registry check); regenerate commands.md
- e206d77 NS-336: hs plan "my work": size it, rank its register rows, propose missing ones as a dry run, recent changes and proofs, designs, an optional [plan] advisor, one next step
- aea8c48 NS-511: regenerate docs/haystack/commands.md
- 5b1cf3e NS-511: the json-shape test allows the sprint line that does not apply
- 2b91495 NS-511: hs release knows the sprint: a precondition line, refuses before the retro, --hotfix --reason R recorded under ## Hotfixes
- ec2dbd8 NS-328: hs support runs the repository's script/ executables ('# hs:' line), found after [support.NAME]; lint names built-in collisions
- 3c777c3 NS-326: man pages from the registry: examples, see also, antonym; generated docs/haystack/commands.md; a registry check that every listed command is whole; an unknown command is one line with the nearest
- c57704a Gate progress is a switch in the landing runner's process, not an environment variable it sets: the land gate's suite inherited HAYSTACK_PROGRESS=1 and every hs --json a test spawned ended in a progress line (8 tests failed in the landing only)
- a9f6225 Tests run hs in UTC, as bun test runs itself: after 7 p.m. in New York the retro test's note dated 'today' (UTC) was tomorrow to the hs it spawned (local), and main's suite failed
- 7eca1aa S-9: file NS-520..NS-533 (the S-8 retro's actions, the owner's points, Kyrie's first trial on issue #10) and plan the first nine
- 31c2030 S-8 closed (56 of 70 done; review frozen, tagged sprint/S-8); S-9 planned

## v0.3.1 (2026-12-11)

Install: `curl -fsSL https://raw.githubusercontent.com/jweissman/needlestack/v0.3.1/install.sh | sh`

Closed in the register:

- NS-165: A note tool on both MCP servers (haystack note: raw intake), so friction goes where it belongs instead of a register_add with kind=friction
- NS-177: hs register add takes the next free id when --id is omitted: in planAdd (apps/haystack/src/register.ts), an empty id becomes the most common id prefix among the register's items (initiatives excluded) and one more than its highest number (AB-3, AB-12, AB-7 → AB-13); the patch description names the new id, and hs register add prints it. A given id is used as given; an existing id is still refused
- NS-199: hs register add and hs note warn of near-duplicates with local embeddings: the three most similar items at or above 0.82 cosine (nomic-embed-text), so the writer merges or writes it differently; it says so and carries on when no embedding model answers. In the 2026-12-02 sweep all four known duplicates scored 0.82-0.88, ranking 11th-179th of 17,766 pairs
- NS-212: Evidence health: tests that prove several claims (fragile bottlenecks), claims whose test is gone or renamed, open items with no executable path, owner or recent evidence; one report, every number linked to its rows
- NS-214: hs register show ID explains itself the way the gists ask every verdict to: the row as written (its words, file and line), the item as read (its state), and where it lands in each view (punchlist rank and why, atlas place, next best reason)
- NS-215: A register may be more than tables: wanted behaviour as scenarios in feature files beside the code (the Kyrie shape, where a met scenario names its spec and test), read as items and pins without moving them
- NS-217: Words after a support task reach the repository's wrapper as "$@" only from the terminal; decide whether needle jobs and MCP calls may pass them too (as a declared args input), or only named inputs
- NS-218: Registers in other Markdown shapes: checklists ('- [ ] KS-1 what #tag', [x] closed), a heading per issue ('### KS-1 Title' with field lines), and one file per issue with front matter; read in place like tables, with source lines, and written back in the same shape
- NS-299: Checks without a shell: argv commands and built-in providers (search.count, source.lines); a shell pipeline only with shell = true; hs explain says which a check uses (docs/design/2026-12-04-haystack-maturity.md, review 1.6)
- NS-300: Proof strength on every pin verdict: reference (declared), runner (a recorded run) or provider (vouched), with freshness, so a static presence never reads like a passing run (docs/design/2026-12-04-haystack-maturity.md, review 1.7)
- NS-327: Command coherence: antonyms in pairs (onboard/offboard with init as an alias, pin remove, ratchet remove), singular addresses one and plural all, one word per idea with old names as quiet aliases, one flag per effect (docs/decisions/2026-12-07-surfaces-registry-and-scale.md)
- NS-340: MCP from the registry: the MCP server's read tools are the registry's show and check commands, with their summaries as tool descriptions, so a command added once reaches people, the steward and MCP alike (NS-295 left MCP on capabilities by name)
- NS-365: A failed release says so where it was announced (issue #6): when release.yml's preflight refuses a hand-pushed tag, it comments on (or opens) an issue naming the tag, the refusal and the command that releases instead
- NS-374: Commands that make worktrees or run checks say so before they start (issue #10): hs adopt parity, provider check, land and work print what they will create and run, and how long the last run took, before doing it
- NS-377: Close on proof (issue #10): hs register show ID names the passing pin or test that would permit closing it, and what remainder still needs its own row; closing without one says so (relates NS-214)
- NS-400: hs land warns when a lane's base is behind trunk changes to the same files (today a command-file split deleted core.ts under three lanes; each found out only at rebase or at the landing gate), and hs lane rebase LANE replays it onto trunk, naming each conflicted file and the trunk commit that moved it
- NS-403: hs land treats a lane's edit to a ratchet baseline (ratchets/*.json) that lowers a bar or drops an entry as a config loosening, refused without --accept-config like a .haystack loosening (NS-388 covers only .haystack)
- NS-454: register add's look-alike check fires on most adds (0.82-0.91 for plainly different items) and matched an item added a second earlier in the same batch; raise the bar or compare against older items, and measure its precision (note 2026-12-08)
- NS-455: register add --capability X accepts a capability the atlas does not have (only lint says so later); refuse it or name the nearest capability at write time (note 2026-12-08)
- NS-456: register set takes several ids, or a selector (--capability C --state open), as one dry-run patch: holding 34 items took 39 calls (note 2026-12-09)
- NS-458: A pin whose test name has ; or () and no backticks fails verify as 'does not hold' and verify suggests hs validate; lint resolves pins and names the unparsed test name as the cause (note 2026-12-08)
- NS-463: A landing runs the test suite three times: [support.parity] makes hs and hsr each evaluate the tests_haystack ratchet, whose from = "repo:test" reruns the suite on the live repo (NS-450 lane note, 2026-12-10). Parity compares kernels, so it should compare a from-ratchet over one shared captured output, or skip support tasks: a landing runs the suite once
- NS-468: hs stats "open by" counts any text in the priority column: on Kyrie (sources open-register.md, bugs.md) it prints "open (2026-12-01) 2 · **P1, recurring** 1 · duplicate of PB-21b (19 Nov, audit): search built …" from rows whose cell count differs from their header (2026-12-10). Count recognized priorities; the rest as "unreadable N (hs lint)"
- NS-470: hs lane rm removes the working copy of a lane that a running or queued landing names (2026-12-10: removed support-receipt while its landing waited in a chain; re-adopted from the branch). lane rm refuses a lane under a held landing lease or in the landing queue, as it refuses --delete-branch on unlanded work
- NS-471: Rehearse Kyrie adoption before the integrator does: on a fresh clone of github.com/jweissman/kyrie, a release-candidate hs (the compiled binary) follows hs init to adopt its planning appliance as a provider, then hs verify holds as a gate within a time budget; every finding is filed with its reproduction. Mission m1 gains it as a target: its other targets measure needlestack, not the goal (review 2026-12-10)
- NS-473: The compiled hs loads .env from the current directory (bun build --compile autoloads it, as it did bunfig.toml before NS-466): a repository .env leaks into hs. Decide and say: load none, or only the target repository .haystack env
- NS-474: hs help NAME for an unknown name exits 0 after "hs: no command NAME" (2026-12-10: `bun bin/hs help stack; echo $?` prints 0); it exits 2 like an unknown flag (NS-467)
- NS-478: The provider skeleton hs adopt provider writes imports "needlestack/packages/provider/src/index.ts", which an adopter repository cannot resolve after the documented bun install --global (rehearsal 2026-12-10: "Cannot find module" in Kyrie). The skeleton is self-contained (the schema-1 helpers inline, about 20 lines), or the docs and the skeleton say bun add -d github:jweissman/needlestack#vX.Y.Z
- NS-479: A provider that prints a bare JSON array (Kyrie: bun scripts/haystack.ts issues --json) fails hs provider check with "the manifest is not a JSON object"; the message says the shape to wrap it in ({ schema: 1, revision, items: [...] }) and points at the skeleton (rehearsal 2026-12-10)
- NS-480: When a census ID disappears, hs verify says "pin: provider:native does not hold: … 1 items in ratchets/haystack-census.json are missing: R9-05" and "next: hs verify" (rehearsal 2026-12-10, a row deleted from Kyrie bugs.md). Say "register: R9-05 disappeared from provider native", and next: restore it, or retire it with the census command
- NS-485: The scene shows the value (docs/design/2026-12-11-output.md §3): examples/orchard, every claim holds, a refactor renames a test and a TODO slips in, hs verify names both, they are put right and verify passes; captions typed as shell comments; in colour; about 30 s (owner, 2026-12-11: "that video is incredibly boring")
- NS-487: The porcelain is obvious (docs/design/2026-12-11-command-audit.md §1, §5): hs alone prints the status summary (hs stats) and one line naming the porcelain; hs help lists the porcelain first (init, verify, next, register, atlas, repo, lane, land, sprint, mission), then each area; the frozen agents and pals commands are hidden from help and still run by name (owner, 2026-12-11: "important enough to adoption to go ahead of everything")
- NS-488: Every bare command does something (docs/design/2026-12-11-command-audit.md §6): pin, ratchet, trend, validate, adopt, provider, explain, support and mission with no arguments show their overview instead of "that is not a use of"; agents and profile say what they are; an inventory test runs every non-hidden reading command bare on each example repository: a documented exit, never "not a use of", output and time recorded
- NS-489: hs repo is the code, as deep as the register (docs/design/2026-12-11-command-audit.md §2): hs repo is a portrait (size, tests to source, largest, hotspots, domains with risk, boundaries in a line, trunk against origin: ahead, behind, CI at HEAD); hs repo TASK runs a repo: support task (hs repo test); hs repo tasks lists them; hs repo push publishes trunk the declared way
- NS-490: hs landing run does what a person did around hs land: [land] publish = "push" pushes trunk after each landing (a named step, never a command it was handed), [land] tidy = true removes a landed lane, and hs landing enqueue --accept-config --reason R records a config approval with the entry (owner, 2026-12-11: hs should run the landing loop, not a shell script)
- NS-491: hs next: at most four next steps, each a different intent (fix, ship, decide, learn), each a command to run and why in a clause; --json is [{intent, command, why}] so an agent picks one; replaces the per-command next: hints where it can (docs/design/2026-12-11-command-audit.md §1)
- NS-492: hs decide: every open question that needs a person ruling, in one list (owner, 2026-12-11: "an outbox of architecture questions that need human rulings"): direction items a person owns, design docs with Status: proposed, Open sections in decision records and design docs, untriaged notes; one line each: the question, where, age, what it holds; hs decide ID --ruling TEXT --apply records the ruling (the item set, a design doc marked accepted, a short decision record when it decides architecture); hs next decide points here, and held work is not offered as a decision
- NS-493: A batch landing drops a member that does not apply and still reports the entry landed: on 2026-12-11 hs landing run landed Q-166d7c (runner, porcelain, bare, repo-cmd, next) as "landed; trunk status not declared" while its receipt shows next status conflict "does not apply on the batch with rebase-ff" and NS-491 was not closed. Reproduce: enqueue a --batch whose last lane conflicts with an earlier one; hs landing run --apply. A batch with a member left out says so in the run, the queue and the receipt, and the left-out lane stays queued
- NS-494: hs land replays a lane whose commits are partly on trunk already and calls it a conflict: lane/next was rebased onto lane/repo-cmd (so it carried repo-cmd commits); stacked after repo-cmd in one batch it failed "does not apply on the batch with rebase-ff", while git rebase main in the lane dropped the already-applied commits and applied cleanly (2026-12-11). Replay skips commits whose patch is already on the stack, as git rebase does
- NS-495: The support cache (cache.json in the git common dir, measure.ts:66 and :138) is read, changed and written in place, shared by every lane: concurrent lanes drop each other entries (the NS-472 lane saw a repeated hs verify miss the cache with nothing changed), and a torn read reads as empty. Write through a temp file and rename, merging on write
- NS-496: Two tests fail with no home directory and no git identity (env -i PATH HOME=<empty dir> bun test, 2026-12-11): "a parity run does not run the support task a ratchet reads, and names the ratchet it left out" and "verify refuses a tasks that is not a boolean"; also land "bisect finds every culprit" and plumbing "exit codes" still stop at 5000 ms there, despite the 20 s default (NS-486): they set their own timeout
- NS-497: hs gate: a "lint:strict" requirement where warnings also fail, required by the release gate (owner, 2026-12-11: "tighten ratchets and assert any other quality gates we want to enforce"); hs lint --strict already exists, the gate cannot ask for it
- NS-498: bare hs sprint with no streams configured exits 2; it should print one line saying how to declare a sprint and exit 0, like the other bare overviews (wave A acceptance, lane/wave-a-accept: `bun bin/hs sprint; echo $?` in a repo with no [sprint] prints the usage and 2)
- NS-499: hs release: what the next release holds, grouped by kind (enhancements, fixes, friction) in the register's words, the version its semantics give (a sprint a patch, a mission close a minor), and every precondition release.yml checks (main CI green at the commit, a newer version, an untaken tag, the release gate); --apply dispatches release.yml with those notes; hs release status shows the last run and its tag (docs/design/2026-12-11-command-audit.md §3)
- NS-500: Coalesce status and views (docs/design/2026-12-11-command-audit.md §4): news, attention, health and doctor become hs stats sections; kanban, punchlist, streams, epics, tidy and burnzone views of hs register; initiatives and nominations go to hs sprint; trend NAME is hs ratchet NAME --trend, baselines hs ratchets --baselines; shadow, provider and offboard are hs adopt shadow|provider|offboard; every old name stays a hidden alias for one release and help lists only the new
- NS-501: Parity runs no support tasks: [support.parity] runs the whole suite twice more (both kernels run the tests_haystack from-ratchet task), so hs gate land takes ~6 min after the suite already ran once (note 2026-12-10); a parity run compares kernels on judgement and names the ratchets whose task it left out (as NS-450 began)
- NS-502: hs boundaries passes a module under a layered path that no layer lists (note 2026-12-10, the NS-447 lane: sprint-retro.ts was in no layer and escaped the check); boundaries warns, naming the module and the nearest layer
- NS-503: The landing runner's tidy deletes the lane and branch of a member it left out: on 2026-12-11 Q-abc6e0 (old runner, before NS-493) bisected strict and evidence-smash out as culprits, said landed, and "tidied lane strict … evidence-smash", deleting lane/strict and lane/evidence-smash (restored from their tips b7647fa and b40eee4). Tidy touches only lanes whose changes stacked and landed; a left-out lane keeps its working copy and branch
- NS-504: The provider skeleton (hs adopt provider --apply, no command) types an item as id, what, state, capability only: the integrator could not tell how to pass priority, kind, owner, section or pins, so Kyrie's gate had 1,527 missing-priority lint warnings and none of its 1,358 met feature pins; the skeleton lists every manifest field with a pin example, and providers.md the same (rehearsal 2 (NS-471, 2026-12-11, hs 0.3.0 b7f9f61 on a fresh Kyrie clone; docs/missions/1/alpha/r1/rehearsal-2026-12-11.md))
- NS-505: hs provider check says every item has what and state, then hs verify fails 36 times on unknown state "reference", one line per item located as provider:native:3279 (a manifest index); provider check judges state vocabulary as verify does, and unknown states are grouped by state with a count and examples (rehearsal 2 (NS-471, 2026-12-11, hs 0.3.0 b7f9f61 on a fresh Kyrie clone; docs/missions/1/alpha/r1/rehearsal-2026-12-11.md))
- NS-506: hs provider check blames node_modules for a missing file that is uncommitted (Module not found scripts/haystack-provider.ts: "node_modules is linked but the dependency is still missing") and for git-ignored generated files (data/catalog/orsino/abilities.json, made by Kyrie's postinstall); it names an uncommitted file as uncommitted, and a generated one as needing [adopt] setup with the postinstall proposed (rehearsal 2 (NS-471, 2026-12-11, hs 0.3.0 b7f9f61 on a fresh Kyrie clone; docs/missions/1/alpha/r1/rehearsal-2026-12-11.md))
- NS-507: hs init after adoption proposes package.json "haystack": "hs verify" though Kyrie's package.json already has a "haystack" script (its own gate); init never proposes a script name that exists (rehearsal 2 (NS-471, 2026-12-11, hs 0.3.0 b7f9f61 on a fresh Kyrie clone; docs/missions/1/alpha/r1/rehearsal-2026-12-11.md))
- NS-508: hs adopt parity with no [adopt.mutations] headlines "no disagreement; 3 cases not run", which reads as success; and a mutation hs catches and the native gate misses (a deleted row: only hs's census sees it) counts as a disagreement and a reason not to promote; parity leads with cases not run, and names hs-stricter apart from real disagreements (rehearsal 2 (NS-471, 2026-12-11, hs 0.3.0 b7f9f61 on a fresh Kyrie clone; docs/missions/1/alpha/r1/rehearsal-2026-12-11.md))
- NS-509: hs release on a repo with no tag (Kyrie) lists all 1,828 closed items as Enhancements, and its last line reads "not ready: main's CI is green at 9f7afc6; the release gate"; it caps groups, counts a first release's history, names checks as nouns, and says when there is no release workflow (rehearsal 2 (NS-471, 2026-12-11, hs 0.3.0 b7f9f61 on a fresh Kyrie clone; docs/missions/1/alpha/r1/rehearsal-2026-12-11.md))
- NS-510: hs land closes only the first item of a commit subject that lists ids with spaces ("NS-504 NS-505 NS-507: ..." closed none of them on 2026-12-11, Q-71c867; "NS-497 NS-498: ..." closed NS-497 only through the lane item): leadingIds accepts "A-1, A-2 and A-3:" but not "A-1 A-2:"; a space-separated leading list counts too
- NS-512: hs stats sprint is not a section ("no section sprint: register, plan, gates…", 2026-12-11): the sprint view lives only in hs sprint, and the summary line "S-8 day 1 of 13" leads nowhere; stats gains a sprint section (or the summary points at hs sprint), as it has plan
- NS-513: hs sprint lists iced (held) items as planned work: S-8 shows NS-294, NS-301, NS-304 (held 2026-12-11) in its 9/37, so the bars understate progress and the plan reads stale; held items are shown apart and not counted, and hs sprint add/remove keeps the plan honest mid-sprint
- NS-514: hs sprint cycle (dry run) runs for minutes with no output on needlestack (2026-12-11; it was still running after a minute and the user backgrounded it); it says what it is doing first (NS-374) and reads only
- NS-515: hs register set --pri cannot say why: --reason is refused without --state ("--reason says why a state changed: give --state too", 2026-12-11 regrooming NS-326 NS-328 NS-336 NS-511 to P2 under the new rubric), so a priority change leaves no reason in the register or its history; --reason applies to any change, and hs register history shows it
- NS-518: hs landing run gives no progress while it gates: on 2026-12-11 Q-2575b5 gated 7 times over ~45 min (bisecting; each run passed 967 tests, then failed kernel parity in 6s) and printed nothing but its first line; the only trace was receipts.ndjson inside the integration worktree's git dir. Each requirement should say when it starts and ends, with its time, and a retry or bisect step should say so (owner: the air traffic controller has no progress log)
- NS-519: hs next's first suggestion can be a superseded failure, and does not say which: a cold reviewer got 'fix hs gate: the last gate did not pass' while hs stats showed three passing checks; the gate receipt was 2 days old (178d4c4+dirty, a closed P0). Name what failed, where and how long ago, and drop failures a later verify or gate pass has superseded

Commits since v0.3.0:

- eaacdae fix sloc ratchet
- 53443f9 hsr stops reading a sprint's streams at ## Retro, as hs does (kernel parity broke when the S-8 retro was recorded)
- f2cc1a5 S-8 retro
- 2c74b3f Reopen NS-461 (a lane's --item closed it on a slice); ratchets: census and tests_haystack after the S-8 landings
- ec9e8fa Every release carries install.sh, so one line installs the newest: curl -fsSL https://github.com/jweissman/needlestack/releases/latest/download/install.sh | sh
- 05c825a Land NS-513 NS-214 NS-461 NS-327 NS-340 NS-299 NS-514 NS-515 NS-165 NS-377 NS-512 NS-217 NS-519 NS-518: close their register items
- be437a9 Docs: the register guide opens with five minutes of add, list, close and history; the owed list is gone (NS-177, NS-199, NS-215, NS-218 all closed)
- dfa0d32 NS-519: hs next names the failure it suggests fixing (what, where, how long ago) and drops one a later verify or gate pass superseded
- 84dd1a3 NS-518: a gate says what it runs as it runs it: one stderr line as each requirement starts and one as it ends, with its verdict and time (hs landing run and hs land turn it on)
- 95b051e NS-299: examples/orchard declares shell = true on its six shell-syntax tables (hs lint warned there, hsr does not lint it, so porcelain parity split)
- 6e6edff NS-217: support tasks take only named inputs from jobs and MCP; free words only from a terminal
- 73ddfa7 NS-299: checks without a shell: argv commands, plain strings as argv, shell = true declared, hs explain says which
- e4cd6f4 NS-340: the registry reaches the MCP tools from Call.commands, not an import of the command index (no import knot: index → mcp → mcp-registry → index)
- 3378b4f NS-340: MCP read tools come from the command registry; plan stays as the old name for next
- 45ab6c6 NS-327: the vocabulary: hs decisions, lane add/remove, bare hs status, [alias], one synonym table (rm ls new --match), --grep on lists
- 8ef9772 NS-327: pin, ratchet and measure remove: dry run unless --apply, refused while a gate requires the name
- 6fd8919 NS-512: hs stats sprint is the section; plan stays as its quiet old name
- 087ca75 Design: the words hs uses (vocabulary review): one word one idea, pairs whole, quiet aliases, repository aliases (issue #10)
- ba2674c Toward NS-461: the site takes the registry from its caller (Call.commands), not an import of the command index (no import knot)
- 5dd1f4c Toward NS-461: hs site is mode write, not show: bare it builds site/, and --serve blocks, so no read grant, MCP read tool or reading-command sweep may call it
- 4a8b5b0 Toward NS-461: hs site --serve, a read-only local app (status, sprint, landing, lanes, register, docs)
- 85f8e8f NS-165: the note tool is on hs's MCP server only; needle is frozen (docs/decisions/2026-12-09-haystack-alone.md), and its import of haystack's notes crossed a boundary
- c897876 NS-377: hs register show names the pins and tests that would prove an item; closing with no proof says so
- 17fa2fc NS-214: hs register show explains itself: the row as written, the item as read, where it lands
- f1e0eb7 NS-165: a note tool on both MCP servers, behind its own note grant
- c107524 NS-513: hsr leaves held items out of a sprint's done and total too (kernel parity: hs and hsr counted the S-8 architecture stream differently)
- f2a7076 NS-514: the journey records a verify receipt before the dry-run cycle, which reads it and runs nothing
- 5f0e3d4 NS-515: hs register set --reason accompanies any change (pri, capability, owner, what), kept in the state cell and shown by register history
- 5397c4a NS-514: hs sprint cycle dry run reads the last verify receipt (and its age) instead of running verify; --apply announces the run
- 5959ddc NS-513: hs sprint shows held items apart and does not count them in n/m
- 02a6f23 S-8: file and add NS-518 (P1: the landing runner is silent while it gates) and NS-519 (hs next suggests a superseded failure, unnamed)
- 2c4e684 S-8: add NS-512 (rides with NS-327); file the queue's silent conflict and the MCP origin guard
- 8ef94ff Land NS-212: close its register item
- c982426 NS-212: hs stats evidence: fragile proofs, gone proofs, open items with no pin or owner, evidence age
- 433cb66 Land NS-365: close its register item
- 8618c31 NS-365: the tag reaches jq as --arg, not spliced into the filter (a tag may hold a quote)
- 848f604 NS-365: a refused hand-pushed release tag says so in an issue, naming the tag, the refusal and the command that releases instead
- a932d89 Land NS-300: close its register item
- 4e265df NS-300: say how pins hold (ran, reference, stale, vouched) on pins, verify, gate and pin NAME; drop the spool receipt line from a pass
- 28929de Land NS-403 NS-400: close their register items
- 88b596d NS-400: hs land warns when trunk changed files since a lane's base that the lane also changes
- 65f9bcb NS-403: hs land refuses a lane that lowers a ratchet baseline or drops a census or boundary entry without --accept-config
- 2662917 S-8: add NS-340 NS-513 NS-514 NS-515 NS-377 (the owner's consolidation audit)
- e3af121 NS-310 to P2 under the rubric: external trials are phase 3, out of m1's scope (its brief), so not a P1 for the active mission
- 49aaa9b Priority rubric (owner, 2026-12-11): P0 broken now, P1 blocks the active mission or a committed adopter, P2 planned work where features start, P3 polish. Regroom NS-326 NS-328 NS-336 NS-511 to P2 under it (features; Kyrie adopts without them). Close NS-471 on rehearsal 2. File NS-515 (a priority change cannot carry a reason)
- 4270528 S-8: add NS-511
- f0568ab File NS-511..NS-514: hs release knows the sprint; stats sprint; held items in the sprint plan; a slow, silent sprint cycle dry run
- 3c815c5 Ratchets: tests_haystack 825 → 912; census +14 identities
- fb99100 Close NS-510
- 63c1a6b NS-510: a space-separated leading id list closes every id ("NS-504 NS-505 NS-507: …" closed none); close NS-504..NS-508 and NS-498, which landings missed
- a2aa0b1 Docs: adopt.md teaches today's commands (register punchlist/tidy, ratchets --baselines, adopt offboard, next, decide, repo) and drops history; cold tests and the fire warden say they are frozen
- d4cc74b Docs: the landing pages lead with what hs is for and show real verify output; the ideas index grouped by how a reader adopts (core, adopting, day to day, scripts, frozen); everyday commands as they are after the coalescing
- 58a574f Land NS-509: close its register item
- 3b59c59 NS-509: cap long groups, count a first release's history, name checks as nouns, say when release.yml or [gate.release] is missing
- 1e14152 NS-506 NS-508: provider check and adopt parity name a missing path (uncommitted or generated) apart from a missing package; parity says when cases did not run and when hs is stricter than the native gate
- 05f9593 NS-504 NS-505 NS-507: adoption skeleton types every item field; provider check judges states as verify does, grouped per state; init never proposes an existing script name
- 93069a7 NS-374: the announce test ignores the dry run's trial-commit sha, which carries the clock (two runs a second apart failed a landing)
- 30feb26 Rehearsal 2 (NS-471): report; file its findings NS-504..NS-509 into S-8; layer announce.ts and release.ts
- 8e94520 Land NS-495 NS-496 NS-458: close their register items
- 7d08a2d NS-496: the gates test allows flags on repo:test's bun test, never a path
- d7e350e NS-496: gates run bun test --timeout 20000: bun applies a preload's setDefaultTimeout to the first test file only (3 files sleeping 6 s: the first passes, two time out at 5000 ms), which failed land tests under load
- 2280f2f NS-458: pin-test-name is a lint warning: the pin's own verdict already fails, so verify counts a renamed test once (anatomy, scene)
- ffbd216 NS-458: hs lint resolves pins and names a missing test name as the cause (with a backticks hint) before verify calls the pin failing
- 9b70520 NS-495: the shared cache is merged on write and replaced by rename, so lanes keep each other's entries and a reader never sees a torn file
- cd00cfc NS-496: parity-once compares hsr only when it is as new as its sources (a stale binary, not a missing home, failed the two tests)
- b7f9f61 Land NS-500: close its register item
- b80f8d6 NS-500: quiet test names the new stats sections
- 30b8c7f NS-500: questions.md teaches the new homes (register streams/punchlist/burnzone/tidy, stats attention, ratchet NAME --trend); its test runs them
- e559707 NS-500: coalesce commands under stats, register, sprint, ratchet(s) and adopt; old names stay as hidden aliases
- eb8e40f Release gate: lint:strict (NS-497): a release ships with no lint warnings
- f6e5ec6 Land NS-503 NS-501 NS-499 NS-374 NS-502: close their register items
- dbad6d8 NS-499: hs release: the gate runs only with --gate or --apply; HAYSTACK_OFFLINE=1 skips the CI lookup (set in the test preload)
- 24a69be NS-499: hs release: what the next release holds, grouped; its version and preconditions; --apply dispatches release.yml; status
- bfb171d NS-502: assign the 19 unlayered haystack modules to layers (lost, worktree, anatomy core: core reads them); anatomy declares the result fields it reads instead of importing execute's types, so no import knot grows
- 3bee23e NS-502: hs boundaries warns about a source file no module lists beside the files modules do list, naming the nearest module
- 9778b0b NS-501: parity test covers every request and the porcelain commands: no support task runs (already so since NS-463; the suite takes 2.5s, the gate 6s)
- 7087e46 NS-503 acceptance: tidy leaves a left-out lane alone; later landing tidies it; stacking batch tidies all
- 68362b3 NS-374: land, adopt parity and provider check say what they will create and run, and the last run's time, on one stderr line before they start
- dd705b4 NS-503: tidy only touches lanes the landing took; a left-out batch member keeps its lane and branch
- d272e09 Land NS-497: close its register item
- d480aa9 NS-497: the release gate keeps "lint" until the runner knows lint:strict (switched on main after this lands)
- 7486b59 NS-497 NS-498: gate requirement lint:strict (warnings fail; the release gate asks for it); bare hs sprint with no streams says how to start and exits 0
- e2cb07f File NS-499..NS-503 (QoL wave, tidy defect) into S-8 with NS-374
- 382aafd Land NS-473 NS-454 NS-493 NS-492 NS-474 NS-456 NS-455 NS-470 NS-494: close their register items
- 858957e NS-487..NS-491: wave A acceptance tests (second-hand)
- 015acd6 NS-492: hs decide: every open question that needs a person's ruling, one line each; --ruling records it; hs next decide points here
- c65fb40 NS-493 acceptance: partly landed batch names the left-out lane, keeps it visible; clean batch reads plainly landed
- 028f43b NS-493: a batch landing that leaves a member out says so (run line, queue transition, landing history) and re-queues the left-out lane as its own entry
- 688ab28 NS-470: hs lane rm refuses a lane a queued or running landing entry names (the runner's own tidy excepted)
- ae22f1a NS-494: hs land skips commits whose patch is already on the stack (git cherry, by patch-id) instead of failing the lane as a conflict
- abf7b2f NS-456: register set takes several ids, or --where SELECTOR, as one dry-run patch
- 4a2b595 NS-455: register add names the nearest atlas capability when the one given is not in it
- 2b61725 NS-454: register add's near-duplicate bar 0.82 -> 0.88 (the simpler choice: raise the bar)
- eb0c964 NS-473: hs loads no .env: the wrapper passes --no-env-file and the binary is built with --no-compile-autoload-dotenv
- f473cf8 NS-474: hs help NAME for an unknown name exits 2 after its message
- 8c3ce09 Ratchets: tests_haystack 796 → 825; census +10 identities
- d1f3bf7 File NS-497 NS-498 into S-8; NS-495 capability haystack (the atlas has no evidence capability)
- eb6091c Bug smash before the Kyrie handover (owner, 2026-12-11): file NS-493 NS-494 NS-495 NS-496; they and NS-454 NS-455 NS-456 NS-458 NS-470 NS-473 NS-474 in S-8
- 066fe07 Land config: the landing runner publishes (push) and tidies (NS-490; owner, 2026-12-11)
- 6d6aae8 Land NS-491: close its register item
- b052b05 NS-491: hs next: at most four next steps (fix, ship, decide, learn), each a command and why; --json options; reads only
- b4a490b Land NS-490 NS-487 NS-488 NS-489: close their register items
- f7661e4 NS-489: boundaries read as known/new, domains without a repeated word
- 061260c NS-489: hs repo: the code as a portrait (size, tests, largest, hotspots, domains, boundaries, trunk), repo TASK runs a support task, repo tasks lists them, repo push publishes trunk (dry run unless --apply)
- 91176b2 NS-488: every bare command does something: pin, ratchet, trend, validate, adopt, provider, explain, support and mission show an overview; agents and profile say what they are; an inventory test runs every bare reading command on each example
- c381f1a NS-487: the porcelain is obvious: bare hs is the status summary and one line naming the porcelain; hs help lists the porcelain first, then each area; frozen commands are hidden and still run
- 3604754 NS-490: hs landing run publishes (push) and tidies; an enqueue can carry a config approval
- f53fe5d File NS-492 (hs decide: the rulings that need a person), added to S-8
- febc1cf Icebox (owner, 2026-12-11): I-0 and its open items held, and NS-304; only I-1 and I-2 are worked until m1 holds, I-5 stays for steering
- 27b835f Command audit (docs/design/2026-12-11-command-audit.md); wave A for the road test: NS-487 porcelain, NS-488 bare commands + inventory test, NS-489 hs repo, NS-490 landing runner publishes and tidies, NS-491 hs next; all in S-8
- ec71943 Land NS-485: close its register item
- 2cb5ac0 NS-485: the anatomy test reads a one-line pass
- 5e39566 NS-485: a pass folds only what plainly held (an improved ratchet still shows); a mission without targets still shows in stats; tests that want held detail ask --verbose; questions.md row 19 uses hs ratchets --verbose
- ef71e99 NS-485: quiet when all is well, and the scene shows it: hs stats is a six-line summary (one bar, for the readiness gate) with hs stats register|plan|gates|recent|all for depth; a passing check is one line; held items and the mission header only under --verbose; colour for inline marks, bars and the trailer; the scene tells the orchard story
- 539b1bc Land NS-480: close its register item
- f4b61e0 NS-480: the candidate e2e asserts the new words
- 9b9533e NS-480: a census ID that disappears reads as 'R9-05 disappeared from provider native', with restore and retire steps
- 48f4eee Land NS-479: close its register item
- c9701c1 NS-479: the message does not say the skeleton uses packages/provider (it is self-contained, NS-478)
- 00791e5 NS-479: a provider that prints a bare array is told the shape to wrap it in and where the skeleton is
- 5215bbb Land NS-478: close its register item
- c32dd9b NS-478: the provider skeleton is self-contained (schema-1 helpers inlined, no needlestack import)
- 1b4cc4b Land NS-468: close its register item
- fbaa9cf NS-468: hs stats open by counts priorities it can read; prose or a shifted cell counts as unreadable (hs lint)
- 7d71dcd S-8 goal: Kyrie road-tests hs over the weekend (owner, 2026-12-11)
- afbbbb6 S-7 closed on v0.3.0 (retro recorded, sprint/S-7 tagged); S-8 written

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
