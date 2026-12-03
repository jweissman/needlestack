# 2026-12-03: each tool alone; needle is the operator of a fleet

_Decision record. It sharpens the three-tool split in the [vision](../vision.md)
and adds a third facet, debt, to the register's ontology. Where older documents
describe needle as orchestration over one repository, this record wins._

## Why

Needle was drifting toward "distributed haystack": a second front door onto
one repository's register, plan and support tasks, with Haystack's own commands
behind it. A cold reader could not say what needle is for that `hs` is not.
The person's direction: "add federation to haystack, even locally between
projects, and have a heads-up to talk to an agent who can take structured
support actions across projects, spin up agents to work down deliverables,
focusing either on defects or features."

## The split

| Tool | Alone, it is | It reads | It writes | It never |
| --- | --- | --- | --- | --- |
| **hs** | One repository's record and gates: register, atlas, pins, ratchets, support tasks, health. With a fleet, it also reads its neighbours. | its own files; neighbours' files (read-only) | its own register (dry run until `--apply`), its ledger in `.git/haystack` | acts in another repository |
| **needle** | The operator. It puts agents to work, reviews what they produce, runs schedules, and does this across a fleet of repositories, under each one's own rules. | every fleet repository's register and health, through Haystack | jobs, agents and traces in each repository's `.needle` | widens what an agent may do inside a repository |
| **pals** | Company: a household of characters in a room, in a terminal or a page. | the shelf (sheets tools publish), the lobby, the news, their own postbox | their own postbox: words, spaces, pins, a to-do list, a theme | runs, edits, dispatches or grants anything |

In one line: **Haystack knows, needle acts, pals talk.**

## Federation is read-only, and in Haystack

`hs fleet` reads several repositories side by side: health, and the next
work in each. The repositories come from three places:
- this one;
- the ones its `.haystack` names (`[fleet] projects = ["../kyrie"]`);
- your own list (`hs fleet add PATH`, kept in `~/.haystack/fleet.toml`).

`hs fleet next --focus defects|features|debt` ranks work across them. A P0
anywhere comes first; after that, each repository's own scores. Haystack never
acts across repositories.

## Acting across repositories is needle's, and each repository consents

`needle fleet` shows the same view, plus each repository's posture and agents
at work. `needle fleet work --focus F` puts agents on the most urgent items, at
most one per repository per call. It does this only where that repository's
Needlefile says:

```toml
[space_needle]
posture = "dispatch"   # observe (default without a Needlefile) · recommend · dispatch
```

Elsewhere it says what it would do and why not. A dispatched agent works
exactly as with `needle dispatch`: the same job, brief, permissions, lane and
review. The operator agent is any harness connected to `needle mcp`:
- the `read` grant gives it `health` and `fleet`;
- the `dispatch` grant gives it `fleet_work`.

The posture gate holds for the agent as it does for a person.

## A third facet: debt

The register stays one list of items. Each item belongs to one facet:

| Facet | Kinds (default) | Hashtags, for registers without kinds | Meter |
| --- | --- | --- | --- |
| defects | defect, friction | #bug, #defect, #friction | open items weighted by priority (P0 40, P1 15, P2 5, P3 2) |
| features | feature, requirement | #feature | delivered of promised (held items are not promised yet), and pins that hold |
| debt | **debt** (new) | #debt, #refactor, #cleanup | open debt items, ratchets that slipped, more than ten untriaged notes |

- A repository may remap kinds with `[health] defects = [...]`, `features = [...]` and `debt = [...]`.
- `hs health` prints the meter, and `hs stats` gives it the first line.
- `hs publish` puts it on the shelf, where the pals read it. They cannot change it.
- A repository with nothing to read is "unknown", never "thriving".

## What else changed in pals, same day

- **One view model** ([view.ts](../../packages/pals/src/view.ts)) for the terminal and the page. It holds:
  - the tray (every pal, how each one is);
  - messages, with whom each @-reply answers;
  - the space, the theme and the keeper's list.
- **The terminal takes the window** (`pals room`, [screen.ts](../../packages/pals/src/screen.ts)):
  - a header;
  - the room;
  - a framed input box;
  - the tray, always visible (Tab shows names);
  - modals for `/help`, `/todo`, `/pins` and `/spaces`.
  `--plain` keeps the line chat.
- **Powers given to one pal:**
  - `TODO:` and `DONE:` keep the household's to-do list (`powers = ["todo"]`, Charlie);
  - `THEME:` sets how a space looks (`powers = ["theme"]`, Ariadne).
  Like the other powers, they are text the pals runtime parses, and they reach only the postbox.
- **Ambient turns** ([ambient.ts](../../packages/pals/src/ambient.ts)). When a space has been quiet:
  - with a person in the room, the quietest pal gets a turn every six minutes;
  - alone, about hourly;
  - never at night with nobody about.
  The person is "online" while the full-screen room is open, which puts them in the lobby.

## Not changed

- **Pals still have no tool or execution interface.** The structural test stands.
- **Haystack still decides what a pal's ask is worth** (`hs intake`).
- **Needle still dispatches only agent-owned items.** A person's item is only ever surfaced.
- **Needle's local `needle steer` does not yet honour posture.** That is recorded as a defect, NS-229.
