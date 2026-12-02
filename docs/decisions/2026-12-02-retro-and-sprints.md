# 2026-12-02: retro, a smaller toolset, and three sprints

_The owner asked for a mini-retro, a groomed register and a plan. These are the
director's calls; any can be reopened. Sprint membership lives here until the
register has a place for it (NS-117, held)._

## What the week showed

The numbers (`needle agents`, `needle report --days 7`):

| Path | Jobs | Landed | Notes |
| --- | --- | --- | --- |
| Claude, dispatched directly, reviewed by a person | 26 | 25 applied | The thing that works. |
| The ladder (local first, Claude when stuck) | 27 | 0 | 22 of them failed on a harness bug (NS-178), not on the work. |
| Local model alone | 3 | 0 applied | It has not yet landed a change. |
| Total agent spend, 7 days | 57 | | $62.76; roughly $30 of it wasted overnight on the ladder. |

The register: 169 items opened and 75 closed in a week, with a median open age of
0 days. Work was being invented faster than it was finished.

**What went well**

- The register, atlas, pins, ratchets and `hs verify` caught real regressions
  and kept every commit honest.
- Notes and Handoff notes made friction cheap to write down.
- Dispatch, patch, review and apply with Claude is reliable.
- The pals page is the thing people want to look at.

**What went badly**

- **Unattended work outran its guards.** Steering ran the ladder all night on a
  harness that could not pass `bun check`. Nothing checked that the base was
  green, nothing capped the day's spend, nothing stopped a stalled job, and
  every failure receipt was empty. It took ps, the receipts file and a manual
  `bun check` to find the cause.
- **A director change broke the agents.** Moving lanes out of `.git` dropped
  their dependencies. The lane tests used bare repositories, so nothing caught it.
- **Pals make things up.** Asked "what should I work on?", all three invented
  work (a failing CI pipeline, an auth endpoint) while the shelf named NS-105.
- **Duplicates.** NS-108 already described the lane fix; NS-79 already described
  the base check. Nobody (agent or director) searched before filing.
- **`held` meant nothing**: `needle next` ignored it.

## Decisions

1. **The useful toolset is small, and we build on it first.**

   | Keep and harden (proven) | Prove before building on | Parked (held) |
   | --- | --- | --- |
   | `hs` register, atlas, pins, ratchets, verify, notes, publish | The ladder and the local rung | Hosted needle and remote runners (I-6) |
   | needle orient, next, dispatch → patch → apply | Unattended steering | Probes (I-7), stories and sprints tooling (I-9) |
   | The shelf, the postbox, pals as the front door | needle point, staffing, workstations | vibecraft and needle cloud (I-10), the query language, cross-machine rooms |

   55 items are now **held**: still listed, never offered (`plan.held`).
   Six duplicates or finished items are closed, each with a pointer.

2. **Steering is paused** (Needlefile) until NS-179, NS-173 and NS-144 land
   (all three landed the same day), and NS-184: while capped, steering would
   otherwise mark one item failed every 15 minutes.
   Agents still run when a person dispatches them.
   **Update, same day:** all four landed; the 13 items they had wrongly held were
   cleared with `needle clear`, and steering is back on.

3. **Pals answer only from what they were given.** See "Pals and the truth" below.

4. **A pal's colour is a fixed hex** in pals.toml, used as an accent: token,
   name, card edge and the terminal name. It is never the colour of body text
   (NS-189).

## Pals and the truth

Why the pals invented work:

- **In the room they read nothing.** Room talk passes `readShelf: false`.
- **When they do read, they see only news.** `think()` drops every document the
  pal has already seen, so a pal never holds the *current* state, only changes.
- **Two of three read nothing at all.** The frog and the turtle have no `reads`.
- **The prompt invites an answer.** The house style says "answer what was said".
  Nothing says that a pal knows only its shelf. A helpful model fills the gap
  with plausible work.

The fix, in order:

1. **A grounding line in the house style** (part of NS-181): "You know this
   project only through the shelf data below and this conversation. If asked
   about the project and the answer is not there, say you don't know, and name
   a pal who reads it."
2. **Standing knowledge (NS-186).** A reader pal gets the current summary of each
   document it reads on every turn, room included. News is a marker on top.
3. **Readers and company (NS-188).** Pals with reads answer about the project;
   the others say so and point to a reader. Adoption asks which.
4. **A grounding check (NS-187).** A reply naming an id, file, job or number that
   was not in its input is retried once, then marked unverified. A live eval
   measures the grounded rate on gpt-oss-20b.
5. **Provenance (NS-152).** Replies show which shelf documents they drew on, and
   how fresh those are.

## Sprints

Each sprint ends on a check a person can see, not on a count of closed items.

### Sprint 1: the harness tells the truth

- **Exit:** steering is back on for a week with no failure caused by the harness.
  Every failed run says why in its receipt, and the day's spend stays under its cap.
- **Guards:**
  - NS-179: the base must be green.
  - NS-173: gate timeouts that kill the whole process group.
  - NS-144: a daily budget cap.
  - NS-175: a stall watchdog.
- **Honest failures:**
  - NS-180: the gate output goes in the receipt.
  - NS-153: the stderr tail is shown.
  - NS-176: the cheap gate runs first.
  - NS-105: an agent that changes nothing has given up.
  - NS-172 and NS-106: events show under their job.
- **Repair:** NS-184 clears the 22 poisoned attempts.
- **Hygiene:**
  - NS-147: temp repos and lanes are cleaned up, enforced by a ratchet.
  - NS-146: hs sweep.
  - NS-128: exact command forms in the brief.
  - NS-8.
- **Safety:** NS-137, a live check that the sandbox confines an agent.
- **A person's call:** NS-134 and NS-136, the allowlists.

### Sprint 2: pals tell the truth

- **Exit:** asked about the project, a reader pal names real items with sources.
  A company pal says it doesn't read the project. The grounding eval passes at
  90% or better on gpt-oss-20b.
- **Grounding:** NS-181, NS-186, NS-187, NS-188, NS-152.
- **Manners and speed:**
  - NS-156: room participation.
  - NS-183: replies arrive as each pal finishes.
  - NS-182: the terminal catches up with the page.
- **Character:**
  - NS-111: adoption as meeting someone.
  - NS-189: colour as a hex.
  - NS-142: measure how pals sound.
- **Boundary:** NS-151, a structural test that pals get no tools.

### Sprint 3: one morning worth having

- **Exit:**
  - A person says "wake up".
  - Within two minutes, a reader pal states the health line and the real top
    item, with its id.
  - One item lands by lunch with at most one Handoff.
- **Health:**
  - NS-170: the health meter.
  - NS-185: no stale measures.
  - NS-148: honest names.
- **Haystack owns the loop:**
  - NS-166: tasks.
  - NS-163: hs mcp work.
  - NS-135: hs land closes items.
  - NS-95: a register merge driver.
- **Friction measured:** NS-122, the handoff measure.
- **Agents in the room:** NS-160; NS-167, needle wakes a cluster.
- **Register ergonomics:**
  - NS-17 and NS-190: editing items and grooming.
  - NS-177: the next free id.
  - NS-164 and NS-165: MCP answers and the note tool.

## Working agreements

- **Search before filing.** `hs register --json` with a word or two from the
  title. NS-177 and NS-190 make this cheaper.
- **A change to the harness gets a test in a repository that looks like this one**
  (installed dependencies, a real gate), not only a bare temp repository.
- **Unattended spend needs three guards first:** a green base, a timeout and a cap.
