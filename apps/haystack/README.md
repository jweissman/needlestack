# Haystack (`hs`)

**One repository's record and gates.** Haystack reads the files a repository
already has (its register of bugs and features, its tests, its own support
script) and answers: what is wrong, what is next, what holds, how healthy is it.
It needs no server and no other tool.

```sh
hs stats            # where things stand; the first line is the health meter
hs health           # defects, features, debt: 0–100 each, and why
hs punchlist --why  # open defects in work order
hs verify           # the cheap first gate: register, pins, ratchets
hs fleet            # your other repositories side by side, read-only
hs kanban           # the register as a board (--by owner|initiative|stream, --sprint)
hs sprint plan      # a sprint per work stream, by severity × prevalence; hs sprint cycle closes it
hs doctor           # the health manager: checks on hs and the project; ask it "what first?"
hs guru             # critical paths; --sketch asks a frontier model for a plan
hs tutor            # the next widget worth adopting here
```

[examples/orchard](../../examples/orchard) uses every widget. Its journeys
(`e2e/journey.e2e.test.ts`) are the quickest tour.

- **Reads:** the register (Markdown tables, with your own state words and
  hashtags), the atlas (feature map with pins), `.haystack` (optional), and git.
- **Writes:**
  - its register, dry run until `--apply`;
  - a ledger of readings in `.git/haystack`;
  - sheets on the pals' shelf (`hs publish`, moved with needle: `bun apps/needle/src/from-hs/cli.ts publish`).
- **Never:** acts in another repository, or runs anything a repository didn't
  name. Support tasks are named; there is no "run any command".

Start with [docs/adopt.md](../../docs/adopt.md) for an existing repository, and
[docs/haystack.md](../../docs/haystack.md) for the command model.
