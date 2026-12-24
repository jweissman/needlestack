# The words hs uses (vocabulary review)

Status: accepted. Items 2 to 8 of "Decided here" are built (NS-327, NS-512); item 1 (the MCP tool) is not. The command audit
([2026-12-11-command-audit.md](2026-12-11-command-audit.md)) settled which commands are porcelain and which are
plumbing. This note is about the words: where one word means two things, where two words mean one thing, and where a
pair is missing its other half. Issue #10 asks for the same thing from the adopter's side: "let Kyrie call the same
view `status`, `morning`, or `support status` without creating duplicate implementations".

## The rules

1. **One word, one idea.** A word names exactly one thing across the CLI, MCP and the docs.
2. **Pairs come whole.** Anything you can add, you can remove, with the same verb pair everywhere: `add` and `remove`.
   A command declares the other half of each such word as `undo`, or why it has none, and a test holds it (NS-662).
3. **Singular for one, plural for all.** `pin NAME` is one pin; `pins` is all of them.
4. **Old words stay as quiet aliases for one release.** They still run but are hidden from help, as the coalescing did.
5. **A repository's own words are aliases, never new commands.** `.haystack` maps the repository's word onto an hs
   view; nothing is implemented twice.
6. **Short forms are synonyms, in one place.** `rm`, `ls`, `new` and `--match` are mapped to `remove`, `list`, `add`
   and `--grep` by one table at dispatch. Help, pages, examples and docs teach only the long form.
7. **Every list can be searched** with `--grep PATTERN`, the same word everywhere.

8. **Every command has one family** (NS-662): the noun it is about (status, register, proof, sprint, landing, repo, adoption,
   programs). Help and the command pages list by family, and a page names the rest of its family under `near`, so a
   command can be found from its neighbours.

## What the review found

### One word, two ideas

- **plan** means four things:
  - `hs plan TEXT` sizes a piece of work (NS-336);
  - the MCP tool `plan` is the work in order;
  - `hs stats plan` is the sprint section of the summary;
  - `hs sprint plan` proposes the next sprint.

  The first and last match how people say "plan". The other two don't.
- **decide** and **decisions.** `hs decide` lists questions waiting for a ruling. Recorded rulings live in
  `docs/decisions/` (twenty of them), and no command reads them.
- **land** and **landing.** `hs land` stacks and gates lanes right now. `hs landing` is the queue that calls it. An
  adopter meets both and cannot tell which to use.

### Two words, one idea

- **Checking** has five words:
  - `verify` is the cheap gate;
  - `gate NAME` is a named policy;
  - `validate` runs the proofs pins claim;
  - `lint` checks that the register parses;
  - `pins --run` runs the proofs again.

  `validate` and `pins --run` overlap the most.
- **Where things stand** has `hs`, `hs stats`, `hs stats attention` and `hs next`. Each has a distinct job now: the
  summary, the full report, the briefing, and the steps. They stay.

### Missing halves

- `pin add`, `ratchet add` and `measure add` have no `remove`. You remove one by editing `.haystack` by hand.
- `lane new` and `lane rm` use neither `add` nor `remove`.
- `register` deliberately has no remove: items close with a reason. The help says so, and that is right.

## Decided here (done now)

1. **MCP `plan` becomes `next`**, and returns what `hs next` returns. `plan` stays as a quiet alias for one release.
2. **`hs stats plan` becomes `hs stats sprint`** (this closes NS-512). `plan` stays as a quiet section alias.
3. **`hs decisions`** lists the decision records, newest first, each with its date, title and what it supersedes.
   `hs decide` records a ruling; `hs decisions` is the log of rulings. Each command's help points at the other.
4. **Removes:** `pin remove NAME`, `ratchet remove NAME` and `measure remove NAME`. Each is a dry run unless
   `--apply`. A ratchet's baseline file is left in place and named, so the history is not lost. `lane new` and
   `lane rm` gain `lane add` and `lane remove` as their names, and the old words become quiet aliases.
5. **`hs status`** is a built-in alias for bare `hs`, because people type it first.
6. **Repository aliases (issue #10):** `[alias] morning = "stats attention"` in `.haystack`. An alias may name only
   an hs command and its arguments. It may not shadow a built-in. `hs help` lists the repository's aliases under
   their targets. `hs lint` refuses an alias to nothing, and refuses alias loops.
7. **`--grep PATTERN`** on every command that lists things (register, notes, decide, decisions, pin, ratchet,
   lane list, landing queue): a case-insensitive filter over a row's id and words. On the register it is shorthand for
   a selector over `id` and `what` (`what ~ "PATTERN"`, joined to any `--where`), so there is one filter, not two.
   `--match` is its synonym everywhere, so `notes triage --match` keeps working; the docs teach `--grep`.
8. **Synonyms live in one table** (`SYNONYMS` in `commands/registry.ts`), applied once at dispatch to the word after
   the command (`rm` → `remove`, `ls` → `list`, `new` → `add`) and to flags (`--match` → `--grep`). A synonym applies
   only where the command's usage teaches the long form, so `mission new` keeps its meaning. A test asserts that
   every command with `remove` takes `rm`, every `list` takes `ls`, every `add` takes `new`, every `--grep` takes
   `--match`, and no help text or example teaches a short form.

## Open

1. **land and landing.** Should `hs land LANE` enqueue and run through the queue, so the queue is the only way to
   land, and the one-shot stacker moves under plumbing? Today's session went through the queue for every landing;
   the one-shot path was only ever called by it. — ruled 2026-12-24: keep both: hs land is the one-shot, and today every landing here uses it; the queue is for several people or agents landing at once. Both run the same gate
2. **validate.** Should `hs validate ITEM|CAPABILITY` fold into `hs pins --run [ITEM|CAPABILITY]`, leaving one word
   for running proofs? — ruled 2026-12-24: keep both: hs validate runs the proofs of an item or capability and writes evidence, hs pins reads what pins claim. A reader that never runs anything is a promise worth more than one word fewer (hs pin NAME --run runs a declared pin)
