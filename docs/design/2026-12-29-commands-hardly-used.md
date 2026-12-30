# The commands hardly used, as the owner decided (29 December 2026)

NS-946. It follows the [inventory of 24 December](2026-12-24-command-inventory.md).

## In short

- hs answers to 77 names. Help lists 54; the other 23 are old names, or commands found inside another one.
- **Removing commands would not make hs small or fast.** The code that only the candidates below reach is under 800 lines of 46,000. The gain is fewer words to learn.
- **The owner answered on 29 December: drop the ten old names and `burnzone`, keep `plan`.** hs then answers to 66 names, and help still lists 54 (NS-1016).

## What the log can and cannot say

It holds 10,474 runs on 7 days, 22 to 30 December (UTC), in this clone alone. Nearly all are by agents. Three limits:

- `hs register kanban` is written down as `kanban`, and `hs ratchets NAME` as `ratchet`. So the uses of an old name cannot be told from those of what took its place, and a longer log would not help.
- What runs once in a repository (`init`, `adopt`) or in another one (`shadow`, `provider`) hardly shows here. Kyrie's CI and scripts use those two and `adopt`.
- `mcp` and `kernel` are started by other programs and leave no line.

## Proposed

*Lines* is the source that goes with the command, because nothing else reaches it.

| What | Names | Uses | Lines | Why |
| --- | --- | ---: | ---: | --- |
| **Drop the old name**; what it did stays under the new one | `pin` → `pins NAME`, `ratchet` → `ratchets NAME`, `trend` → `measure NAME --trend`, `metric` → `measure NAME`, `guru` → `register paths`, `handoffs` → `notes handoffs`, `lease` → `lane ids`, `recon` → `repo areas`, `profile` → `capabilities profile`, `ideas` → `help ideas` | cannot be told | few: the code serves the new names | They were folded on 24 December and kept so that nothing broke. `pin` and `pins` differ by one letter |
| **Fold later** | `validate` → `check NAME` | 1 | 51 | Not yet: `validate` also runs Python proofs through pytest, and `check` does not (NS-901). This page first said that it could be folded now, which was wrong |
| **Remove** | `burnzone` | 7, all on 23 December | 164 | The work an agent may take with nobody watching. Lanes and the sprint are how that is done now |

These change what people type, so they go together in 0.7.0. A dropped name is refused with the name that took its place.

## Little used, and proposed to stay

| Command | Uses | Why it stays |
| --- | ---: | --- |
| `init`, `adopt`, `offboard`, `provider`, `shadow`, `update` | 0 to 6 | the way in, and the way out: once in a repository each |
| `mcp`, `kernel` | not logged | other programs start them |
| `ci` | 2 | the pull request comment, run in CI |
| `defects`, `features`, `bug`, `feature`, `set`, `show` | 6 to 31 | new since 25 December, and asked for by the owner |
| `site` | 1 | 46 lines; it serves the documents |
| `baselines`, `initiatives`, `tidy`, `doctor`, `epics`, `streams`, `kanban`, `news`, `attention` | 4 to 154 | out of help already: each is a page inside another command |
| `tutor` | 8 | for somebody new, and nobody new has come yet. Look again when somebody has |
| `plan` | 9 | 400 lines, the most of any here: sizes a piece of work and finds its rows. The owner keeps it |

## What was asked of the owner, and the answer

Drop the ten old names and `burnzone`? Yes. Does `plan` stay? Yes. `validate` was not asked about again: its fold waits for NS-901.
