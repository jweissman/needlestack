# Ways of working: missions, epics, initiatives, domains, leases and news

_Status: accepted design, 2026-12-09. The owner asked for it, and the director decided the open questions by
judgement (see "Decisions"). Items are tagged `#ways` and form the `ways` stream._

## BLUF

Five ideas, in the order the owner ranked them:

1. **Missions** are the main unit of agentic work. A mission has an id like `m22-beta-r3`: mission number,
   phase, revision. Missions are listed in a mission register, and each revision has a folder for its brief
   (`docs/architecture/missions/22/beta/r3/`). A mission has a gate and a target. The current mission and its status
   come **first** in every report. `hs news` gives the condensed report: "Mission 22 (beta r3, keen-otter) on track;
   ETA 3–4 sprints. Riskiest architectural piece: runtime."
2. **Epics** are named selectors over the register. Taken together they should cover every item. hs therefore reports
   how complete each epic is, how complete the whole register is, which items no epic covers, and which items more
   than one epic covers. Streams become the special case of epics where the first match wins.
3. **Initiatives** are standing targets phrased as **deltas per sprint**. An example: "source_lines falls by at least
   2% each sprint". A sprint cannot close until its initiatives hold. They count toward health and appear in news.
4. **Domains** come from an existing boundary's modules. A report shows status and risk per module and draws the
   architecture as a Mermaid diagram: modules, their allowed edges, and each node coloured by status.
5. **Leases** reserve a range of item IDs for a lane or worker (for example `NS-7850..NS-7899`). Parallel workers then
   file items without colliding, which today happens across branches.

## 1. Missions

**Identity.** The grammar is `m<N>-<phase>-r<k>`. Phases are `alpha`, `beta`, `gamma` (configurable, in order).
Revisions are 1, 2, 3 and so on within a phase. A major revision can carry a name in the form `adjective-animal`
(`keen-otter`). The name is a label only; the id is authoritative.

**Where missions live.**

```toml
[missions]
register = "docs/missions.md"              # one table: the global mission register
dir = "docs/architecture/missions"         # <dir>/<N>/<phase>/r<k>/brief.md, gate, retro
phases = ["alpha", "beta", "gamma"]
```

The mission register has the columns `| id | name | state | started | target | brief |`. States are `planned`,
`active`, `done` and `dropped`. **Exactly one mission is active.** Lint reports two active missions as an error, and
no active mission as a warning.

**What a mission revision holds** (`brief.md`, front matter plus prose):

- `goal`: one sentence.
- `targets`: measurable ends, written as gate requirements in the same language as `[gate.*]` `requires`
  (`pins`, `measure:p95_ms <= 40`, `register: no open P0 in runtime`, `epic: landing-queue complete`).
- `epics`: the epics in scope.
- `initiatives`: the standing deltas that apply while it runs.
- `risks`: the domains it touches. Optional; news computes risk anyway.

**The mission gate** is `hs gate mission`. It runs the active mission's targets through the ordinary gate
machinery, so a mission is "met" by the same evidence as everything else. Advancing a phase is a person's
`hs mission advance` and is refused unless the gate holds. `--force` is allowed, takes a reason, and is recorded.

**Status** comes from evidence, never typed in:

- **progress**: targets holding divided by targets, and scope items closed divided by scope items (the epics' union).
- **velocity**: scope items closed per sprint over the last three sprints, from register history. It uses the
  observed transitions only, following NS-428.
- **ETA**: remaining scope divided by velocity, given as a range in sprints (min–max over the last three
  sprints' velocities). It is `unknown` when there are fewer than two sprints of history. It is never invented.
- **on track / at risk / off track**:
  - on track: the ETA's upper end is within the brief's `target`.
  - at risk: the ETA range straddles the target.
  - off track: the ETA's lower end is past the target, or a target regressed this sprint.
  - unknown: there is no target or no velocity.

**Commands.**

- `hs mission` shows the active mission.
- `hs mission list`.
- `hs mission show ID`.
- `hs mission new N [--name adjective-animal]` writes the register row and the brief skeleton.
- `hs mission advance` moves to the next phase or revision after the gate.
- `--json` throughout. The kernel and MCP get a read op `mission`.

**First everywhere.** `hs stats`, `hs attention`, `hs health`, `hs publish` and `hs news` start with one mission
line when missions are configured, for example
`mission m22-beta-r3 keen-otter · on track · ETA 3–4 sprints · 14/31 scope`. When missions are not configured,
nothing changes.

## 2. Epics

**Declared** in `.haystack`, beside streams, with the same selector language:

```toml
[epic.landing-queue]
about = "landing traffic as a queue hs runs"
where = "tag = landing or capability = landing"
```

The register's existing initiative rows (I-0…) and their `initiative` column read as epics too. An item whose
`initiative` is I-2 is in epic I-2. No register needs rewriting.

**Coverage.** Every item should be in at least one epic. `hs epics` reports:

- each epic's items by effective state (NS-427), with percent complete;
- the register's totals;
- **uncovered** items (in no epic);
- **overlaps** (in two or more epics), so that "the totality of epics equals the totality of tickets" can be read
  and fixed.

Uncovered items are a lint warning once any epic is declared.

**Streams** stay as they are: first match wins, and planning uses them. An epic is the same selector without the
first-match rule. `hs streams` keeps working. A later change may let a stream name an epic.

## 3. Initiatives

These are standing targets, written as deltas per sprint over something hs already measures:

```toml
[initiative.lean]
about = "the product gets smaller while it grows"
measure = "source_lines"           # any measure or ratchet
per_sprint = "-2%"                 # or "-50" (absolute), "+1" (a count that must grow)
```

- **Judged at sprint close.** `hs sprint cycle` (the close) compares the measure at the sprint's start revision with
  its value now, and refuses to close when an active initiative's delta is not met. It names the initiative, the
  start value, the value now and the delta it needed. `--force` takes a reason and is recorded, as for missions.
- **In health and news.** Each initiative shows its last delta against its target as a line. An initiative missed
  for two sprints running counts against health.
- **The vocabulary.** Register rows of kind `initiative` keep working and read as epics (section 2). The word
  *initiative* in `.haystack` means these standing deltas. `hs ideas` explains both.

## 4. Domains and the architecture map

Domains are **an existing boundary's modules**, so nothing new is declared to get a map:

```sh
hs domains [--boundary architecture] [--json]
hs domains --mermaid > docs/architecture/map.md
```

An item is placed in a domain in this order of strength:

- the files it cites, matched against the module globs (the same citations as `hs register history`);
- otherwise its capability, through an optional `[boundary.NAME] capabilities = { haystack = ["register", …] }`;
- otherwise unplaced.

Per domain the report gives:

- open defects and features by priority;
- boundary violations, from the boundary's own ratchet;
- churn over 30 days;
- lines of code.

**Risk** combines these: open P0/P1 defects, violations, and churn × open defects. Its formula is written in the
output, so the ranking can be argued with. News names the riskiest domain.

The **Mermaid** output draws modules as nodes and the boundary's `allow` edges as arrows. Each node is classed
`ok` / `watch` / `risk` by the same score, and its label carries counts. An edge that is violated is drawn red.

## 5. Item-ID leases

A lane or worker that files items gets a **range**: `hs lease ids --lane L [--count 50]` records a range such as
`NS-7850..NS-7899` in `<git common dir>/haystack/id-leases.ndjson`.

- `hs register add` in that lane's worktree takes the next ID from its lease.
- `hs land` warns when a lane added an ID outside its lease, and refuses when the ID is inside someone else's.
- Leases are released when their lane is removed. Unused IDs return to the pool, but used ones are never reissued.
- Without leases, today's behaviour is unchanged.

This prevents the collision the review found, where two branches each allocated KS-203. Within one checkout,
NS-423's lock handles concurrent writes. A lease is the cross-branch half.

Lighter worktrees are not part of this design. `hs lane` already links `node_modules`, and the cost that remains
is the full test suite, not the checkout.

## 6. `hs news`

`hs news` gives a condensed report of at most eight lines, with the most important first, in this order:

1. **Mission:** id, name, status, ETA, scope progress.
2. **Riskiest architectural piece:** a domain and why, in one clause.
3. **Initiatives:** missed or at risk only. "lean −1.2% of −2%".
4. **What landed** since the last news, or since yesterday: count, and the items that matter.
5. **Needs a decision:** owner-human items and held P0/P1 items, by count, plus the first one.
6. **Trunk:** CI or trunk status when it is declared (NS-363's `trunk_status`).

`--json` gives the same structure. `hs news --since REF` sets the window. `hs publish` and the steward digest use it.
Every line is computed from evidence, and a line that has no evidence says `unknown`, never a guess.

## Decisions

- **Missions live in Markdown (a register plus folders), not in `.haystack`.** They are documents a person writes
  and argues about. `.haystack` only says where they are.
- **Exactly one active mission.** "Current mission" is the owner's first question, so it has to have one answer.
- **ETA is a range over observed velocity, or `unknown`.** A single number would claim more precision than we have.
- **Epics are selectors.** They reuse the language streams and `--where` already share (NS-410). Tags are one kind of
  selector, so "epics as tags" is still supported.
- **The register's initiative rows read as epics,** and "initiative" in `.haystack` means a delta target. That
  separates the owner's two notions without rewriting anyone's register.
- **Domains come from boundaries,** because those are already the declared architecture and already measured.
- **Initiatives gate sprint close, missions gate phase advance.** Each has a recorded `--force` with a reason,
  because a person can always overrule, visibly.

## Order of work

These are NS-433 and the items after it, tagged `#ways`:

1. Missions: register, folders, `hs mission`, `hs gate mission`, and status/ETA.
2. `hs news`, and the mission line first in stats, attention, health and publish.
3. Domains and the Mermaid map.
4. Epics and their coverage.
5. Initiatives, and the sprint-close gate.
6. Item-ID leases.
7. Dogfood: needlestack declares its current push as m1 (integration readiness), its epics, the `lean` initiative,
   and the map. The owner names the mission.
