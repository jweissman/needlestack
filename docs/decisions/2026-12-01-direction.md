# 2026-12-01: direction calls, made instead of waited on

_The owner asked the director to decide rather than defer. Each item lists the
call and what follows from it. Any of these can be reopened._

## Who does what

- **Pals sit underneath identity, presence and mail (NS-126).**
  - Every worker and agent gets a pals identity: an id for messaging, plus a
    display name it chooses itself.
  - Pals provide presence (the lobby) and mail (the postbox).
  - **Ordering work** belongs to Haystack within a repository and to needle
    across repositories. Pals never order work and never act.
- **Haystack owns the agent lifecycle in its repository (NS-133).** In order:
  1. Pick the next item.
  2. Pick a free worker.
  3. Assign the item, with a brief Haystack writes from its own knowledge
     (pointers, design docs, notes).
  4. Land the result.
  5. If landing fails, send the work back to its agent.
  6. Escalate when stuck.

  needle does the same across repositories and machines (`needle point`,
  NS-124). No person needs to hand off context.
- **The model substrate belongs to the worker (NS-125).** A dispatch names
  work, not a model.

## Cost

- **Local first.** Pilots, pals, triage, summaries and classification use the
  local model (gpt-oss-20b) by default.
- **Frontier agents are for coding until local trials say otherwise** (NS-98,
  NS-107).
- **Frontier budget:**
  - Rung 2 (a frontier rebasing or repair agent) may start without a person,
    within $5 a day of measured agent cost.
  - At most one frontier pal wake per pal per hour.
  - Past the cap, work waits for a person.

## Security

- **Sandboxing (NS-10).**
  - Goals from the register are trusted. A goal from anywhere else (an issue, a
    message, a pal) requires an OS sandbox.
  - The codex profiles already run in theirs.
  - The claude profile moves into Claude Code's sandbox (NS-129).
- **Agents may run the gates themselves (NS-85).** The read-only gate commands
  are allowlisted: `haystack verify` and `haystack gate`.
- **Probes (NS-72).** Probes are declared in `.haystack`, are read-only, and
  name the environments they may touch. A probe change is reviewed like code.
  The I-7 initiative is deferred.

## Messaging

- **needle's room becomes a board on the postbox (NS-57, NS-131).** There is
  one store, and needle bridges it between machines.
- **Pals talk both ways (NS-114, NS-130).**
  - A post addressed to a pal id is the transport.
  - needle relays posts between postboxes, so any two pals that see the same
    needle can talk.
  - Puppeting happens only through a binding, which has its own token.
- **Flags and the local forum (NS-115, NS-132).**
  - Haystack runs no service of its own: the postbox is the local forum.
  - Flags are shelf documents with an owner and an expiry, such as
    `flags/hold-landing`.
- **Pals get no tools (NS-75) and no special mascot (NS-73).** A pal that
  wants something done asks, and agents act through Haystack. Any pal can read
  Haystack's reports.
- **Notes are intake only.** They are never a channel for instructions.
  Talking to an agent goes through its job: the brief, the room, and resume.

## Product

- **Product shape (NS-92).**
  - Haystack and needle are free local tools.
  - needle cloud is the paid flagship. It holds the lobby, register and
    landing across machines and teams.
  - The flagship's user stories are drafted by an agent from the vision docs,
    then edited (NS-116).
- **Register queries (NS-120).**
  - Start with a filter grammar on `hs register`, e.g.
    `--where "pri=P1 kind=defect capability~pals"`.
  - The punchlist, atlas and stories become named queries.
- **Support scripts (NS-121).**
  - Executable files in `.haystack/support/` become support tasks named
    `repo:<file>`.
  - They run with `hs` on the PATH and the repository root in `HS_ROOT`.
  - Each is a named capability. There is still no path that runs any command.
- **The Space Needle webapp spike (NS-52)** is superseded by the user stories
  (NS-116).
