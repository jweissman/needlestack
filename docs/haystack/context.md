# The brief before work

`hs context` says what is known about a thing before you change it (NS-366). It takes one of three subjects:

```sh
hs context NS-366                      # an item: what it needs, its proofs, the files it will likely touch, earlier attempts
hs context apps/haystack/src/land.ts   # a committed file or folder: who imports it, its specs, what it was changed for
hs context landing refused config      # words: the items, pins, documents and files that hold them
hs context                             # the item this lane is for, or that its commits lead with
```

Each line ends with its source: a register line, a file or a commit. Under `more` stand the way to every row and the [question of the facts](facts.md) that was asked, so you
can ask it again or change it. The first page fits 24 lines of 100 columns: the total of each part stands in the margin. `--top N` shows more of each part, uncut, and `--json` keeps every row whole. It reads what is here and runs no check, model or network call.

## How far to trust it

- **`names` is not a guess.** It holds the files the item's own words name, by path or by a name at most three files have, each with the test named for it. They come before
  the capability's specs, and are left out of `likely`.
- **`likely` is a guess.** It ranks the files changed for the ten worked items whose words are most like yours, then those whose names hold your words. It was measured on the
  150 items last worked on in two repositories, using only the history before each, by whether its first eight files held one the work did change:

  | Repository | Items that got a right file | Share of all changed files named |
  | --- | --- | --- |
  | needlestack: 715 items of a sentence or two, 900 files | 84% | 40% |
  | a game: 4,214 items of a few words, 16,000 files | 40% | 19% |

  The weights were chosen on the first. The more an item says, the better the guess. A file that does not exist yet is never named.
- **A path's specs** are those named for it (`land.test.ts` for `land.ts`), those that [`hs proofs run`](proofs.md) recorded reading it, and those that changed with it. A spec
  that only reaches it through other files may be missing. The gate decides what passes, not this list.
- **A commit is an item's own** when its subject starts with the item's id, or names it and at most one other. A subject that lists ten items is a summary, and
  counts for none under `touched`, `likely` and `changed for`.

## As an agent's tool

`hs mcp` offers `context` and `assess` (what this change affects and what proves it) beside the other reading tools. The server is one warm process, so a second question costs no start: on this repository
(714 items, 2026-12-22) `register_show` answers in 3 ms, `atlas` in 7, a brief in about 180 (the first question of a session takes some 100 more). Each answer is read from the files as they are when it is
asked, so an edit between two questions shows in the second. What writes is behind a grant of its own, given when a
person starts the server:

| `--grant` | Adds |
| --- | --- |
| `read` | every tool that only reads (the default) |
| `register` | `register_add`, `register_set`: edit the register's files here, and commit nothing |
| `landing` | `landing_enqueue`: put branches in the landing queue. It cannot approve a change to the gates' configuration |
| `note` | `note`: write down a raw complaint for triage |
