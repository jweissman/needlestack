# 2026-12-03: the steward, Haystack's agent with a pal's face

_Decision record. It amends [pals never act](2026-12-01-pals.md) and
[pals propose, Haystack disposes](2026-12-02-pals-propose.md) by adding one
member of the household that is not a pal at all._

## Why

The person asked for "a meta-pal, puppeted by the hs orchestrator agent … if
we're going to bother connecting the pals to Slack, they should have a face and
voice that speaks for all of them, but also can take actions in the locally
running Haystack (eventually the cloud needle)."

The pals' rule stands: a pal never runs, edits, dispatches or grants anything.
The [shape of the tools](../design/2026-11-30-shape-of-the-tools.md) already
proposed the way through: "a pal identity fronting a lane … whatever it does is
Haystack acting under Haystack's grants. The pal gains no power."

## What it is

**🧭 the steward** is a member of the household in `pals.toml`. It has the
**puppet** voice, which never speaks: the pals runtime gives it no mind and no
turn. It has a face, a name and a colour, so it appears in the tray and can be
@-mentioned.

Its words come from **`hs steward`**, a Haystack process. That process:

1. Reads requests: a room post that @mentions the steward, or a letter to it.
2. Routes each one to one command from a **closed list**: health, doctor,
   sprint, kanban, next, streams, guru, boundaries (all read), plus intake,
   publish and note. The local model picks a name from the list; a name not on
   the list is never run, and keywords decide when there is no model.
3. Runs it, **only under the grants in `.haystack`** (`[steward] grant`, `read`
   by default). Each run is fixed argv to `hs`, never a shell. A command it isn't
   granted, it describes instead: "a person can run: `hs intake --apply`".
4. Answers in the room where it was asked, as 🧭, threaded to the request.

**`hs steward digest`** speaks for the household. It reports who talked in which
room today, the health line and the sprint. With `--apply` it posts that in the
lounge and, when `[steward] slack_env` names a webhook, to Slack.

## What changes and what does not

- **Pals still never act.** The steward's actions are Haystack's. Its authority
  is the repository's, written in `.haystack`, and every run leaves Haystack's
  own receipts.
- **There is one front for the household.** Slack gets the steward's voice, not
  eight pals talking at once.
- **Later:** the same face fronts needle's operator (`needle mcp` with a grant),
  and needle in the cloud. The rule carries over: the face gains nothing, and
  whatever acts does so under its own grants.

## Seen on the first day

Asked "@Steward how healthy are we, and what is blocking the sprint?", it ran
`hs health` and answered in the lounge. It answered only the first half of the
question. One request is one command today. NS-248 is to let it answer a
two-part question with two commands.
