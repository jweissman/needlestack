# vibecraft and needle cloud: the products around the free tools

> Frozen with needle and pals (docs/decisions/2026-12-09-haystack-alone.md).

_Status: not taken up (ruling, 2026-12-23): written for needle, which is retired (docs/decisions/2026-12-17-retire-needle.md), 2026-12-01. It builds on NS-92 (product shape) and
NS-116 (needle's user stories)._

## The line-up

| | What it is | Who it's for | Price |
| --- | --- | --- | --- |
| **haystack** (`hs`) | The repository appliance: register, atlas, pins, ratchets, gates, lanes, landing, support tasks | Any repository, any team, CI | Free, always |
| **needle** | Orchestration on your machine: agents, schedules, the lobby, the room, reports | One developer running agents | Free, always |
| **pals** | Small named companions: chat, jokes, digests, notifications; the faces and voices of everything else | Anyone who wants the system to talk to them | Free, always |
| **vibecraft** | The one command and the one place: it starts, connects and shows the whole stack, and shares *recipes* | Developers who want agentic development to feel like a craft, not a chore | Free locally; **vibecraft home** is paid past a small tier |
| **needle cloud** | The same orchestration across machines and teams: a shared lobby, register, landing queue and runners | Teams running many agents on many repositories | Free for small use; paid by seats and runner-minutes |

**The local tools are always free and always work alone.** Every paid
product is a place where *many* local installs meet: a commons for recipes,
or a cloud for teams.

## vibecraft: the DX-flavoured face

### The pitch

> **vibecraft** — craft software with a crew. One command wakes your agents,
> your pals and your repo's gates, and keeps them honest.

### What it does

**`vibecraft`** (no arguments) is the front door. It:

- starts `needle serve` with its actor;
- runs `hs listen` for each repository it knows;
- starts the pals view;
- opens the shared room in the terminal, where pals and agents step forward
  (NS-77 folds in here).

**`vibecraft status`** shows the lobby as a single screen:

- who is running;
- what each is doing, and why;
- what waits on you;
- today's frontier spend against its cap.

**`vibecraft down`** stops everything it started.

**`vibecraft add REPO`** brings a repository aboard: `hs init`, a Needlefile
and a lane-ready worker.

### Recipes

A **recipe** is a shareable bundle of how a team crafts software. It can hold:

- support scripts (`.haystack/support/*`);
- agent profiles and their gates;
- pin and ratchet templates;
- a build strategy (NS-119);
- pal personalities.

Examples:

- "trunk-based Bun monorepo with landing batches of 8";
- "Rails app, defects first by pervasiveness";
- "a frog who tells you when CI breaks".

`vibecraft recipe add NAME` brings one into a repository as reviewable
changes: files under `.haystack/`, and never code that runs on install.

### vibecraft home (paid past the small tier)

vibecraft home is the recipe commons and a feature-list exchange:

- **Publish** recipes and feature maps (an atlas with its pins) for others to fork.
- **See** which recipes land the most work with the least nudging. This is
  measured from opt-in, aggregated receipts: landing rates and handoff friction
  (NS-122), never source code.
- **Paid value:**
  - private team recipes;
  - recipe analytics ("this gate catches 30% of agent regressions in repos like yours");
  - curated recipes for stacks;
  - pal personalities with frontier voices, billed through.

## needle cloud: the technical flagship

### The pitch

> **The repository page for the 2030s.** Not a list of files and a README: a
> live view of what your project *is* (the atlas), what holds (pins and
> ratchets), what's moving (lanes and landings) and who's moving it (people,
> agents, pals), with graphs you can walk into.

### Paid value

- **A shared lobby and register across machines.** One "who's running what, for
  what", over every laptop and CI runner.
- **A cross-repository landing queue.**
  - Speculative batches with bisect, at team scale.
  - Offload to cloud runners when the laptop shouldn't grind.
- **`needle point` across repositories.** A global punchlist that sends work to
  the free workers in each repository.
- **Fleet economics.**
  - Spend per item, per agent and per task kind.
  - Routes work to local models wherever trials show they are good enough
    (NS-107), and frontier models only where they earn it.
- **Audit and authority.** Who granted what, which probes touched which
  environment, every receipt kept. This is the part security teams pay for.

### What stays local and free

Everything needle does on one machine, for one person, stays free, including
the dashboard. The cloud is for when there are many machines, many repos or
many people.

## How the two sell together

- **vibecraft is the feeling. needle cloud is the infrastructure.**
  - A developer meets vibecraft, with its frog and its room.
  - Their team grows into needle cloud.
- **The funnel:**
  1. `bunx vibecraft` starts the whole free stack.
  2. A recipe from vibecraft home gives it a team's way of working.
  3. A second machine or teammate creates the need for needle cloud.
- **Proof in public.** needlestack builds itself, and its register, atlas,
  landings and handoff-friction numbers are the demo.

## Risks and open questions

- **The name.** "vibecraft" needs a trademark and package-name check before
  anything ships under it.
- **Recipes are code-adjacent.** A shared recipe that adds support scripts
  can run commands. Recipes land as reviewed changes, and
  vibecraft never executes anything at install time.
- **The commons needs signal.** Landing rates and friction must be measured
  honestly and opt-in, or the recommendations mean nothing.
