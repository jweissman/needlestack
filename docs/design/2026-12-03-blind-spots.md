# Blind spots, pull, and a reply to the strategic review

> Historical: the director's view of 2026-12-03, answered by docs/decisions/2026-12-04-retro-and-the-waist.md; its pals and needle parts are frozen (docs/decisions/2026-12-09-haystack-alone.md). Ideas not yet in the register: docs/design/2026-12-09-ideas-the-register-lost.md.

_Status: the director's view, 2026-12-03, in answer to three questions:
- "What are we not asking ourselves in terms of design?"
- "How can we give it an obvious pull factor?"
- "Would you use this yet?"

It responds to the [strategic review](../2026-12-03-strategic-review.md)._

## Would I use it?

**Haystack: yes, for two things today.** Pins and ratchets on a repository I
care about are worth having from the first afternoon:
- `hs init --apply` wires it in one step;
- `hs verify` is fast enough to run first everywhere;
- a renamed test that silently breaks a claim is exactly the bug I don't catch
  otherwise.

Boundaries I would adopt the day I started pulling a codebase apart; that's
what we did here. The cold tests agree: a model that had never seen hs adopted
it in under a minute, from hs's own guidance.

**Needle: not yet, unattended.** I'd use dispatch, review and apply with a
frontier agent under my eye, which works. I wouldn't leave it running. The
review's item 6 is right: authorization isn't yet one function, and local
models can't edit through codex (NS-253).

**Pals: as company, not yet as a tool.** The room is charming, and the steward
answering "how healthy are we" in the lounge is the first moment pals did
something I'd otherwise type a command for. That's the thread to pull.

## Blind spots

1. **We grade ourselves.** Until today every signal was dogfood: our register,
   our gates, our agents. Cold tests are the first outside eye, so make them
   routine. Each journey we claim (adopt, read, enforce one standard, delegate
   one defect) should have a regime, and the bar should block releases.
2. **We build for one person.** Everything assumes one owner on one machine.
   Teams have two people disagreeing about priority, review load, and
   permissions. The register's "owner" column is the only trace of a second
   human.
3. **The first five minutes outside Bun.** Every fixture is a Bun/TypeScript
   repository. The pin reader understands `test`/`it`/`describe`, and imports
   are read as TypeScript. A Python, Go or Ruby repository gets a register and
   ratchets, but no pins and no boundaries. That's most of the world.
4. **Decay.** Pins, the atlas, the register: all are maintenance. Nothing yet
   measures whether they stay true after the person who wrote them moves on.
   The review's question "do pins decay into another documentation
   obligation?" is the one to watch. A pin-churn measure and a "stale
   capability" doctor check would show it.
5. **Calibration.** The health number looks precise. We haven't checked it
   against anything a person would call healthy. Cold tests now pull it toward
   reality a little. `hs health --explain` and formula versioning make the
   arbitrariness visible, but don't remove it.
6. **Judges need grounding.** Today a judge accepted an answer that called a P2
   a P1. A judge should see what hs printed, not only what the agent said.
7. **Cost and quiet.** A pals household with ambient turns, a warden on a
   schedule and nightly evolution all spend: tokens, attention, notifications.
   There is no budget across them, and no "quiet hours" for the person.
8. **Leaving.** If someone stops using hs tomorrow, what's left must be ordinary
   Markdown and tests. It is today. Keep it so: no file only hs can read, and no
   verdict stored where only hs can find it.

## The pull factor

People adopt a tool when it shows them something true they didn't know, in the
first minute, about their own work. For Haystack that moment is:

> `hs stats` on a repository nobody configured, and the first line says
> **"42 · strained, 6 P1 defects, and 3 claims in your README no longer have a
> test"**.

Everything in the first-run path should serve that line:
- zero configuration;
- a gorgeous meter;
- one sentence of consequence;
- one command to fix the first thing.

For pals, the pull is the reverse: not information, but presence. A face in the
menu bar that already knows how your project is when you open the laptop, and
says so in one sentence, in character, without being asked. That's the steward
plus the menu-bar pal (NS-264). It is worth more than any number of jokes.

## On the strategic review

I agree with nearly all of it:
- **Haystack is the adoption wedge.** The README and `hs ideas` now say so.
- **Validate external journeys before adding concepts.** Cold tests are how.
- **Treat setup and diagnostics as strategy.**
- **Keep Needle supervised until enforcement is uniform.**
- **Publish raw evidence beside scores.** Cold reports are committed in
  `docs/cold/`, and `hs health --explain` shows the formula.

Where I would push back, a little:
- **"Keep Pals optional" is right; "Pals is not the wedge" is right too.** But
  pals are where the *pull* is, because they make the project feel alive. The
  answer is to make pals the *daily face of Haystack's facts* (the steward,
  the meter in the room, the menu bar), not a separate product to adopt.
  Character as a skin over evidence, never a substitute for it.
- **"Freeze new top-level concepts for one cycle"** is worth doing now. Today
  added cold tests, but as a payoff of an existing idea (a gate, a meter part, a
  rubric) rather than a new noun. That's the test for anything else proposed
  this cycle.
- **Health calibration:** rather than renaming it "project meter", keep the name
  and make its making visible (`--explain`, formula v2, cold tests as the
  outside reading). Then calibrate against cold results and people's judgement.
