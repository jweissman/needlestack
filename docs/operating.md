# Operating needlestack

How the repository is run day to day. This is the working method behind the last several sprints (S-7 to S-15),
written down so a person or an agent can pick it up cold. [CLAUDE.md](../CLAUDE.md) has the rules; this page has the
loop. Where they differ, the rules and the [decision records](decisions/) win.

## The shape of a sprint

A sprint is themed, short (often a day or two of agent time) and ends in a tagged release. Ceremony goes through hs
itself, and whatever hs gets wrong becomes a note or an item.

1. **Plan by hand.** `hs sprint cycle --apply` writes a draft plan, usually far too long. Cut it to about 10 items
   under 2 to 4 themes, each theme a single word (`## gates — what it means`). A theme name with a space silently
   merges into the section above it.
   First ask for what was asked of us: `hs register issues --refresh` lists the open issues that no item answers. S-33 and S-34 ran while
   two of Kyrie's waited, since nobody looked (NS-794).
   Then read what an adopter's own CI says of hs: `bun scripts/adopter-runs.ts jweissman/kyrie` prints a line for each recent
   shadow run and whatever did not hold. That job is green even when a step fails, so its tick says nothing (NS-722).
   Then bring our copy of their repository up to their main (a full clone, `git pull`): timings of an old copy flatter us (NS-824).
   Then time hs on their clone: `bun scripts/adopter-times.ts CLONE` runs every read command there and names the slow and the failing ones, and `--first` times the first question after a clone, and its silences;
   with `--since TAG` (the last sprint's release) it also shows what each report says there that it did not say then. Read those lines: a wrong one is a defect.
   Read a few answers too: a command can be quick, exit 0 and say nothing of use (NS-729).
   Then take one feature that nobody here uses, from `bun scripts/unused.ts`, and do some of the sprint's real work with it; file what it gets wrong.
   Its tests pass, or it would not be there: use is what finds the rest. An hour of driving the project over MCP found six faults (NS-894 to NS-899).
2. **Unplanned work** enters with `hs sprint add ID --reason "why" --apply` (scope is strict: only sprint items land
   and close). That is for a red main, a P1 defect, or what the owner asks for now. Anything else found is filed and waits for the next plan,
   and when the goal is reached the sprint is closed: S-43 planned 10 items, took in 43 more, and kept two P1 fixes from adopters meanwhile.
   **No date holds work back unless somebody outside asked for it.** When what is left of a sprint waits for a person, carry it, close, release and begin the next at once (S-44).
   Look for each planned item among the closed ones first: S-44 planned one that had been fixed five days before.
3. **Lanes.** Each item, or a few small related ones, gets a lane: `hs lane add NAME --item NS-n`, which creates a
   worktree under `../needlestack.lanes/NAME`. An agent works there (see below). A lane made with `--item` closes
   that item when it lands, so don't use `--item` for a partial slice.
4. **Review, then land.** Read the diff, run the checks under [Review](#review-what-green-gates-have-missed), then
   from main:

   ```sh
   bun bin/hs land NAME > land.txt 2>&1; echo "exit=$?" >> land.txt
   git push
   bun bin/hs lane remove NAME --delete-branch --force
   ```

   Then check main's CI for the pushed commit (`gh run list --branch main --limit 1`, `gh run watch ID`). The local
   gate does not run in CI's environment, and S-15 ran six landings on a red main before the release found it.
   The next landing waits for that answer. Before steps are run side by side, look at what each one writes (`git status` asked all the while):
   NS-1002 did not, and main was red for an hour (NS-1005).

   **A new command, or a refusal that did not exist, is tried by a second agent before it lands**: ten minutes in throwaway repositories, with the lane's tip and
   the words "report only wrong answers, with the commands". In S-41 that found eleven faults in three commands whose own tests all passed, and a refusal that
   shut out every repository whose trunk is called `master` (NS-912, NS-925).

   **Judge the lane by the landing's own gate before it is queued**: `hs land LANE --dry-run`, once, on the lanes stacked as they will land. It takes about 4 minutes: the whole suite, the
   ratchets, the boundaries and parity, on the very tree that would land, its items closed. The landing after it takes that pass and is through its gate in seconds, unless main has moved.
   A suite run in the lane (`bun run test:slot`) is of another tree, and the landing runs it again (NS-1041). The nearest tests are not enough: in
   S-42 two landings failed after 13 and 17 minutes on end-to-end tests that no edited file names.

   **One lane or several: `bun scripts/land-lanes.ts LANE LANE …`** (NS-1057, NS-1109). It does all of this for them as one batch: one gate on the tree that will be main, while CI judges what
   landed last, and they land together only when both are green, so a red main has nothing put on top of it. Six lanes in turn took an hour on 31 December. Where the gate fails hs names the
   lane at fault and nothing lands: mend it, or leave it out. Run `bun run ready` in each lane first.
   Where main's CI is red, `bun scripts/land-lanes.ts --mend LANE` lands the one lane that mends it, once CI holds for its very commit on a branch of its own (NS-1151).

   **A fault that only Linux shows** is repeated there before and after its cure, with the specs beside it: push the branch, then
   `gh workflow run haystack.yml --ref BRANCH -f spec="A.test.ts B.test.ts" -f times=100` (NS-1062). S-52's first cure was tried with its own spec alone, and turned main red.

   Without that pass a landing takes 5 to 8 minutes. Land lanes one at a time, or stacked in one batch. If a lane
   conflicts with something that landed since it started, `git rebase main` in the lane, resolve it, run its tests,
   and land it again. Removing a lane refuses while its branch holds unlanded work, so a failed landing loses nothing.
5. **After landings:** `bun bin/hs ratchets --update`, then commit and push the new baselines.
6. **Close** (in this order; a release happens only here, or as a declared hotfix):
   - **Retro.** `bun bin/hs sprint retro` shows the report. Write the answers to its five questions in a file, then
     `hs sprint retro --answers FILE --apply`. Each "What do we change?" line becomes a `#retro` item, which needs a
     capability (`hs register set NS-n --capability C --reason R --apply`), or the release lint fails.
     A practice to repeat is no item: write it into this page, where the next sprint will read it. An item for it is closed after one time (NS-824, NS-860).
     Then `hs ratchets --update` and `hs lint --strict`, after the retro and not before it: it has just filed new items.
   - **Is "proved" true?** The release asks it of this repository's quick specs (`repo:proved`, half a minute). When the sprint touched proofs, also run `bun scripts/proofs-check.ts CLONE` twice with different `--seed`s on a scratch copy of
     an adopter's repository with its specs on record. It breaks code at random and runs what hs still calls proved; it found NS-777. When what a spec may start was touched, run it on a scratch
     clone of this repository too, with `--in apps/haystack/src`: our specs start programs, and an adopter's may not.
   - **Is "closed" true?** Every few sprints, have an agent that built none of it try what the closed items promised, read only. On 25 December 2026 that found
     12 of 198 done in part. Reproduce what it reports before filing any of it.
   - **From here one script does it:** `bun scripts/close-sprint.ts S-NN VERSION` pushes the retro, releases, tries the release cold and drafts the next sprint. It stops
     at the first step that does not pass. The suite runs here while GitHub builds, so the cycle does not run it again (NS-1136). The steps, each by hand:
   - **Release.** Push, wait for main's CI (`gh run watch`), then `bun bin/hs release` (a dry run that lists the
     checks) and `bun bin/hs release --apply`, which runs the release gate (it also lands a
     trial lane in a scratch clone with the hs about to ship, NS-705) and dispatches `release.yml`. Never push
     a tag by hand. Confirm with `gh release view vX.Y.Z`.
   - **Cold trial.** `sh scripts/cold-trial.sh` installs the release you just published, the way a stranger would,
     and follows the README on a fresh repository. Every step should exit 0. This trial has caught a P0 that every
     gate missed (NS-600).
   - **Cycle.** `git pull --tags` (the release leaves a commit of its own on main), then `bun bin/hs sprint cycle --apply`. It freezes the sprint, tags
     `sprint/S-n` and drafts the next plan. Commit, then push both the commit and the tag.
   - **Documents alone** (a filed item, a plan, a note) go to main by `bun scripts/push-docs.ts "MESSAGE"` (NS-1064): the push first, then the suite here and on CI at the same time; it is done when
     both are green. It refuses a change of anything else. Nothing lands meanwhile.
   - **Tell adopters.** If the release answers an issue, reply on it with the version, the pinned install line, and
     what to run.

## Lane agents

One agent per lane, on a mid-sized model. Save the largest model for design questions. A brief that works:

- the lane path and branch, and "read CLAUDE.md first";
- the item and its row in `docs/register.md`, plus the issue, design note or decision behind it;
- the files to start from;
- the rules: smallest complete change, with tests that fail before the change; tier-0 tests never use the network;
  spawned processes get stdin `"ignore"`; no edits to `docs/register.md`, `docs/sprints/`, `ratchets/` or baselines;
  no `hs note`; no push; commit messages start with the item id, and from S-43 the body of the one that
  closes it says `Shown-by:` and `Left:` ([register](haystack/register.md), NS-953): what the item asked for and did not get is an item, never a silence;
- `bun bin/hs check --changed` first, which runs what the change reaches (NS-860), and `bun run rules` when it adds or changes a
  command: every spec that asks something of every command, in one run (NS-1052). Then
- the gates: `bun check`, `bun run test:slot` (the whole suite, queued for the machine's one heavy slot), and
  `bun bin/hs land --dry-run` in the lane (silent for minutes: don't wrap it in a timeout; `--no-gate` first says in a
  second what would be refused anyway);
- what to report: what changed, test counts, the dry-run verdict, and a list of friction met.

For **P0 and P1** work, a second agent writes the acceptance tests first, marked `test.failing`, in a fixture with
the adopter's real shape. The implementer turns each one into a `test` and never edits an assertion. Agents may stop
with their gates unfinished; read the report and finish the gates yourself.

The owner wants design questions decided, not asked about. Write the decision in `docs/decisions/` with its reason
and keep going. Bring the owner only real puzzles, and anything that reaches an adopter beyond an issue reply.

## Review: what green gates have missed

Every item here passed all the gates and was still wrong:

- **The native path.** Parity compares bytes, not which kernel answered. After a change to `crates/hsr` or to
  `.haystack`, build it (`cargo build --release`) and run it here with the fallback disabled:
  `HS_FALLBACK=/usr/bin/false target/release/hsr register --json`. Exit 0 means hsr answered natively. NS-624's first
  version sent this repository to TypeScript for every command. `bun scripts/native-guard.ts` does this for you (NS-632): it
  runs in `repo:parity` and fails when a read that `ratchets/native_reads.json` records native is handed over.
- **Cost per identity on a large tree.** Kyrie has about 3,500 items, a 1 MB register and 7,000 inputs. Watch for
  anything that rereads a file or runs git once per item (NS-629's first version).
- **Paths that leave the repository.** Any path taken from configuration or provider output must stay inside the
  root (`../` and absolute paths are refused).
- **Config loosening.** A lane that widens the landing gate, an allow list or a baseline needs `--accept-config` on
  `hs land`, which takes no value and signals a person's approval. Don't give it on an agent's say-so.
- **Shipped size.** `bun bin/hs measure source_lines` must stay under the release gate's bound in `.haystack`. The
  bound is not raised without the owner. Cut real code: never reformat or remove comments to make the number.

## Gotchas

- Never commit to main while `hs land` runs: the fast-forward fails. If it happens, reset main to the batch ref the
  landing names, then cherry-pick your commit.
- `hs land` refuses a dirty main: commit `docs/notes.md` first, after any `hs note`.
- zsh does not split `$var` into words: use `${=var}` or arrays.
- Measure speed only on a quiet machine. Other lanes' suites can double timings.
- Profile before building a fix for slowness, and write the numbers in the item (NS-545).
- needle was retired ([decision](decisions/2026-12-17-retire-needle.md)); the `needle-final` tag holds it.
- `hs land --dry-run` with nothing committed says "nothing to land". That means commit first, not that it passed.

## Where things are

| To | Look at |
| --- | --- |
| see where things stand | `bun bin/hs`, `bun bin/hs sprint`, `bun bin/hs atlas` |
| the backlog and the plan | `docs/register.md`, `docs/sprints/S-n.md` |
| why something is the way it is | `docs/decisions/` (newest wins) |
| friction written down | `docs/notes.md` (`hs note -m "…"`) |
| the adopter conversations | GitHub issues #10 to #13 (Kyrie) |
| released versions | `gh release list`; the one-line installer in [release.md](release.md) |
