# Five verbs: note, bug, feature, decide, make

**Status:** proposed, 2026-12-24, from the owner's messages of that evening. The first four can be built as described. `make` belongs to a second
tool, needle, and waits for a yes to the shape given below.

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
| `needle make NS-n`, `needle make "…"` | go and do it | the item, its lane and its receipts |
| `hs note --to NAME "…"` | tell another haystack | that repository's notes log |

Each takes a sentence. Each says in one line what it did, where it is, and how to take it back. A note, a bug and a feature are written at once, since they
are said many times a day. A decision is shown first and written with `--apply`, as everything else in hs is: it is rare, and it is kept for good.

**bug and feature** are `hs register add` with the answers filled in: kind, the next free ID and P2. They write at once, as `note` does. Where an open item
already says nearly the same, nothing is written: that item is shown, and `--new` files it anyway. `defect` is taken as `bug`. `hs register add` stays for
scripts.

The capability is asked for, never guessed. Tried on our own 898 items, each placed by the words of the others: the first guess is right for 50 %, and one
of the first three for 75 %. A wrong capability would spoil the map without a word, so the item is filed without one, and the three likeliest are printed
as commands to choose from.

**decide "…"** makes `docs/decisions/DATE-words-of-it.md`: the sentence as its title and under Decision, `--because "…"` under Why, and `--settles NS-n`
closes that item with the record as its reason. Without a reason it says that one is missing. A bare `hs decide` still lists what waits for a ruling.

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

## make is needle's

hs works on local files and git. Whatever starts agents, or waits on a network other than git's, is a second tool. The owner proposed this on
24 December, and proposed its name: needle. It is the line [retire needle](../decisions/2026-12-17-retire-needle.md), point 3, already draws, so nothing
there has to be amended.

What the owner describes: small models investigate, a stronger one builds, and hs lands what several of them bring. We did that by hand on 24 December,
with several agents, each in a lane of its own, and fifteen items. The steps divide cleanly:

| Step | Whose | Today | Missing |
| --- | --- | --- | --- |
| written down | hs | `hs bug`, `hs feature` | |
| investigated | needle | an agent, asked by hand | who may be asked; the finding goes back as a note on the item |
| briefed | hs | `hs context NS-n` | the findings in it |
| given a lane | hs | `hs lane add --item NS-n` | |
| built | needle | an agent, started by hand | starting it, a time limit, what it cost |
| handed in | needle asks hs | the agent says so in words | `hs landing enqueue`, which exists and which no agent here has used |
| landed | hs | `hs land A B C`, by hand | `hs landing run --watch`, which exists and was last used on 17 December |

So `needle make NS-n`, or `needle make "…"`, which files the item first. needle reads hs by its `--json` and acts by its named commands, as any other
program may. It keeps its own record of what it started. A worker's commit passes the same gate as anyone's.

By hand, most of the coordinating time went to three things: moving lanes onto a new base, giving commits their IDs, and waiting for the machine's one
heavy slot. Those are hs's to do, whoever does the building, and they are worth doing first.

It is a new and small program. `needle-final` is a place to start reading and nothing to restore.

## The network

No command that is used all day waits on a server now: `hs next` and `hs ci` show what was last recorded, and how long ago. hs asks GitHub in six files,
each time because a word said so. `apps/haystack/src/network.test.ts` holds that list, and it may only get shorter.

| Asks | For | Goes to needle |
| --- | --- | --- |
| `hs ci --pulls --refresh`, `hs register issues --refresh`, `hs facts refresh github` | pull requests, issues and CI runs, written down with the time | yes, first: hs goes on reading the same files, and needle writes them |
| `hs release`, `hs sprint retro`, `hs sprint cycle` | whether CI and the release's run passed | yes, once those runs are among the recorded facts |
| `hs update` | a newer hs | no: a program should be able to replace itself, and it runs only when asked |

This buys certainty more than speed. No everyday command waits today, so moving the asking out saves them nothing; it makes sure that none ever will.

## Order

1. S-42: `bug`, `feature`, `note` in the log, `decide "…"`; and our own lanes landed through the landing queue. This turns NS-893 round: the queue was
   to be retired as unused, and it is the landing half of `make`.
2. Next: `note --to`; and needle's first command, which asks GitHub and writes down what hs reads.
3. Then `needle make`, for one item and one worker before several.

## Open

- Is needle to be the second tool, as above, with `hs update` the one exception?
- Which commands may needle start, and with what limit on time and cost? Nothing is started until `.haystack` names it.
