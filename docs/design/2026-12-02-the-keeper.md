# The keeper: a front desk for the pals household

> Frozen with needle and pals (docs/decisions/2026-12-09-haystack-alone.md).

_Status: accepted, 2026-12-02 (the owner's idea, shaped by the director). It
works within [decision 2026-12-01: pals never act](../decisions/2026-12-01-pals.md):
the keeper only proposes, and the person confirms._

## Why

Pals have three front doors today, and none of them explains the household:

- `pals list`, which is a table;
- `pals room`, which is everyone at once;
- the page.

Managing the household takes flags and memory:

- who reads what;
- which bindings exist;
- why a pal is quiet;
- how to give the otter and the turtle different characters.

The conversations also leave nothing behind. A pal that told a joke that fell
flat tells the same kind tomorrow.

## What it is

The keeper is one pal: 🏡 the keeper, with a model voice. It is what `pals`
with no arguments opens. The other places move:

| Command | Goes to |
| --- | --- |
| `pals` | The keeper: ask about the household, change it, hear what the pals have been up to |
| `pals room` | The lounge: everyone at once |
| `pals play` | The playground: the pals talk about today's news while you watch |
| `pals chat frog` | One pal |

### It sees the household (read-only)

- pals.toml, with every pal's character, reads, schedule and outlets;
- binding labels, never tokens;
- the lobby;
- `pals doctor`: is each mind answering?
- the pals' notebooks and the household journal;
- recent rooms.

### It proposes, and you confirm

Asked "can the turtle be different from the otter?", it answers with a proposal,
not an action:

```
🏡  The otter and the turtle share the default character. How about:
    /update turtle --brief "a slow, steady turtle who asks the one question nobody asked"
    run it? (y/n)
```

The pals CLI runs a confirmed command through its own named commands:

- adopt
- rename
- update (character, face, colour, schedule, reads, outlets)
- bind and unbind
- wake
- play
- doctor

`forget` needs the pal's name typed back.

There is never a shell, and nothing outside the household. The model never
executes anything; it writes text that the CLI parses against a fixed list. This
is the same rule as the agents' named capabilities.

### It dreams

At night, or on `/dream`, the keeper reads the day's rooms, playground and chats.
It writes:

- **Notebooks (NS-155):** what each pal should remember, in that pal's
  notebook. For example: "joe found the coffee joke flat; tease less, vary more".
- **The household journal:** what joe cares about, what came up, what fell
  flat.

Notebooks are bounded, readable and editable by the person. They are context,
never authority. A pal's prompt includes its own notebook as "things you
remember". Dreams write only to the postbox; there's nothing else they could
touch.

## Order of work

1. **The keeper chat (NS-204).** `pals` opens it. It answers questions about the
   household from read-only data: who reads what, who is quiet and why, what
   each binding is, whether each mind is up. It proposes commands but runs
   nothing.
2. **Confirmed household commands (NS-205).** The person says y and the CLI
   runs the named command.
3. **Dreaming (NS-206, after NS-155 notebooks):** nightly consolidation into
   notebooks and the journal. Measure it with pals-talk scenes: does a pal stop
   repeating what fell flat?

## Not doing

- **No authority for the keeper anywhere but the household.** It does not
  dispatch agents or edit the register. A pal's suggestion for the agents still
  goes through the outbox, as non-authoritative context.
- **No hidden memory.** Everything a dream writes is a readable file the person
  can edit or delete.
