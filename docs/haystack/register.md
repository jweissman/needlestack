# The register: one list, in your own words

**The experience.** You keep doing what you already do: a Markdown table of
what is wrong and what is wanted, in a file you already have. Haystack reads it
as written. It takes your state words ("fixed", "wontfix", "in progress") as one
of four states, keeps your columns and your id scheme, and reads hashtags as
tags. With no configuration, `hs stats` already shows the register, its flow
from git history, and what is ready.

```markdown
| id | what | kind | state | pri | capability | owner |
| --- | --- | --- | --- | --- | --- | --- |
| OR-5 | load in src/store/save.ts turns "apple:x" into NaN apples | defect | open | P1 | store | agent |
```

**Why it matters alone:**
- **Markdown is the database and git is its history.** There is no server and
  no export, and a person can always edit it in any editor.
- **`hs lint` says** whether every tool can read it: duplicate ids, unknown
  states, broken `needs`, unknown capabilities.
- **`hs register add` and `set`** write a patch, and only with `--apply`.
- **`--where` takes a selector:** `hs register --where "facet = defects and pri <= P1"`.

**What it carries:** kind, state, priority, capability, initiative, needs
(dependencies), owner (`agent` or a person) and tags. From those come:
- the plan (`needle next`, `hs stats`): next best, with reasons;
- the three maps ([maps](maps.md));
- streams, sprints and the burnzone ([work](work.md)).

**Notes** are the step before an item: `hs note -m "…"` writes raw friction to
`docs/notes.md`, and a person triages it.

**Owed:**
- other Markdown shapes, such as checklists and one-item-per-file (NS-218, NS-215);
- the next free id taken for you (NS-177);
- near-duplicate warnings (NS-199).
