# Work: streams, sprints, the burnzone and the fire warden

How the register becomes motion, without a project manager in the loop and
without splitting the world into flags.

## Streams and sprints

- **A stream** is a selector over the register:
  `[stream.quality] where = "facet = defects or facet = debt"`. An item belongs to
  the first stream that picks it.
- **`hs sprint plan --apply`** writes a sprint (`docs/sprints/S-N.md`): each
  stream's ready items ranked by **severity × prevalence**.
  - Severity is priority, with defects weighted half again.
  - Prevalence is how widespread the problem is: other open items in the same
    area, look-alikes, what it unblocks, nominations, and notes that mention it.
  - An item that commits since it was filed name, or that a closed item cites, says so on a line of its own (NS-706): look at what is left of it
    ([`hs context`](context.md)) before planning it as work. `hs facts report begun` lists them all.
- **People edit the file freely.** While it runs, its items rise in every plan.
- **`hs sprint retro [S-N] [--answers FILE] [--apply] [--json]`** is the sprint's
  retro (default: the running sprint). It prints a report computed from what
  exists: the plan (done, carried, left), unplanned work and how each item came in
  (`## Added` with its reason, `#hotfix`, `#review`, an issue number, or nothing),
  intake, landing receipts, each gate's last receipt and its age, defects found
  late, the surface (commands now, new `.haystack` sections since the sprint's
  start) and decision records added. What cannot be computed says "not measured".
  - Questions: five by default; `[sprint.retro] questions = [...]` replaces them.
  - Answers come from a person: asked on a terminal (with `--apply`), or read
    from `--answers FILE`, a Markdown file with one `## <question>` section each.
    A question with no answer is recorded as "(no answer)"; hs never writes one.
  - Without `--apply` it prints and writes nothing. With `--apply` it appends
    `## Retro` (the report, then each question with its answer, and who ran it) to
    the sprint file, and each `- ` line of the last answer becomes a register item
    tagged `#retro`. A sprint file takes one retro.
  - `[sprint.retro] support = "NAME"` runs that declared `[support.NAME]` task
    with `--apply` and appends its output under "Also".
- **`hs sprint add ID [ID...] --reason R [--apply]`** lets work the plan did not
  list into the running sprint. It appends `- [ ] **ID** P? kind: what — added
  YYYY-MM-DD: R` under `## Added` (the section is made before `## Review` or
  `## Retro` if it is missing). It refuses without `--reason` and for an id the
  register does not have; an id already in the sprint is said so and left alone. A
  dry run unless `--apply`. The retro lists these as unplanned work, with the reason.
- **The funnel: `[sprint] scope = "strict" | "warn" | "off"`** (default `warn`;
  needlestack runs `strict`). Work goes through the sprint: an item is *in* it when
  it is listed under a stream or under `## Added`, or carries `#hotfix` in its
  words. The check runs at `hs lane add ID --item X` (a lane without `--item` is
  not checked), at `hs land` (for each item the landing would close, before the gate
  runs), and at `hs register set ID --state closed|done` (delivered closings only:
  a duplicate, superseded or won't-fix closing is grooming and is never checked).
  `strict` refuses with `NS-450 is not in S-7: hs sprint add NS-450 --reason "…"
  --apply, or tag it #hotfix`, and with no sprint running tells you to start one
  (`hs sprint plan --apply`). `warn` prints that text to stderr and proceeds (and
  says nothing when no sprint runs, so a repository that does not use sprints is not
  nagged); `off` is silent.
- **`hs sprint cycle --apply`** is the ceremony. Verify must pass. The sprint is
  frozen with a review (done, carried, left behind), tagged `sprint/S-N`, and
  the next one is planned with the carried items first. It refuses until the
  sprint file's `## Retro` has a section for every question: run `hs sprint
  retro --apply` first. `--force` still means "close despite a failed verify or a
  missed initiative"; `--no-retro --reason R` closes without a retro and writes
  `_Closed without a retro: R_` in its place. `[sprint.retro] required = false`
  turns the check off (it is on wherever sprints are cycled). With `[sprint.retro]
  release = "required"` (default `optional`) it also refuses until a `v*` tag cut from
  the sprint has a succeeded release run (`hs sprint retro` shows the release and the
  command that cuts one); `--no-release --reason R` closes without one, recorded.
- **`hs register kanban`** is the board; `--sprint` shows only the sprint's cards.

## hs next knows your plan

`hs next` ranks by what it can read: failing checks, lanes, the landing queue, the register. If you keep a plan of your
own (a supported slice whose live defects gate a release, an active queue with owners and a cap), declare one command
that prints it, and `hs next` ranks by it:

```toml
[plan]
command = "bun examples/plan/kyrie-plan.ts doc/architecture/mission-22/planning.json --kinds doc/architecture/register-kinds.json"
inputs = ["doc/architecture/mission-22/planning.json", "doc/architecture/register-kinds.json"]   # the cache key
timeout = 30
urgent = ["blank row", "lying act", "softlock", "lost state"]   # optional: phrases that make a live defect urgent
```

The command runs like a provider's: cached by its `inputs` and the commit, so an unchanged plan is not run again. It prints
`{ "slice"?: { "name", "members": [id], "gate"?: { "pri": ["P0","P1"], "kinds": ["defect"] } }, "queues"?: [{ "name",
"limit"?, "entries": [{ "id", "owner"?, "accept"? }] }], "recent"?: [id] }`. The gate counts every declared member, so
narrowing the slice is the plan's own act, never a way to zero it. `hs next` then offers, as its `plan` step and after
anything already failing: (1) an open slice member that matches the gate, P0 before P1 ("in the slice NAME: N live P0/P1
defects"); (2) the first open entry of the first queue that has one, with its owner and acceptance, and "queue NAME is
full (n/limit): finish one before adding" when the open entries reach the limit; (3) a recent id. Each pick says which
rule chose it. It comes before `decide`, so a pile of open questions never outranks the plan. With no `[plan]`, `hs next`
is unchanged; a plan command that fails or prints something else is one line on stderr, and the rest is as before.
[`examples/plan/kyrie-plan.ts`](../../examples/plan/kyrie-plan.ts) is a worked mapping from one adopter's planning file
(it also orders a queue by how many rows each entry blocks, when given a `blockedBy` file).

A live P0 defect anywhere in the register is urgent and is offered before the queues ("urgent defect, displaces the queue
(P0)"); `urgent` adds phrases, matched case-insensitively in a defect's text, and the pick names the one it matched. Within
a queue, entries that unblock the most open rows (by `needs`) come first, then rows citing `asks/YYYY-MM-DD-*.md`, newest first.

## The burnzone

`hs register burnzone` is the tranche an agent may work **with nobody watching**. An item
is in it when:
- an agent owns it, and it is ready (its needs are closed, no lane works it);
- it is not a P0 (stop-the-line items get a person's eye) and not a decision;
- its capability is not protected (`[burnzone] protect`, default `security`);
- it says **where** (it names a file, or a judge waits for it) and **how to tell**
  (an example, or its capability has pins);
- it is one change, not several.

Everything else is **near**, with the one thing that keeps it out:
- "says not where: name the file it changes";
- "waits on NS-123";
- "too big for one lane: split it".

That makes the burnzone a grooming tool too: on needlestack, 58 items were one
sentence away from it.

## The fire warden

> **Moved.** `warden`, `work`, `agent`, `agents`, `steward`, `evolve` and `listen` left hs with needle ([decision](../decisions/2026-12-16-agent-commands-leave-hs.md)); the code is in `apps/needle/src/from-hs`, run with `bun apps/needle/src/from-hs/cli.ts warden`. For what to do next, use `hs next`.

`hs warden` is one round of keeping the work moving. It says, in order, what to
do next:
1. **The base must be green.** If verify fails, that is the only step.
2. **A sprint must be running,** and an ended one cycled.
3. **Traffic.** Lanes that carry work land one at a time, highest priority first,
   then oldest, and the gate decides each. Leftover lanes (closed items) are for
   a person to remove. Lanes far behind trunk are named for a person to rebase or
   drop. Evolution worktrees wait for review.
4. **A lane per stream,** from the burnzone, sprint items first.

`hs warden --apply` runs the first safe steps itself (`--max N`), all of them
`hs` commands. The warden is a composition of hs's own views (doctor, sprint,
lanes, burnzone), so an agent driving it needs almost nothing. This one line
was enough for a local model (codex on gpt-oss-20b) on 2026-12-03:

> You are the fire warden for this repository. Run `bun bin/hs warden`, then
> `bun bin/hs register burnzone`, and write a plan for a person in at most eight lines.

It ran both, and returned an accurate plan: three lanes to remove, an item per
stream with its reason, and what blocks the rest.

## Guidelines for long-horizon, unattended work

- **No flags for the burnzone.** An item lands behind the same gates as any
  change, or not at all. There is one trunk.
- **Small and checkable beats big and clever.** If it doesn't fit one lane, split
  it in the register first. That is grooming, and it is the person's lever.
- **Existing beats not:** a prototype may land if it is honest. Its pins claim
  only what it does, the item stays open for what it does not, and the debt is
  filed as `kind = debt`.
- **Every attempt leaves a receipt.** A failure says why in its own words; the
  next brief carries a rejection's reason (NS-203).
- **People decide, agents work:** directions, P0s, protected capabilities and
  stale lanes are always a person's call. The warden only names them.
- **Measure the hand-offs.** A note each time a person steps in (`hs handoffs`)
  is how we learn what the burnzone can safely hold.

## What a local model can and cannot do here (2026-12-03)

- **Drive:** yes. Running hs commands and reading their output works well, and
  that is all the warden needs.
- **Edit real files through codex:** not yet. gpt-oss-20b loses its patch in a
  tool-call shape codex doesn't read (NS-253). Until that is fixed, `hs work`
  on the local profile gets stuck on files of any size, and the frontier profile
  does the edits.
