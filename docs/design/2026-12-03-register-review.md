# Register review: pals-first, DX-first, user-first, simplicity-first

> Historical review: its pals-first lens is superseded by docs/decisions/2026-12-04-retro-and-the-waist.md and docs/decisions/2026-12-09-haystack-alone.md.

_Status: review, 2026-12-03, by the director, measured with hs itself
(`hs register --where`, `hs tidy`, `hs burnzone`, `hs streams`). The proposals
here are a person's to accept; the two applied moves only carry out decisions
already taken._

## What the register looks like

| Measure | Now | Reading |
| --- | --- | --- |
| open items | 110 (65 requirements, 32 defects and friction, 7 directions, 5 debt) | Two requirements for every defect: the register grows surface faster than it settles it. |
| priority | 20 P1, 60 P2, 30 P3 | P2 has become "someday". |
| age | 25 open items predate NS-150 | Half the first week's backlog is still open. |
| streams | development 53 · experience 29 · architecture 28 | Development is the heaviest, mostly haystack's own surface. |
| look-alikes | 10 pairs | `hs tidy`; one merged today (NS-17 into NS-190). |
| burnzone | 9 in, 86 near (59 only lack a file name) | Most items are too vague to be worked unattended. |

## Against the four principles

**Simplicity first.** The register adds more than it finishes, and every
requirement is new surface.

Proposal: a **work-in-progress rule**, checked by the doctor. Open requirements
may not exceed twice the open defects and friction. Past that, a new
requirement needs an old one closed or held. This is also a ratchet over a
count (NS-238 makes it one line).

**DX first.** The first hour decides adoption. These items are about that hour
and should lead the development stream:
- NS-191: `hs` not on PATH after cloning;
- NS-197: one package installs everything, so `hs` can't come alone;
- NS-218: other Markdown register shapes;
- NS-215: feature files, Kyrie's shape;
- NS-216: per-command help;
- NS-199: near-duplicate warnings.

`hs init --apply` now wires everything else in one step. These six are what
still trips a newcomer.

**User first.** Many items say what to build, not who it helps.

Proposal: a new item's `what` names the person and the moment, as in "a
maintainer adopting hs on a repository with its own bugs file…". The burnzone
already rewards saying *where* and *how to tell*. Saying *for whom* is the
grooming step before.

**Pals first.** Pals are the front door for people, and the most cheerful part
of the product. They earn that place when they make the *rest* legible: the
meter, the sprint, what agents did, who is here. Items that do this should come
first in the experience stream:
- NS-241: the health manager in the room;
- NS-248 and NS-249: the steward answers fully, and lives in the room by default;
- NS-256: the warden reports through the steward;
- NS-261: invitations to a room.

Pals' inner life comes after:
- NS-155: notebooks;
- NS-206: dreaming;
- NS-142: voice controls;
- NS-189: colours.

These are pleasant, but not the front door.

## Applied today

- **NS-17 closed** as a duplicate of NS-190. Both are "change an item's fields
  with a command". The register has no "duplicate of" yet; NS-190 asks for it.
- **The I-10 leftovers stay as they are.** The initiative is held, so its five
  open items are never offered (the plan treats them as held). Their own state
  only reads oddly. NS-197 belongs with DX and should move out of I-10.

## Proposed, for a person

1. Adopt the WIP rule (requirements ≤ 2 × defects) as a doctor check, then a
   ratchet.
2. Make the six first-hour DX items the development stream's sprint S-5.
3. Make the four legibility items the experience stream's S-5.
4. Hold P3 items older than a week unless someone speaks for them. There are
   29 open P3s (`hs register --where "pri = P3 and state = open"`); none is a
   week old yet, so the rule starts to bite next week.
5. Groom for the burnzone (NS-255): one pass naming the file for each of the 59.
