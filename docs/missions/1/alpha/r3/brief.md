---
goal: "Ask hs about anything, from anywhere, and get one connected answer, fast"
targets:
  - "lint"
  - "pins"
  - "ratchets"
  - "boundaries"
  - "register: no open P0"
  - "register: no open in scope"
  - "measure:source_lines <= 50000"
epics: []
initiatives: []
target: 2027-02-04
scope: "id in (NS-890, NS-891, NS-901, NS-930, NS-936, NS-937, NS-938, NS-939, NS-940, NS-941, NS-942, NS-943, NS-944, NS-946)"
---

# m1-alpha-r3 (steady-heron): one connected answer

**Why.** hs knows much more than any one of its commands says. `hs verify` can name a failing test without saying which promise it proves,
which item that belongs to or who last touched it, though the database can join all four. And where several commands answer the same question they
have disagreed: the [inventory](../../../../design/2026-12-24-command-inventory.md) found three answers to "what must I run after this change".
The owner named the four themes on 25 December 2026: information integrated across commands, the commands built out, performance and aesthetics.

**Beyond its items** the work follows [the long goal](../../../../design/2026-12-29-the-long-goal.md), set with the owner on 29 December.

**The path it is judged by.** Given a change, hs says which specs must run and why, runs them, and ties a failure back to the promise it breaks. Every
command on that path uses the same evidence ([decision](../../../../decisions/2026-12-25-one-change-one-answer.md)). It is shown once from end to end, in a
repository the reader has not seen: one claim affected, one proof that can be used again, one test that fails.

**The order.** Information first, since it decides what the screens show; then the commands that reach it; speed throughout; the look last, once
there is something settled to look at.

**Done looks like.**

- *One answer.* Each question that several commands answer is defined once, and a test holds them all to an answer worked out by hand (NS-940). Whether a spec must
  run is the first (NS-891, NS-890).
- *From anywhere.* Every item, spec, file, capability or lane that hs names opens with `hs info` (NS-936, NS-941), and a failure says what it
  puts at stake (NS-942).
- *The same words for every noun.* show, set, list and count (NS-937, NS-938), with the raw database beneath (NS-939). A new command takes the place
  of an old one (NS-901): `hs help` was 293 lines on the day this was written, and is shorter when it ends.
- *Fast.* On a full clone of an adopter, everyday questions take under half a second, the first after a clone under five, and nothing is silent
  for more than a second in a terminal (NS-943).
- *Clear code, in parts.* It opened on 29 December at 45,621 lines of shipped TypeScript and was to end below that. The owner lifted this the same day: under
  50,000 is enough for now, and what matters is clarity, what can be made simpler, and which part can stand alone (a component, a small query language). The commands hardly used go or fold first (NS-946), from
  a list the owner has seen.
- *One look.* Someone who has read one report can read them all, tried by a reader who does not know hs (NS-944).

**Not in scope.** Getting an adopter to use hs more deeply: that needs their agreement, and this is what would make it worth their while. needle
(it waits for the owner's yes to its shape), the local app (NS-461) and the editor extension (NS-443).

**Starts** when r2 ends: its last item, NS-673, is ruled on from 29 December, on a week of counts. The sprint that is running already holds eight of these
items. The release that closes this revision is a minor version.
