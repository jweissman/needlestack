# How pals should talk with you, and with each other

> Frozen with needle and pals (docs/decisions/2026-12-09-haystack-alone.md).

_Status: design, 2026-12-04, with a first slice built. It follows [pals never
act](../decisions/2026-12-01-pals.md) and [pals propose](../decisions/2026-12-02-pals-propose.md).
Register items NS-277 to NS-284._

## What went wrong on a Friday afternoon

The transcript that prompted this:

```
❯ @all how are we doing?
  🐸 Milo     The sprint's health looks strained: needlestack high, 30 defects open (5 P0/P1)…
  🦦 Olivia   Health is 50/100, strained – defects 16 (32 open, 7 P0/P1)…
  🐢 Marlin   We're steady, just a few open items left and the book club's in motion.
  🐉 Ariadne  We're still chasing a couple of tasks, but hope the book club lightens the pace.
  … four more like these
❯ How can I run pals web
  · they let that one pass ·
```

Five failures, each with a cause in the code:

| What you saw | Why |
| --- | --- |
| Eight parallel reports | `@all` addressed everyone at once, and by design no pal saw another's reply (a small model copies what it reads) |
| Numbers that disagree (30 open, 32 open, 166 open) | Each pal summarised a different sheet: defects, punchlist, stats |
| The book club in a status answer | Old room history leaks into replies (NS-227) |
| No answer to "how do I run pals web" | Pals knew the project only from the shelf's summaries; no docs, not even their own manual |
| `/news` "offline?" | NPR now refuses the `pals` user agent; the error was swallowed and guessed at |

## Principles

1. **A pal is worth talking to when it knows something you would otherwise look
   up.** Character is how it says it, never a substitute for knowing. So every
   pal gets three kinds of knowledge, as data:
   - **the library**: the project's README and docs, and the pals manual;
   - **its area**: the open items it looks after;
   - **the machine**: what's running (it already had this).
2. **Grounded or silent.** Each ID, number or command comes from what the pal
   was given, and it names the file. "I don't know" is a good answer; a
   plausible invention is the worst one.
3. **Turn-taking is the interface.** Who speaks, in what order, and who stays
   quiet matters more than any single reply:
   - nobody named: one or two pals, the ones the message touches;
   - `@name`: that pal;
   - `@all`: an open floor;
   - `/report`: a deliberate chorus.
4. **The floor is a conversation, not a poll.** Speakers go one at a time, and
   each sees what was said before it. Later ones add something new or pass.
   Two passes in a row end it, as does a fourth reply. Latency is the honest
   cost: the terminal shows who's thinking now.
5. **Parts, not just personalities.** Each animal looks after a part of the
   project, a selector over the open items. A question that touches a part
   brings its owner in first. A pal speaks from its own part and leaves the
   others' to them.
6. **Numbers come from Haystack, voices from pals.** Anything that is a count
   (open, urgent, first) is computed, as in `/report`'s card. The pals' lines
   interpret it; they don't produce it.
7. **Pals propose, Haystack disposes.** Pals never act. When they have an
   opinion about order, it's a proposal Haystack judges (below).

## What was built (the first slice)

| | What | Where |
| --- | --- | --- |
| NS-277 | Typing `/` or `@` opens a small box of what may come next, with a line each; ↑↓ choose, tab or enter completes, esc hides | `screen.ts` `suggest`, `suggestBox` |
| NS-278 | **The library**: BM25 over the docs' sections, the manual and the room's commands, and who lives here. It reads the repository the shelf's sheets come from, with nothing to configure. Guides outrank decision records; off-topic questions find nothing | `library.ts` |
| NS-279 | **Areas**: each animal's default part (fox: defects; dragon: features; otter: P0/P1; mouse: the sprint; donkey: debt and friction; raven: what nobody holds; beaver: work in progress). `pals.toml` may override one with `area` and `owns`. Haystack publishes an `items` sheet in its own plan order. **`/report`** is the computed card, then one line from each part | `characters.ts`, `pals.ts` `areaOf`/`areaItems`/`ranked`, `publish.ts` items, `look.ts` `reportCard` |
| NS-280 | **`@all` is an open floor**: at most four replies, sequential, ending on two passes | `pals.ts` `group({ floor })`, `floorAsk` |
| NS-281 | `/news` falls back to BBC News's feed and says why when every source fails. `pals view` on a taken port says where the page already is (`needle serve` starts one), and `pals web` is an alias | `idle.ts`, `cli.ts` |

**Live (gpt-oss-20b, a copy of the real postbox):**
- **"How can I run pals web?"**: the otter answers with `pals view` from the
  manual.
- **`@all how are we doing?`**: two replies (Olivia, then Atlas), then two
  passes ended it.
- **`/report`**: the card, then six one-liners, each naming real items from its
  own part.

## Proposing the order of a sprint (NS-282, designed, not built)

The fullest version of "animals and Haystack plan together":
1. **A pal proposes an order for its area.** During `/review`, or when asked,
   it can say `ORDER: NS-12, NS-7, NS-30 — why`, using only IDs from its part.
2. **Haystack judges it.** `hs intake` takes the proposal and builds the plan
   with those items in that order. It compares that plan with its own on the
   measure the sprint already uses: severity × prevalence, discounted by
   position along the critical path (items others need count first).
3. **Accept if not materially worse,** meaning within 10% on that measure and
   with no item moved behind something it blocks. Then the sprint file takes
   the order and records "ordered by 🦊 Riley, within 4% of hs's plan".
   Otherwise intake says why ("NS-7 needs NS-12; 18% worse"), and the
   proposal stays a note.

**Why this shape:**
- Pals bring judgement Haystack lacks, such as "these three are one fix", or
  "this one is embarrassing in a demo".
- Haystack keeps the guarantees: dependencies respected, nothing urgent buried.
- A person sees both, and can always override.

## How we'll know it's better

- **Answered rate (NS-283).** A fixed set of how-to questions drawn from the
  docs, each with the source that answers it. Measure whether the library
  returns that source, and whether a pal's answer names it. Record both as
  measures (tier-0 for retrieval; `test:pals:local` for answers).
- **Grounded rate (NS-187).** Every ID and number in a reply must appear in
  what the pal was given.
- **Floor length and passes.** How often `@all` ends on passes rather than on
  the limit; more passes mean less filler.
- **Time to first word** on the floor: the first speaker is chosen by
  relevance, so the right pal answers first.

## Still wrong, and next

- **Stale history.** The book club still leaks in from old messages (NS-227). A
  history window per space, or a summary instead of raw history, is next.
- **Lexical retrieval.** BM25 misses synonyms ("web" for "browser"). When a
  local embedding model answers (nomic-embed-text in LM Studio), re-rank the
  top 20 by embedding (NS-284). BM25 stays the floor, so it works with no
  model at all.
- **Pals overlap.** "What nobody is holding" (the raven) overlaps every other
  part. Areas could be exclusive by default, each item in its first matching
  area, the way streams work.
- **Company pals know the manual now.** The frog and the turtle can answer
  "how do I…" but still don't read the project. That's the right line: company
  isn't a project reader.
