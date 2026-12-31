# The register: one list, in your own words

**The experience.** You keep doing what you already do: a Markdown table of
what is wrong and what is wanted, in a file you already have. Haystack reads it
as written. It takes your state words ("fixed", "wontfix", "in progress") as one
of four states, keeps your columns and your id scheme, and reads hashtags as
tags. Closed is not delivered: where the source says how an item closed (a
`disposition` column, a word like "wontfix", or a state cell that opens with
"duplicate of NS-12" or "superseded by NS-9") the item carries a `disposition`,
and readiness and sprints count only delivered or bare closed rows as done; a bare
closed row is closed, with nothing invented about delivery. `hs register set`
refuses a duplicate of itself, and a duplicate or wontfix reason on an item that
is not being closed. With no configuration, `hs stats` already shows the register, its flow
from git history, and what is ready.

**Five minutes with it.** The register is useful before you learn anything about pins or ratchets.
In any repository with a Markdown table of work:

```sh
hs register add --what "Saving twice loses the first save" --kind defect --pri P1 --apply
#   add T-2 to docs/register.md            (the next free id, in your scheme)
hs register add --what "saving two times drops the earlier save" --apply
#   reads like an existing item; merge into one, or write it so the difference shows:
#     0.93 T-2: Saving twice loses the first save
hs register --state open                   # what is open, highest priority first
hs next                                    # what to do next, if you'd rather be told
hs register set T-2 --state closed --reason "fixed in save.ts" --apply
hs register history T-2                    # added, changed, closed: each with its commit
```

Every write is a dry run until `--apply`, and each one is a plain edit to your file that you commit as usual.

**The history window** (NS-428). Flow and `hs register history` read the last 200 commits that touched the register.
One event model serves both: an item is *created*, *edited* (a material field changed: what, kind, pri, owner,
capability, severity, impact), changes *state*, or has its closing *disposition* (the reason or the disposition column
of an item that stays closed) edited. Only transitions the window observed count as throughput. When older commits
fall outside the window, the rows in its first snapshot were already there: they are not opened or closed by it, and
their ages and "unchanged" times print as lower bounds (`≥12d`, `at_least` in `--json`). An item's last change is its
last event of any kind, so an edit today is not "unchanged for 38 days".

```markdown
| id | what | kind | state | pri | capability | owner |
| --- | --- | --- | --- | --- | --- | --- |
| OR-5 | load in src/store/save.ts turns "apple:x" into NaN apples | defect | open | P1 | store | agent |
```

**Why it matters alone:**
- **Markdown is the database and git is its history.** There is no server and
  no export, and a person can always edit it in any editor.
- **`hs lint` says** whether every tool can read it: duplicate ids, unknown
  states, broken `needs`, unknown capabilities.
- **`hs register add` and `set`** write a patch, and only with `--apply`.
- **Concurrent writers in one checkout are serialized (NS-423).** `add`, `set`, `hs note` and `notes triage --apply` take a lock under the git common directory, re-read the file, and write it atomically. A second `add` that planned from the same read is planned again and gets the next id; a `set` whose row changed underneath is refused. A lock left by a dead process, or older than 30 seconds, is broken with a note. Separate clones are not serialized: git's merge driver (NS-95) handles those.
- **A write keeps what you asked for, or refuses (NS-424).** Before the preview and again before the apply, haystack parses the patched file in memory: every field you gave (`--kind`, `--pri`, `--capability`, `--initiative`, `--needs`, `--owner`, `--section`, and on a set `--state`, `--reason`, `--what`) must read back as given, and every other item must be unchanged. If a field cannot survive, nothing is written and the message says what to do ("this table has no `needs` column; add one (| needs |) or leave --needs out"). An adapter's patch is held to the same test. `--section` takes an exact section name first; with no exact match and several partial ones it refuses and names them. `--needs` and `--initiative` must name existing items. A checklist line holds a box, a kind, a priority and an owner only. The kind is a tag that is one of the register's kinds (`#defect`; `#bug` says the same), and a line without one is a feature. A title word that looks like any of these (`@scope/pkg`, `P0`, `#debt`) is written with a backslash (`\@scope/pkg`) and read back without it, and `--reason` on a checklist close is refused, since the line cannot hold it.
- **Each kind can have its own file (NS-573).** `[register] homes = { defect = "doc/architecture/bugs.md" }` makes `hs register add --kind defect` write there; other kinds go to the first markdown source. Each home must be one of `sources` (`hs lint` errors `home-not-source` otherwise), `--section` still picks the section inside it, and the dry run names the file. With a `[register] adapter` or a provider-backed register, `homes` does not apply: the adapter's patch verb decides where the item goes.
- **A dry run shows the change itself:** the file and line it lands on, its section, and the lines removed (`-`) and added (`+`).
- **`--where` takes a selector:** `hs register --where "facet = defects and pri <= P1"`.
- **GitHub issues.** `hs register add --from-issue 14 --capability C` takes an item's words from an issue's title and its kind from
  a `bug` label (`--what` and `--kind` win), and keeps the link in its words as `(issue #14)`. The field `issue` reads it back:
  `hs register --where "issue = 14"`. `hs register issues` lists the issues items came from, first those whose items are all closed, which
  can be answered; `--refresh` asks GitHub which are open and keeps the answer. Before them it lists the open issues that no item
  answers, and `hs next` names the newest of those as its `plan` step (NS-794), each saying when GitHub was asked. `hs facts refresh
  github` asks too. A public repository needs no token. hs never answers one itself.

**What it carries:** kind, state, priority, capability, initiative, needs
(dependencies), owner (`agent` or a person) and tags. From those come:
- the plan (`needle next`, `hs stats`): next best, with reasons;
- the three maps ([maps](maps.md));
- streams and sprints ([work](work.md)).

**What a priority means.** The same rubric for every kind; a feature starts at P2.

| Priority | Means | Effect |
| --- | --- | --- |
| P0 | Broken now: trunk red, lost work, a security hole, or a gate that passes when it should fail | drop everything; blocks any release |
| P1 | Blocks the active mission or a committed adopter: a defect that gives a wrong answer or loses work, or a feature the mission's goal cannot be met without | closed, or moved with a written reason, before the sprint closes |
| P2 | Planned, valuable work: features, and friction that costs time every day | the sprint's normal work |
| P3 | Polish, ideas, someday | never blocks anything |

**A close says what shows it, and what was left (opt in, NS-953).** `[register] closes_say = "S-4"` asks for both from that sprint on, of each
item closed as delivered work:

- **In a lane** they are two lines in the body of the commit whose subject leads with the item's id: `Shown-by: test/lamp.test.ts › it lights`
  (a test, or a command and what it gave) and `Left: none`, or the ids of the items that have the rest. `hs land` refuses before its gate
  when one is missing or `Left` names an item there is not; a dry run says so too, and so does `hs verify` in the lane, whose verdict it does
  not change (NS-1008).
- **By hand:** `hs set X-1 --state closed --shown "…" --left none --apply`.

The state cell keeps them: `closed (2026-12-25): shown by test/lamp.test.ts › it lights; left: none`. A duplicate, a superseded item and a
wontfix are not asked. `hs lint` warns (`unshown-close`) of an item of the running sprint closed without them, as when its row was edited by hand;
a question that `hs decide --settles` closed has its record to show, and a checklist line has nowhere to say it. Without the key nothing is
asked for, and what is said is still kept.

**A census of its IDs (opt in).** `[register] census = "ratchets/identities.json"`
holds the IDs of the register's items, the atlas's capabilities and its pins
(`CAPABILITY/claim-slug`, or the pin's own id), as
`{ "items": [...], "capabilities": [...], "pins": [...] }`. It follows the
provider census's rules: an ID that disappears (a deleted row, a deleted
`- pin:` line) fails `hs verify` and `hs lint` by name, with the commit that
last touched it; new IDs are fine, and `hs ratchets --update` records them; it
never removes one. To retire an ID on purpose, remove it from the census file in
the same change. A census that was committed and is gone is an error, never
read as empty. It sits under `[register]` because every identity in it is
written in the register's or the atlas's Markdown; without the key nothing
changes. `hs init` proposes it, commented out.

**Merging, when several people or agents change it at once.** Two changes to
different rows of one table (a state change here, a new row there) are a text
conflict in git. `hs register merge BASE OURS THEIRS` is a git merge driver
that merges by row id: each side's change to a row is taken, new rows land
beside their neighbours, headings, prose and table headers come from OURS, and
only a row both sides changed differently conflicts, with the usual markers
around that row alone (exit 1). When THEIRS changed anything that is not a row,
or the file has no table with an `id` column, the driver does what git would
have done: `git merge-file` over the whole text.

`hs land` uses it by itself for the register sources, for its integration
worktree's cherry-picks and merges only, and writes nothing to your
configuration. To have it in your own checkout, install it once per clone, with
hs on the PATH (`hs` below is however you run it):

```sh
git config merge.hs-register.name "hs register merge"
git config merge.hs-register.driver "hs register merge %O %A %B"
echo "docs/register.md merge=hs-register" >> .gitattributes   # one line per [register] source
```

**JSON sources (NS-560).** The same driver reads JSON with `--json`: objects
merge key by key, arrays whose elements all have an `id` merge by id (ours
first, then what theirs added), one side's change to a record is taken, and a
record both sides changed differently is a conflict (exit 1, the path named on
stderr, ours kept). Output is 2-space JSON with a final newline. For a baseline
file, `--ratchet lower` (or `higher`, for a bar that rises) also takes the
stricter of two moved numbers and refuses a weakening against the base, from
either side, one side alone included (exit 1; the path, both values and the
side are named, and a person resolves it). A record with a `direction` of its
own is judged by that, whatever the flag says: `min` may only fall, `max` may
only rise.

In a rebase the base is the branch's own parent, so a number the trunk itself
loosened would stop every branch forked before. `--bar` names the file as the
trunk has it, and a value no weaker than the trunk's is then no weakening:
`--bar origin/main:%P` in a git driver (`%P` is the path), or
`--bar main:ratchets.json` in `[land.merge]`.

```sh
git config merge.hs-json.name "hs register merge --json"
git config merge.hs-json.driver "hs register merge --json %O %A %B"
git config merge.hs-ratchet.name "hs register merge --ratchet lower"
git config merge.hs-ratchet.driver "hs register merge --ratchet lower --bar origin/main:%P %O %A %B"
printf '%s\n' "features.json merge=hs-json" "ratchets.json merge=hs-ratchet" >> .gitattributes
```

Commit `.gitattributes` only if everyone who merges has hs installed: git
uses its ordinary text merge in a clone where the driver is not configured,
but a configured driver that cannot start fails the merge.

### A team that triages together

What happens when two branches change the register, with the driver above installed (`register-merge.test.ts` runs this example through git):

| Two branches | Result |
| --- | --- |
| one closes `TR-1`, the other adds `TR-3` | merges: both |
| one closes `TR-1`, the other raises the priority of `TR-2` | merges: both, though the rows touch |
| both close `TR-1` in the same words | merges |
| one closes `TR-1`, the other raises its priority | a conflict around that one row; a person picks |
| both add a row with the next free id | a conflict: two items cannot share an id. [Leased ranges](leases.md) keep it from happening |

Without the driver, git calls the second case a conflict too, since the rows are neighbours. So:

- **Markdown in the repository** suits a team whose triage travels with the code: a change of state is reviewed in the pull request that earns it.
- **Keep your issue tracker** when people outside the repository file and triage there, when discussion on an item matters more than its row, or when
  one item is changed by several people a day. Give hs its items through a [provider](providers.md): the tracker stays the authority, hs reads it, and
  `hs register set` refuses unless the provider says how to write back. [examples/issues](../../examples/issues/README.md) does it for GitHub.
- **Not both for the same items.** Two lists that must agree will not.

**Notes** are the step before an item: `hs note -m "…"` writes raw friction to
a log beside the receipts, `.git/haystack/notes.md`, and a person triages it. It is no change to commit, every lane of the clone writes to the same log, and it is lost with the clone:
what others should see becomes an item (`hs notes triage --new`) or a decision. A repository that has a `docs/notes.md`, or names a file in `[register] intake`, keeps its notes there.

**A lone word that asks for the notes (NS-1010).** `hs note list` writes nothing: it says that `hs notes` lists them, and that `-m` keeps the word as a note. So do `ls`,
`show`, `all`, `triage` and `handoffs`.

**A note with an address (NS-910).** `hs note --to lamp "your export dropped a column"` leaves the note in another clone on this machine, signed
`joe at this-repository`. `.haystack` says where the clone is: `[neighbour.lamp] path = "../lamp"`, read from the main checkout. It shows there under `hs notes`
and as a line of `hs news` until someone triages it. It is for a person to read: nothing in it is run, and nothing leaves the machine. Where that clone
commits its notes file, the note is an uncommitted change there, and the command says so.
