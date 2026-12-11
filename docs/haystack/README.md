# Haystack, one idea at a time

Each page is one of Haystack's constructs, written as a product in its own
right:
- the experience of using it;
- why it is worth having alone;
- how to try it on [examples/orchard](../../examples/orchard);
- how it composes with the rest;
- what is still owed.

| Page | The idea in a line |
| --- | --- |
| [register](register.md) | one list of what is wrong and wanted, in your own words; Markdown is the database |
| [pins](pins.md) | each claim about the product bound to the test that proves it: the feature list checks itself |
| [ratchets](ratchets.md) | a number that may only get better from today: count, floor, size, existence |
| [boundaries](boundaries.md) | the architecture you mean, held; and the plan for pulling code apart |
| [maps](maps.md) | the register read as features (the atlas), defects (the punchlist) and debt, and the meter over them |
| [measures, gates and tasks](measures.md) | numbers with history; one landing policy everywhere; your commands by name |
| [providers](providers.md) | the repository's own runner for proofs hs can't read, and its own filing rules for changes; fail closed, read back |
| [provider-gate](provider-gate.md) | the whole contract for a provider-backed gate: install, manifest, one .haystack, census, acceptance, reporting a fault |
| [cold tests](cold.md) | would a newcomer get anywhere? an agent that has never seen the project, judged by a rubric; a fifth of health |
| [operator briefing](briefing.md) | `hs stats attention` opens with trunk, lanes, queue and stale gates, and one `next:` line that says what to do first and why |
| [landing queue](landing.md) | reviewed changes waiting their turn to land: durable, ordered, exact SHAs, read-only to agents |
| [work](work.md) | streams, sprints, the burnzone and the fire warden: motion without a project manager or flags |
| [epics](epics.md) | named selectors over the register: coverage, uncovered items, overlaps |
| [initiatives](initiatives.md) | standing deltas per sprint over a measure; a sprint does not close while one is missed |
| [missions](missions.md) | the unit of agentic work: a goal, targets held as a gate, a scope, and status and ETA from evidence |
| [the plumbing contract](plumbing.md) | what scripts may rely on: `--json` with a schema number, declared exit codes, and when the number bumps |
| [item-id leases](leases.md) | ranges of register ids for lanes, so parallel branches never allocate the same id |

Start with `hs ideas` in a terminal, or the README's "ideas" and "rungs".
[Adopting hs](../adopt.md) walks an existing repository through it. [Haystack
and the gists](../design/2026-12-03-haystack-and-the-gists.md) checks all of it
against where Haystack began.
