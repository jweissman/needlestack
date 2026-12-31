# The marathon so far: a retro of the project, not of a sprint

Status: proposed, 2026-12-31. It covers 30 November to 31 December, and leans on S-38 to S-55, whose retros say the most.

**In one line: we built a sound tool quickly, and did not get it to the people it is for. Each sprint said so, and none changed because of it.**

## What there is

| | v0.1.0 (7 Dec) | v0.3.20 (23 Dec), what Kyrie runs | now |
| --- | ---: | ---: | ---: |
| TypeScript, without tests and generated files | 21,157 | 34,146 | 46,863 |
| Rust | 0 | 9,313 | 10,156 |
| test files | 73 | 228 | 341 |
| words of documents | 81,707 | 241,729 | 376,207 |

2,090 commits, 1,070 items closed (about three in ten of all items are defects), and more than 50 releases, 30 of them after v0.3.20.

## What went well

- **Landing works.** 470 landings, 373 landed, and 52 were stopped by the gate before main. Main was red a handful of times, each noted.
- **Retros find real causes.** Most of the faults below were written down by the sprint that made them.
- **Trials are stopped by a rule written before them**: tables kept between runs, reading each file once, lists as data.
- **Our own history is a database**, and this page was written by asking it.

## What went badly

### 1. Nothing since 23 December has reached Kyrie

- 17 of the 18 retros from S-38 to S-55 say that nobody outside has used the work, or that it is not known.
- Kyrie runs hs in one place that we can see: a CI job that watches and decides nothing. No file on their main names an everyday command such as `hs show`, `hs next` or `hs check`.
- The upgrade, pull request 107, changes two lines and is green. "Waits for the adopter" was written as a fact of nature. The repository is under the owner's own account, and we never asked plainly for it to be merged.

### 2. The native speed does not reach Kyrie even with the upgrade

- Their job installs hs with `bun install --global github:…`. That gives the TypeScript alone. Only `install.sh` brings the native program. `hs` on the owner's machine is installed from the checkout, and is the TypeScript too.
- So the figures given for NS-1071 to NS-1073 are true of a release install, and nobody we know of has one. The upgrade note and the reports did not say so.
- Our log shows it: 252 of 12,306 commands in ten days were answered natively, and today's 138 are mostly the tests of that work.
- hs was not what they wait for. In S-38 their quick check took 4.7 s, and `hs verify` 0.26. Several sprints of speed followed.

### 3. Checks that could not fail

The dearest faults were not wrong code. They were checks that passed without looking:

- the comparison of the two programs compared the TypeScript with itself (S-46, and again in S-55 for a month-old route);
- the trial of a release passed though each step had failed (S-47);
- a setting that names nothing was green in many places (S-42);
- `hs check` said the ratchets held where none had been judged (S-38).

### 4. One rule, written more than once

Whether a spec is due was worked out in five places (S-41). The names of tests, the reading of selectors and the list of settings each stood in both languages and drifted (S-39, S-46, S-49, S-55). The parity suite, 2,623 comparisons, is the price of having two programs.

### 5. Rules we keep only on paper

The rule that a second agent tests P0 and P1 work was reported as not done in eight sprints. An agent here starts another only when asked, so it cannot be kept as written.

### 6. Numbers told before they were checked

Wrong by half (S-50), 28 s that were 13 (S-43), 14 promises that were 8 (S-48), and timings of the source given as what users wait (S-55). Finding 2 is the same fault once more.

## The architecture, judged

- **Keep**: files in git as the record, facts in SQL, the landing, gates and pins, named capabilities.
- **Keep, and stop widening**: the core verbs. `show`, `list` and `set` are general now, and what is left of that work has little to give.
- **Doubt**: the native program. It is 10,156 lines and a second copy of the rules, for some 20 to 100 ms that no user has. It is not to be thrown out on one day's evidence, but it should earn its place.
- **Too much**: the surface. The log holds 158 forms of command, and 37 of them ran once or twice in ten days, ourselves included.

## What we change

1. **The next sprint is judged by use.** Its goal is that somebody building Kyrie, a person or an agent, does a day's work with a current hs, and we fix what stops them. Nothing else is planned into it.
2. **No new native commands** until somebody outside runs the native program. Repairs only.
3. **A comparison says what it compared**, and fails where that is nothing. This is done for parity; the other checks are to be gone through once.
4. **A release is not news until it is installed.** Reports say which install a number is of.
5. **After three sprints that nobody outside has used, building stops** and the reason is dealt with first.
6. **The second-agent rule** is either asked for by the owner each time, or dropped. The owner's choice.

## What this page does not know

- Whether anybody building Kyrie types hs at their own prompt. Their repository does not show it, and their machines are not ours to read.
- What the marathon cost in tokens. Nothing here records it.
