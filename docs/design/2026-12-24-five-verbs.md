# Five verbs: note, bug, feature, decide, make

**Status:** proposed, 2026-12-24, from the owner's message of that evening. The first four can be built as described. `make` waits for a
ruling, because it amends [retire needle](../decisions/2026-12-17-retire-needle.md), point 3.

## The want

hs should put first what a person running a project does all day: write something down, report a fault, ask for a thing, settle a question, get it
built. Today it shows its instruments first.

Our own log says the same. From 22 to 24 December `hs register add` was run 211 times here, mostly with five flags. `hs note` was run twice. `hs bug`
is "no command", and `hs defect` answers that it "is an idea and not a command". `hs decide` can rule on a question that is already open, but it cannot
record a decision nobody had asked about. We write those files by hand.

## The verbs

| Typed | Means | Kept in |
| --- | --- | --- |
| `hs note "…"` | I noticed this | the notes log |
| `hs bug "…"`, `hs feature "…"` | this needs doing | the register |
| `hs decide "…"` | we settled this | a new record in `docs/decisions/` |
| `hs make NS-n`, `hs make "…"` | go and do it | the item, its lane and its receipts |
| `hs note --to NAME "…"` | tell another haystack | that repository's notes log |

Each takes a sentence. Each says in one line what it did, where it is, and how to take it back. A note, a bug and a feature are written at once, since they
are said many times a day. A decision is shown first and written with `--apply`, as everything else in hs is: it is rare, and it is kept for good.

**bug and feature** are `hs register add` with the answers filled in: kind, the next free ID and P2. They write at once, as `note` does. Where an open item
already says nearly the same, nothing is written: that item is shown, and `--new` files it anyway. `defect` is taken as `bug`. `hs register add` stays for
scripts.

The capability is asked for, never guessed. Tried on our own 898 items, each placed by the words of the others: the first guess is right for 50 %, and one
of the first three for 75 %. A wrong capability would spoil the map without a word, so the item is filed without one, and the three likeliest are printed
as commands to choose from.

**decide "…"** makes `docs/decisions/DATE-words-of-it.md`: the sentence as its title and under Decision, `--because "…"` under Why, and with `--settles NS-n`
the item it settles. Without a reason it says that one is missing. A bare `hs decide` still lists what waits for a ruling.

## Where a note lives

The owner's two wishes pull apart: a note should not clutter the repository, and the database should never be the only place something is kept.

| | For | Against |
| --- | --- | --- |
| `docs/notes.md`, committed (today) | shared, and kept for ever | every note is a change to commit, and lanes conflict over the file |
| only in `facts.db` | nothing to see | the database could no longer be deleted and made again, which is what makes it safe |
| a log in `.git/haystack`, beside the receipts | no change to commit; every lane of the clone writes to the same one; the database copies it as it copies receipts | it stays in one clone, and is lost with it |
| a git ref of its own | can be pushed, touches no file | new machinery, and nobody would think to look there |

**Proposed: the log.** What deserves to be shared becomes an item or a decision, and those are committed. A repository that has a notes file, or names one in
`[register] intake`, keeps it: hs reads both, and writes to the file.

## A message is a note with an address

`hs note --to kyrie "…"` adds a line to the other clone's log, with the name of this repository as its sender. `[neighbour.kyrie] path = "../kyrie"` says
where that is. There it shows under `hs notes` and as a line of `hs news`. This works between clones on one machine and uses no network. It is a message
for a person to read: nothing in it is ever run, and it starts no work.

## make, and what hs would have to become

What the owner describes: small models investigate, a stronger one builds, and hs lands what several of them bring. We did that by hand on 24 December,
with several agents, each in a lane of its own, and fifteen items. Most of the steps have a command already:

| Step | Today | Missing |
| --- | --- | --- |
| written down | `hs register add` | the short form above |
| investigated | an agent, asked by hand | who may be asked, and where the finding is kept |
| briefed | `hs context NS-n` | the findings in it |
| built | `hs lane add --item NS-n`, then an agent by hand | starting it, a time limit, and what it cost |
| ready | the agent says so in words | `hs landing enqueue`, which exists and which no agent here has used |
| landed | `hs land A B C`, by hand | `hs landing run --watch`, which exists and was last used on 17 December |

By hand, most of the coordinating time went to three things: moving lanes onto a new base, giving commits their IDs, and waiting for the machine's one
heavy slot. Those are hs's to do, whoever does the building.

**Proposed**, in two parts:

1. `hs make NS-n` without any model: it makes the lane, writes the brief, and prints how to start. This needs no ruling.
2. `[worker.NAME]` in `.haystack` names a command, its role (`investigate` or `build`), a time limit and how many may run at once. `hs make` starts those and
   nothing else, each in a lane of its own. hs keeps the steps and the receipts. It holds no prompt loop, no model and no memory of its own.

The second part amends the decision that orchestrating agents lives outside hs. The reason for that decision was size, and it still holds against
bringing needle back. It holds less against starting a declared command, which hs does already for every task in `.haystack`. A worker's commit passes the
same gate as anyone's, and none gets a path to run commands that are not named.

## Order

1. S-42: `bug`, `feature`, `note` in the log, `decide "…"`; and our own lanes landed through the landing queue. This turns NS-893 round: the queue was
   to be retired as unused, and it is the landing half of `make`.
2. Next: `note --to`, and `make` without models.
3. After a ruling: workers.

## Open

- May hs start workers that `.haystack` names (part 2 of `make`)? This amends [retire needle](../decisions/2026-12-17-retire-needle.md), point 3.
