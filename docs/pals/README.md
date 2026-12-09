# Pals, end to end

> Frozen with needle and pals (docs/decisions/2026-12-09-haystack-alone.md).

_Status: product direction, 2026-12-03. It consolidates what pals are, what
they are for, and where they could go. It follows [pals never act](../decisions/2026-12-01-pals.md),
[pals propose](../decisions/2026-12-02-pals-propose.md) and
[the steward](../decisions/2026-12-03-the-steward.md); where it proposes
something new, a register item says so._

## What a pal is, at each depth

| Depth | A pal is | Example |
| --- | --- | --- |
| **0. A name** | a name, a face and a colour; no mind | `pals new --animal frog` with no model: a label other tools can use (needle names its workers this way) |
| **1. A voice** | a character with a local or frontier mind, that reads what tools publish and talks | Milo the frog in the lounge, reading the health sheet |
| **2. A role** | a character that stands for one part of a system: it reads that part's sheets, and its words are about it | Ariadne owns the theme; Charlie keeps the to-do list; a pal per service could watch that service's checks |
| **3. A council** | several role-pals, and one face that speaks for them | the steward: the household's one voice in Slack, Haystack's agent behind it |

At every depth the rule holds: **a pal talks; it never acts.** What acts is
Haystack or needle, under their own grants, behind a pal's face when that helps
people.

## The experience, now

- **The room** (`pals room`): full screen, with the tray of every pal and a box to
  type in.
- **One pal** (`pals chat NAME`, or a pal's page): the portrait on the left third,
  a huge face in an aura of its colour; the conversation in a dark box on the
  right two-thirds, the words nearest the input at the bottom.
- **The page** (`pals view`): the same view model as the terminal.
- **The steward** (🧭): ask it anything about the project. It runs one of hs's
  named commands and answers in the room.

## Where it could go (each a register item, none built)

**A life, not a joke machine.** Pals should be company with texture, not a frog
telling programming jokes. NS-263 proposes:
- **Hours:** each pal keeps a rhythm. The turtle is up early, the raven late.
  Asleep, it doesn't answer, and the tray says so.
- **Temperament:** a few attributes per character (curious, calm, playful, blunt)
  that shape what it notices and how long it talks. Measured the way
  experiments/local-model measures voice.
- **Care:** you can feed a pal (a sheet, a link, a story you liked). A pal that's
  read something lately is in a better mood and has something to say. This is
  a reason to come back that isn't a notification.

**A menu-bar pal** (NS-264): a macOS app that lives in the top bar.
- The face of whichever pal is up, with a tiny aura.
- Click it for a small window: the 1:1 view, condensed.
- It reads the same postbox; it's a client like the page, nothing more.

This is the fastest path to pals being *around* rather than *opened*.

**palscript** (NS-265): a tiny script for puppeting a pal from another
program, on this machine or remotely:
- `say`, `ask`, `wait for`, `when mentioned`;
- no command can act, because the runtime has nothing to act with.

It's the stdio lane (`pals stdio`) given a syntax, and how an agent or a CI job
speaks through a pal.

**Modules, not plugins with power.** What can be added to pals:
- **sheets** to read (anything published to the shelf);
- **outlets** to speak through (Slack, notifications, the menu bar);
- **voices** (a model behind a character);
- **powers over their own spaces** (pins, topics, the to-do list, the theme).

Nothing that runs code, reaches a network on its own, or holds a credential
for anything but its outlet.

## What to be careful about

- **Character is optional.** Every pal surface must also make sense in neutral
  operational language (your strategic review's point). The steward's answer
  is useful with or without the compass emoji.
- **Measure whether pals help:** faster awareness of a red gate, fewer missed
  reviews, quieter notifications. If they don't, they're decoration.
- **Guests are data.** Visiting pals and other people's words never steer the
  host's tools ([clusters](../design/2026-12-03-pals-clusters.md)).
