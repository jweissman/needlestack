# Ten old names and the burnzone go; plan stays

2026-12-29. NS-1016, decided by the owner after the inventory of NS-946 ([commands hardly used](../design/2026-12-29-commands-hardly-used.md)). In 0.7.0.

## Decision

`pin`, `ratchet`, `trend`, `metric`, `guru`, `handoffs`, `lease`, `recon`, `profile` and `ideas` are no longer names of commands. Typed, each exits 2 and says
what to type: `hs: hs pin is gone; type hs pins NAME`. What they did is unchanged under those words. A repository may now use a dropped word for a task or an
alias of its own.

`burnzone` goes with its code. A `.haystack` with a `[burnzone]` section is still read, and nothing reads the section. `plan` stays.

## What a script has to change

| Typed | Now |
| --- | --- |
| `pin`, `ratchet` | `pins`, `ratchets`, with the same words after it |
| `trend [NAME]` | `measure [NAME] --trend` |
| `metric` | `measure` (`[metric.NAME]` in `.haystack` is still read) |
| `guru` | `register paths` |
| `handoffs` | `notes handoffs` |
| `lease ids`, `lease list` | `lane ids` |
| `recon` | `repo`, `repo areas`, `repo authorship` |
| `profile` | `capabilities profile` |
| `ideas` | `help ideas` |

A bare `hs pin --json` or `hs ratchet --json`, which listed all of them as one JSON value, is `hs pins --grep . --json` and `hs ratchets --grep . --json`. The MCP
tools `recon` and `handoffs` keep their names: an agent's grant names them.

## Why refuse, and not answer with a warning

They had answered with a warning at a terminal since NS-839, and the usage log records the same name for the old form and the new, so waiting longer would not
have shown who still types them. A refusal that gives the whole line to type costs its reader one more command, once.
