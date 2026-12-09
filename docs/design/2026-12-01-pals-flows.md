# Pals: use flows

> Frozen with needle and pals (docs/decisions/2026-12-09-haystack-alone.md).

_Status: accepted, 2026-12-01. It drives the pals page and terminal. Each flow
lists what a person needs to see, and what was missing when this was written._

The question a person keeps asking is **"who is this, and where does it
think?"** Every pal has a mind that lives somewhere:

- **On this Mac:** a local model, free, private and sometimes slow.
- **In the cloud:** Claude, paid per message.
- **Built in:** a digest of the shelf, or canned lines (tests only).

The mind either answers or it doesn't. Hiding that behind the word "model"
tells a person nothing.

## 1. Meeting the household (first visit)

**Need:**
- Each pal's face, form and name.
- A line about what it's like (its brief, in its own words).
- **Where it thinks** ("on this Mac · gpt-oss-20b", or "in the cloud · Claude").
- **Whether that mind is answering right now.**

**Was missing:** where it thinks, and whether it's answering. The page said "model".

## 2. Talking to everyone

**Need:**
- After sending, see *who* is going to answer, and that they are actually
  thinking: a live "thinking on gpt-oss-20b, on this Mac · 3s".
- Replies land one by one.
- Each reply says where it came from and how long it took.
- If a mind doesn't answer, say so, with the fix: "LM Studio at 127.0.0.1:1234
  isn't answering. Is it running?"

**Was missing:**
- No timer and no source on replies.
- A failed reply vanished silently.
- One failing pal failed the whole room.

## 3. Talking to one pal

**Need:**
- A small profile:
  - what it's like;
  - where it thinks;
  - when it wakes;
  - what it reads;
  - whether it can notify you.
- **Wake now**, beside the profile.
- The conversation, with the same honest feedback as flow 2.

**Was missing:** the profile and the wake button. In the terminal, `/who` and
`/pals` covered part of it.

## 4. Fresh, not canned

A joke pal should tell *new* jokes. A local model will repeat its favourite
formula unless it is shown what it said recently.

**Need:**
- The pal's recent lines go into its prompt as things not to repeat.
- A little more temperature.
- Canned voices exist only in tests.

**Was missing:** recent lines were collected but never shown to the local model.

## 5. The morning

**Need:**
- The huddle in its own room.
- The news, if any, as one notification.
- A notification click lands on the message.

**Status:** done (decision 2026-12-01-waking).

## 6. Adopting a pal

**Need:** a meeting, not a form. The pal proposes its name, face and line; you
keep them or ask again (NS-111). Also choose where it thinks: on this Mac, or
in the cloud (with the price said plainly).

## 7. What's running

**Need:** the lobby, plus whether each pal's mind is up.

## Principles

- **Always say where a pal thinks, and whether it's answering.**
- **Never fail silently:**
  - every wait shows who and how long;
  - every failure shows why and the fix.
- **The words come from the model, never from a script.** Outside tests, no pal
  speaks canned lines.
