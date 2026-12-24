# The way to a goal

2026-12-24. The first slice is built (NS-801); what comes later is proposed. The owner, on critical paths: "we could still help identify critical paths. And indeed try to analyze our own path to
maturity here!" This says what such a path can be made of today, and proposes a first slice.

## The usual critical path has nothing to stand on

A critical path is the longest chain of work in which each piece waits for the one before. `hs guru` already draws one, from the items an
item `needs`. Counted on 2026-12-24:

| | here | Kyrie (a copy at c26c81475) |
| --- | --- | --- |
| open or held items | 10 | 1,882 |
| that say what they need | 0 | 0 |
| that name another open item anywhere in their words | not counted | 204 |
| that say in words that they wait for an open item | not counted | 3 at most |

People here do not write down what waits for what, and asking them to would be a chore for the sake of a report. A path guessed from words
would be made of three edges.

## What people do write down: what must be true

A goal is written as conditions. Ours are a mission's `targets`, which are checks that hs can run ("register: no open defect in landing").
Kyrie's are the gates in `doc/architecture/health.json`: each has criteria, each criterion a reading, a target, whether it is met, and its
`blockers`, the items in its way. At its pull request 98 there are 61 criteria: 36 are met and 25 are not. Of those 25, **2 name an item
and 23 name none**.

So the question that has an answer is not "what is the longest chain?" but:

> Which conditions of this goal do not hold yet, what is open for each, and for which is nothing open?

The last part is what nobody sees today. A condition that does not hold, with no item for it, is where the way to the goal stops.

## The first slice

`hs mission path`: each target that does not hold. First come those with nothing open for them, then those with work open, then those hs
does not know.

```
MISSION path  steady-heron · m1-alpha-r2
  8 of 9 targets hold; 1 does not
  ✗ register: no open in scope
      NS-673  Rust fills the warehouse's current-state tables for the questions people really ask…
```

- For a `register:` target, the items are those it was judged on, so nothing is guessed.
- For a check with a name (`ratchet:tests`, `measure:startup <= 1.5`), they are the open items that use that name. With none, it says that
  nothing is open for this, and gives the command that files an item.
- For one without a name (`pins`, `lint`), it says what is wrong, and does not claim to know who has it.
- It gives no date and no percentage. `hs mission` has an estimate already.

## Later, if the first slice is used

An adopter's own conditions, read from its file as a table (goal, condition, reading, target, met, items), as a measure is read now. Kyrie
has all six columns. This waits for its lead to want it: their planning page may say it already.

## Not proposed

- Asking for `needs` on every item, or guessing them from words.
- Choosing "critical" specs. The owner doubted it, and nothing here needs it.
