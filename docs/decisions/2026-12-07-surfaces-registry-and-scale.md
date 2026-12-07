# 2026-12-07: Hold needle and pals; one command registry; plumbing under porcelain; measured scale

_Status: decision, by the owner, in conversation on 2026-12-07. It narrows [hs owns local
work](2026-12-04-hs-owns-local-work.md) and gives NS-295 (one typed command registry) its shape._

## Decided

### 1. needle and pals are held

hs is the product until it is clearly not enough:
- **needle** keeps building and passing its tests. It gets no new features, has no sprint stream, and
  is off the README's front door and hs's main help. hs depends on it in one place (the agent's MCP in
  `actor.ts`). Local work (`work`, `lane`, `land`) must not need it.
- **pals** keep one measured goal instead of a feature stream: a pal answers "what should I work on?"
  and "how do I X?" correctly from what it was given. The measures already exist (`library_hits`,
  `pals-grounded`, `pals-names-source`). Work on pals is work on those numbers.
- The initiatives **I-3** (traffic view), **I-4** (repair loop) and **I-8** (pals-out) are held. This
  takes about 55 open items out of planning (roles, NS-302: held items are not promised).

### 2. Three surfaces, and plumbing is the runtime

| Surface | Who | Promise |
| --- | --- | --- |
| **plumbing** | scripts, CI, other tools: the public API | `--json` output with a schema number, stable exit codes, no prose to parse |
| **porcelain** | people | calm, readable output; free to change |
| **agent** | MCP clients and coding agents | small answers, read-mostly, named capabilities only |

The point of the split is **one runtime**. Five operations do the work, and everything else is
built from them:
1. **read facts**: one snapshot of register, atlas, pins, providers and config at a revision;
2. **evaluate a check**: one evidence envelope from a pin, ratchet, measure, boundary or gate;
3. **run a named capability**: a repository's own task, never an arbitrary command;
4. **propose and apply a patch**: register and adapter edits, always dry-run first;
5. **record a receipt**.

A porcelain command is a light composition of plumbing calls, made in-process through the
registry, never by reparsing files itself. If composition ever needs a scripting layer, it will be
our own scripts over plumbing's JSON, not a new runtime.

### 3. One command registry, with common metadata

Every command is one entry in a registry. Adding a command costs one entry and one module, so the
cost of the surface grows linearly. An entry says:
- name, aliases, **group**, **surface** (plumbing, porcelain, agent, held, experimental);
- **mode**: show, check, plan (a dry run), apply, run, serve;
- synopsis, one-line summary, and a **man page**: description, options, examples, exit codes, see
  also, its **antonym**;
- the JSON schema number, for plumbing.

From the registry come: `hs help` (grouped), **`hs help COMMAND`** (the man page), the MCP tool
list, `docs/haystack/commands.md`, and a lint that every command has a summary, a man page and a
group. Form matters less than having one place.

### 4. Coherence: names follow rules

- **Antonyms come in pairs.** A command that undoes or leaves has a named opposite: `onboard` ↔
  `offboard` (`init` stays as an alias of `onboard`), `lane new` ↔ `lane rm`, `fleet add` ↔
  `fleet remove`, `pin add` ↔ `pin remove`, `ratchet add` ↔ `ratchet remove`. Where there is
  deliberately no opposite (`register add` has none: items are closed, not deleted), the man page says why.
- **Singular addresses one, plural covers all**: `pin NAME` / `pins`, `ratchet NAME` / `ratchets`,
  `boundary NAME` / `boundaries`, `sprint` / `sprints`.
- **One word per idea.** Old names stay as quiet aliases, listed in the man page: `metric` →
  `measure`, `board` → `kanban`, `haystack` → `hs`.
- **One verb per effect**: `--apply` writes, `--json` is plumbing output, `--update` tightens a
  baseline, `--adopt` writes a first one.

### 5. `support`: the repository's own scripts, discovered one way

`hs support` lists the repository's tasks, and `hs support NAME [ARGS]` runs one. `hs NAME` is short
for it when no built-in command has that name; a built-in always wins, and lint names the collision.
Tasks are found in this order, and the first definition of a name wins:
1. `[support.NAME]` in `.haystack`, which may add permissions, inputs and a description;
2. executable files tracked by git in the support directory (`script/` by default, `[support] dir`
   to change it). A comment line `# hs: DESCRIPTION` near the top describes the task;
3. nothing else. `init` *proposes* tasks from package scripts and Makefiles, but they only run once
   written down in 1 or 2.

Each task is named, listed and explained (`hs explain NAME` says which definition won and why).
There is still no "run any command" path.

### 6. One look: calm, clear, professional output

One small design system (`ui.ts`) for every porcelain command:
- a headline sentence first, then detail, then the next step;
- shared marks (✓ ✗ ? ↓ ·), meters and tables;
- colour only on a terminal, and never with `NO_COLOR`;
- widths fit the terminal;
- no emoji in plumbing;
- errors say what happened and what to do.

### 7. Scale is measured, then improved

`scripts/scale.ts` builds repositories with registers of 100, 1k and 10k items (with initiatives,
needs, capabilities, pins and history) and times the main commands. Linear growth is about 10× per
10× items. The first run found `atlasView` was nodes × items, and each rollup capabilities × items.
That is fixed, with byte-identical output. Re-reading the state words for every status cell is fixed
too. At 10k items: atlas 359 → 132 ms, punchlist 1,075 → 687 ms, stats 1,181 → 751 ms. The bench's
steepest-growth reading is a watched measure.

An on-disk index (row offsets by id, for surgical reads) and `hs compact` (closed items moved to an
archive that only history-reading commands open) are **justified by the bench or not at all**. At
10k items, reading and parsing the register costs about 50 ms beyond a 60 ms process startup; the
time goes to re-normalising the register at every commit of its history, and to startup. Those come
first.

### 8. `hs plan "my work"`: from a phrase to a literal next step

A porcelain command, built from the five operations, for the question a person actually asks:
- **Size it.** Is "my work" an initiative, an epic, a story or a small defect? Said with the reason,
  and a model may help phrase it, but the answer is checked against the register.
- **Find the rows.** The register items it concerns, ranked, with the ones that are missing proposed
  as a dry-run `register add` patch.
- **Say where it stands.** Recent commits, touched pins and ratchets, and open lanes around that work.
- **Read what was decided.** A planning agent (local first, advisory only) reads the proposals,
  designs and decisions that mention it and says what they ask for.
- **Show the numbers.** A few progress bars: items closed, pins holding, the ratchets and measures it
  touches.
- **End with one literal next step**: either an hs command to run (`hs work NS-412`), or a short
  script made only of hs commands (for example several `hs register add … --apply` lines to file
  discovery items) for the person to read and run.

The rules that bind everything else bind this too: a model's judgement advises and never gates or
writes, the script is shown and never run by `plan` itself, and every patch is a dry run until
`--apply`.

### 9. Proposed, not yet decided: a conductor per machine, an orchestrator per repository

Today four long-running processes overlap: `needle serve` (per repository: schedules, receipts,
agent jobs, the page), `hs listen` (per repository: claims those jobs), `pals serve` (per machine:
rooms on `~/.postbox`) and `hs serve --stdio` (a runner). There are also three `wake` commands. Most
needle-or-haystack questions become a question of which of two roles owns a thing:

| | **conductor**: one per machine | **orchestrator**: one per repository |
| --- | --- | --- |
| owns | the local model and its budget, agent concurrency across repositories, the fleet list, the postbox and notifications, machine-wide schedules | a warm facts snapshot (register, atlas, providers, index), file watching, checks and their cache, lanes and agent processes, receipts |
| today | `pals serve`, parts of `needle serve`, `hs fleet` | `needle serve`, `hs listen` |

**Commands are plain objects.** A command is a registry entry with metadata, an input schema and
`run(ctx, input) → result`, with no knowledge of how it was called. The same object runs in-process
(the `hs` CLI, CI), inside a warm orchestrator, or as an MCP tool. hs may start or reuse an
orchestrator to answer faster (a warm snapshot takes away the cost of reparsing and of startup), but a daemon is
**an accelerator, never a requirement**: `hs verify --pure` and CI stay process-only, and every
command gives the same answer cold.

To decide (NS-337): whether needle becomes the conductor and orchestrator, or hs grows them and needle
keeps only what crosses machines; and which commands start one, and how a person sees and stops it.

## Why

- 63 commands accumulated one at a time, each with its own flags and output. Without a registry,
  each new one makes the surface less coherent, not more capable.
- A public API needs to be smaller and more stable than the porcelain built on it; agents need a
  smaller surface still.
- Kyrie, the only outside adopter, needs hs's gate, providers and reports, not needle or pals.

## Consequences

- The next work is the registry (NS-295), with commands as plain objects so that §9's choice stays
  open, then the renames with aliases, `support` discovery,
  `ui.ts`, and the scale work. Each lands behind tests, with old names kept as aliases.
- needle and pals items stay in the register, held, so nothing is lost.
- For Kyrie: a shadow run first (`hs shadow`, then `hs upkeep` after a few weeks), and providers that
  can supply numeric ratchets (Kyrie holds 1,019 values in 26 files).
