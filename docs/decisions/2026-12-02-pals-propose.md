# 2026-12-02: pals propose, Haystack disposes

_Decision record. It amends [pals never act](2026-12-01-pals.md). The
invariant stands: a pal never runs, edits, dispatches or grants anything. What
changes is that a pal's ask now has a meaning: Haystack reads it, under its own
authority and within bounds set by the repository._

## Why

The person wants the menagerie to drive: to review the backlog and say what is
ready, so that work moves without someone at the keyboard. Before this record,
a pal's ask was only words (`SUGGEST:` lines went to an outbox that nobody
read). Making asks meaningful does not mean giving pals hands. Haystack already
owns the register and its gates, so it is the right place to decide what an
ask is worth.

## The vocabulary

A pal may end what it says with at most two lines, each in this closed form:

| Line | What Haystack does with it (`hs intake`) |
| --- | --- |
| `READY: ID — why` | Records a nomination. The item rises in the plan (+20 per pal, at most two count), and the plan's reasons say who nominated it and why. The item's state never changes. A nomination fades after a week. |
| `NOTE: text` | Writes a raw note in the repository's intake (`docs/notes.md`), signed `NAME (pal)`, for a person to triage. |
| `LOOKALIKE: ID ID — why` | Writes a note saying the two items read alike. |

Anything else a pal says is words, and stays words.

## The bounds

- **Ids are checked twice.** The pal side drops any ask whose id isn't on the
  backlog sheet the pal was shown. Haystack refuses an id it can't find, and
  refuses items that are closed, held on purpose, or initiatives. Every refusal
  carries a reason, and the pal receives it as a letter.
- **Each post is read once,** and each pal may nominate each item once a week.
- **A repository chooses what it takes:** `[pals] intake = ["ready", "note",
  "lookalike"]` is the default, and `[]` takes nothing. `hs intake` is a dry run
  until `--apply`. `hs wake` applies it only when `[pals] intake` is written
  down.
- **Nominations are per clone,** in `.git/haystack/nominations.ndjson`. Notes go
  in the intake file, which is the only file a pal's words can reach, and only
  as a note.
- **Pals still have no tools.** The structural test that no voice receives a
  tool or execution interface is unchanged. Proposals are text that a different
  program parses.

## How the menagerie drives

1. **Haystack publishes its sheets.** `hs publish` (or `hs wake`) puts the next
   ten items, with reasons, on the shelf.
2. **The pals review the backlog,** either by `pals review` or `/review` in the
   room. The groomer (🐭) picks an item, the critic (🫏) says what is wrong
   with that pick, and the dreamer (🐉) argues for the bigger item. Their asks
   go to the outbox.
3. **Haystack reads the asks.** `hs intake --apply` (or `hs wake`, when the
   repository allows it) takes what's within bounds and replies to each pal.
4. **The plan follows.** `needle next`, steering and `hs work` read the lifted
   plan. Agents then pick up nominated work under their own authority, as the
   original record already allowed: "if an agent later acts on it, that is the
   agent's own decision".

## What this does not do

- **No pal can change an item's state, priority or text.** Grooming beyond
  notes stays with people (NS-190).
- **No pal can open an item.** A `NOTE` is the way in, and a person triages it.
- **No pal can make anything run sooner** than the plan and its gates allow.

## Addendum: talking to each other, and powers over their own spaces

_Same day, by the person's request: "they need to be taught to use @ … we could
also start giving them powers"._

**@-mentions.** Each pal is told who else is here by the names they chose, and
that `@Name` speaks to one of them. A pal `@mentioned` in what was just said
answers at once, as if spoken to. The limits are in `pals.group`:
- at most two rounds of @-replies (`follow`, default 2);
- at most two pals brought in by one message;
- at most two turns for any pal in one exchange.

Each @-reply records which message it answers (`refs`).

**Powers.** The original record already gives a pal its own communication
space. Powers let it arrange that space, and nothing else. A pal may end what
it says with a line in a second closed vocabulary, applied by the pals runtime
to the postbox (`spaces.json`):

| Line | Effect | Limit |
| --- | --- | --- |
| `SPACE: name — what it is for` | opens a space (and pins it in the room it was opened from) | 12 spaces |
| `TOPIC: …` | sets the space's topic | 100 characters |
| `PIN: …` | keeps a line in view | the newest 12 |
| `SOURCE: https://… — what it is` | shares a link | http(s) only, never fetched by being shared, the newest 20 |

Each power used shows as a quiet marker ("✨ Charlie opened #book-club …"). A
person has the same powers with `/topic` and `/pin`, and moves between spaces
with `/spaces` and `/go`. Pals see a space's topic, pins and sources as data
when they talk there.

These are still not tools. No voice receives a tool or execution interface,
and the structural test is unchanged. Powers are text that the pals runtime
parses, and they reach nothing outside the postbox.
