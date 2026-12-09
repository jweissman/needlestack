# The questions a maintainer asks

Twenty questions that came up again and again while one person and a director agent ran this repository on 9 December 2026.
Each was answered at the time with a script over `hs register --json`, a `grep` of `docs/register.md` or `git log`.
Each should be one hs line. This page lists them, with the line that answers each today and the item that closes any gap.
The utilities stream (`hs streams`, items tagged `#utilities`) carries the gaps. When NS-418 is done, every line here is
pinned by a test that runs it on a fixture.

Every list reads the same selector everywhere: `--where` on the command line, `where` in a stream, and the kernel's
`items` op ([packages/lang/src/select.ts](../../packages/lang/src/select.ts)). Its fields include `state`, `pri`, `kind`,
`capability`, `owner`, `facet`, `tag`, `needs` and `what`. `~` means "contains, ignoring case", and `pri <= P1` means P0 or P1.

## Where things stand

| # | Question | One line | Gap |
| --- | --- | --- | --- |
| 1 | How many items in each state? | `hs register --by state` | NS-412 |
| 2 | How much open work is there, by priority? | `hs register --where "state in (open, active)" --by pri` | NS-412 |
| 3 | What is urgent and open? | `hs register --where "pri <= P1 and state in (open, active) and kind != initiative"` | width: NS-413 |
| 4 | How big is each workstream? | `hs streams` | none |
| 5 | What is in one stream, or in none? | `hs register --where "stream = landing"`, `"stream = unsorted"` | NS-410 |
| 6 | What needs me, a person, now? | `hs attention`, or `hs register --where "owner = human and state = open"` | none |
| 7 | What should be worked next? | `hs punchlist --why`, `hs burnzone` | none |

## Tracing

| # | Question | One line | Gap |
| --- | --- | --- | --- |
| 8 | Which items carry GitHub issue N, and are they done? | `hs register --where 'what ~ "issue #8"' --by state` | NS-412 |
| 9 | Which items mention a word (Kyrie, a file, a command)? | `hs register --where 'what ~ Kyrie'` | none |
| 10 | Show me these few items. | `hs register show NS-362 NS-363 NS-364` | NS-411 |
| 11 | Where did this item come from, what changed it, what closed it, and who cites it? | `hs register history NS-362` | NS-414 |
| 12 | Is there already an item like the one I am about to file? | `hs register similar "landing queue run"` | NS-417 |
| 13 | What ID does a new item get, and which capabilities exist? | `hs register add --what …` (assigns the next ID); `hs register --by capability` | NS-413 (usage), NS-411 (unknown capability) |

## Flow

| # | Question | One line | Gap |
| --- | --- | --- | --- |
| 14 | Which lanes are open, for which items, and which can go? | `hs lane list` | NS-415 |
| 15 | What landed today, and what did it close? | `hs landing history --days 1` | NS-416 |
| 16 | What is waiting to land, in what order? | `hs landing queue` | none |
| 17 | Which notes has nobody triaged? | `hs notes` | none |
| 18 | Which items look alike, or have no owner or capability? | `hs tidy` | none |

## Evidence

| # | Question | One line | Gap |
| --- | --- | --- | --- |
| 19 | Do the numbers still hold, and where does each stand? | `hs ratchets`, `hs trend NAME` | none |
| 20 | Did anything people wrote disappear (an item, a capability, a pin)? | `hs lint` (the identity census) | none |

## Rules for a new question

- **Prefer a field or a flag on an existing list** (`--where`, `--by`, `--fields`) to a new command. A new command
  is right only when the answer joins sources (history: the register, git and the landing receipts).
- **Silence is never an answer.** A field the items do not have is an error that names the fields there are. A list
  that could not be read in full says so. This follows [the formal model](../design/2026-12-09-a-formal-model-of-haystack.md)'s
  "missing never counts as passing".
- **One answer everywhere.** The CLI text, `--json`, the kernel and MCP answer a question the same way, because an agent asks
  through the kernel what a person asks at the terminal.
