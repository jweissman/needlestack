# Needlestack Strategic Review and Product Paths

Needlestack has a credible and differentiated core: make a repository’s promises, work, checks, and landing policy executable without moving authority out of Markdown and git. Haystack is the strongest entry product; Needle becomes valuable after a repository has earned enough trust to delegate bounded work; Pals can make established state ambient; Vibecraft is most coherent as packaging, onboarding, and a recipe ecosystem around those layers.

The principal risk is not a weak technical foundation. It is premature surface-area growth: too many concepts, commands, personalities, and product fronts before external users experience the first concrete payoff. The recommended strategy is to narrow the first-run journey, harden the policy and test boundaries, validate three external workflows, and only then expand the conversational and cloud surfaces.

# Executive summary

## Strategic implications of the current decisions

### Repository authority is the main strategic asset

The decision that Markdown remains the database and git remains history is more than an implementation preference. It gives Needlestack a defensible position between developer portals, issue trackers, CI systems, and coding agents. Haystack can add structure and enforcement while preserving portability, reviewability, and existing repository conventions.

This suggests the project should resist becoming another hosted system of record. Cloud value should come from coordination, shared execution, audit, and fleet visibility—not from relocating the register or redefining project truth.

### Named capabilities are a stronger wedge than generic agent orchestration

Needlestack’s “capabilities before remote shell” principle is strategically sound. Most coding-agent products begin with a model and then add repository controls. Needlestack can begin with a repository’s named procedures, declared authority, gates, and receipts, then allow different agents or models to operate through that boundary.

The implication is that model quality should not be the main product claim. The claim should be reliable, inspectable movement of work regardless of which coding agent performs it.

### The three-tool split is coherent only when adoption is sequential

The governing split—Haystack knows, Needle acts, Pals talk—is conceptually clear. It becomes confusing when all three are marketed as simultaneous front doors. The more coherent adoption ladder is:

1. Haystack establishes facts, checks, and policy.

2. Needle delegates and coordinates work under that policy.

3. Pals optionally make the resulting state conversational and ambient.

4. Vibecraft packages the complete experience and distributes reviewed recipes.

This sequence preserves the independence of each tool while giving the suite a clear center of gravity.

### Local-first creates trust but shifts the burden to installation and interoperability

Local operation, disposable workspaces, human patch review, and repository-owned configuration are meaningful trust advantages. They also make first-run quality decisive. Discovery, configuration generation, dependency handling, sandbox differences, and platform behavior become part of the product rather than deployment details.

Investment in installation diagnostics, confidence-aware discovery, reversible setup, and cross-platform fixtures is therefore strategic work, not polish.

### Pals is an interface thesis, not yet the core market wedge

The permanent boundary that Pals can read, remember, and speak but cannot act is excellent. It allows a friendly or ambient interface without silently expanding authority. However, character presentation should remain optional until there is evidence that it improves comprehension, response time, or retention.

The durable asset beneath Pals is the postbox and the separation of voice from authority. The animal-and-room layer is one possible interface over that asset.

### Vibecraft should be tested as distribution before becoming another product surface

The proposed Vibecraft concept combines process supervision, onboarding, local service startup, recipes, and a paid commons. That could become an effective developer-facing wrapper, but it also risks creating another name and command hierarchy before the underlying tools are settled.

The lowest-risk interpretation is: Vibecraft is a launcher, recipe manager, and opinionated onboarding path. It should not duplicate Haystack state, Needle jobs, or Pals conversations.

# Reported items and implementation outlines

## 1. Public vocabulary exceeds the promised small core

**Evidence.** The core-concepts document promises a small vocabulary, while the main README introduces register, atlas, pins, ratchets, boundaries, measures, gates, facets, streams, sprints, several personified commands, and three products before the first complete workflow.

**Implication.** Users must learn the project’s ontology before experiencing its value. The names are individually meaningful but collectively make the product appear more eccentric and complicated than its central proposition.

**Implementation outline.** Reframe first-run documentation around three plain-language outcomes: work, proof, and policy. Keep precise terms in configuration and reference documentation. Make the first journey use only `hs stats`, `hs init`, and `hs verify`; introduce pins and ratchets only when the user elects to add them. Add a documentation test or review checklist limiting new terms before the first successful outcome.

**Acceptance signal.** A new user can explain the product and run the first three commands without explaining an atlas, facet, pilot, pal, or burnzone.

## 2. The product hierarchy is inconsistent

**Evidence.** The newest decision record says Haystack knows, Needle acts, and Pals talks. The README follows a Haystack-first adoption ladder, while the latest register review calls Pals the front door for people.

**Implication.** Positioning, packaging, and prioritization will drift if Haystack and Pals both claim to be the first encounter.

**Implementation outline.** Adopt an explicit ladder: Haystack is the adoption front door, Needle is the action front door, and Pals is an optional daily interface. Split Haystack installation from the complete suite. Keep `hs publish` and Postbox as the clean integration seam. Describe Vibecraft as a launcher and recipe layer rather than a fourth source of truth.

**Acceptance signal.** A repository can adopt and use Haystack without installing Needle, Pals, a model SDK, or a postbox daemon.

## 3. `hs stats` is comprehensive but not decision-focused

**Evidence.** The renderer prints register composition, flow, initiatives, blockers, next work, gates, ratchets, measures, recent commits, register transitions, and Needle activity. Health is collected separately and inserted by the CLI.

**Implication.** The command demonstrates breadth but makes the user inspect the system’s complete internal model to find the next action.

**Implementation outline.** Add derived attention records with severity, source, and recommended command. Make default output a one-screen escalation summary; retain the current report as `hs stats --all`; add section filters. Move health into the shared `Stats` model so JSON and human renderers use one coherent representation.

**Acceptance signal.** On the Needlestack repository, default output identifies stale verification and patches awaiting review within one screen.

## 4. The health score appears more objective than its calibration supports

**Evidence.** The score embeds fixed transformations and weights: defects, feature completion and pins, debt, slipped ratchets, and untriaged notes. Defect and debt facets become known whenever any live work exists, and all non-held features are treated as promises.

**Implication.** Different backlog conventions can produce materially different scores even when engineering reality is similar. The number is useful locally, but not yet comparable across repositories.

**Implementation outline.** Separate coverage, raw observations, and optional score. Introduce a configurable commitment predicate for feature health, such as sprint membership or `#committed`. Add `hs health --explain`, formula versioning, and explicit unknown or partial coverage. Consider calling the default result a project meter until calibration is validated.

**Acceptance signal.** Repositories with identical committed work do not receive sharply different scores merely because one keeps a larger speculative backlog.

## 5. `hs init --apply` combines uncertain discovery with several mutations

**Evidence.** Initialization heuristically scans Markdown tables, fixed wrapper paths, shell case arms, package scripts, and CI commands. It infers authority from task names, rewrites `package.json`, and may create a workflow.

**Implication.** A convenient adoption command can make more changes—and claims about command authority—than a cautious user expects.

**Implementation outline.** Separate `--config`, `--wire-check`, `--wire-ci`, and `--apply-all`. Attach evidence and confidence to each inference. Render a unified diff before applying. Preserve JSON formatting through a targeted edit. Classify uncertain task authority as unknown and require review before remote exposure. Run `hs verify` after application and attribute failures to generated assumptions.

**Acceptance signal.** Setup changes only intended lines and never silently classifies a mutating custom task as read-only.

## 6. Needle’s safety architecture is stronger than its current enforcement consistency

**Evidence.** The system uses fixed agent profiles, goals on stdin, disposable copies, declared gates, patch review, and explicit apply. Current documents also acknowledge incomplete Claude sandboxing, a local `steer` posture gap, missing stalled-job enforcement, and patches that can satisfy gates without adding relevant tests.

**Implication.** Needle is suitable for owner-written, supervised local work, but not yet for unattended or externally sourced goals.

**Implementation outline.** Centralize all dispatch paths behind one coordinator authorization function covering origin, repository posture, item ownership, sandbox, profile, review backlog, and active jobs. Add `needle doctor --automation` with supervised, bounded, and unattended readiness levels. Implement a stall watchdog and a patch-readiness rule requiring changed tests or an explicit evidence exemption for defects and requirements. Attach the authorization result to every job receipt.

**Acceptance signal.** An observe-only repository cannot be dispatched into through CLI, MCP, schedules, fleet work, or a dashboard, and stalled work changes state predictably.

## 7. Socket restrictions exposed test-harness weaknesses

**Evidence.** In a restricted environment, loopback binding failed. The startup helper inherited stderr rather than capturing it, threw an error containing only stdout, and several suites dereferenced an uninitialized server during cleanup.

**Implication.** Environmental failures produce secondary errors that obscure the real cause and reduce confidence in the verification gate.

**Implementation outline.** Capture stdout and stderr, race readiness against process exit and timeout, include host/port and exit diagnostics, and return an idempotent `stop()` resource. Detect permission-based bind failures and skip only tests whose subject is not networking; retain real-socket tests for Host and Origin protections.

**Acceptance signal.** A network-restricted runner reports one clear unsupported-capability result rather than cascaded startup and cleanup failures.

## 8. Product surface is growing faster than external journeys are being validated

**Evidence.** The project’s own register review notes that requirements outnumber defects, P2 has become “someday,” and most work is too vague for unattended execution. Current repository statistics show continued rapid backlog growth.

**Implication.** Dogfooding can reward increasingly elaborate machinery for operating the project’s own backlog without proving that a new repository receives proportional value.

**Implementation outline.** Freeze new top-level concepts for one cycle. Define three external journeys: adopt Haystack, enforce one architectural standard, and delegate one defect. Classify open work by those journeys, reliability/security, or later. Measure time to first verify, files changed during adoption, generated configuration corrections, concepts encountered, and agent-patch rework.

**Acceptance signal.** Release decisions are tied to successful external journeys rather than closed internal item count.

# Competitive landscape

The comparison is directional rather than a claim that any one competitor matches the whole stack. Needlestack crosses repository governance, developer portals, project systems, coding agents, and conversational interfaces. Competitor capabilities are based on current official product documentation as of December 2026.

| Needlestack component | Closest competitors or substitutes | Where they overlap | Needlestack differentiation | Principal competitive risk |
| --- | --- | --- | --- | --- |
| **Haystack** | Nx, Backstage, GitHub Actions and required checks, CODEOWNERS and architecture-test tools | Repository tasks, project graphs, CI gates, service metadata, docs-as-code, ownership, dependency constraints | One repository-native model joining work, executable product claims, one-way quality ratchets, architectural boundaries, named procedures, and evidence-bearing gates while Markdown and git remain authoritative | Users may prefer composing established specialist tools; the custom vocabulary and metadata upkeep may exceed the incremental value |
| **Needle** | GitHub Copilot coding agent and agent apps, Linear Agent and coding sessions, Cursor background agents, Devin, OpenHands | Delegate scoped work, run in isolated environments, follow sessions, review diffs or pull requests, coordinate multiple agents | Model-agnostic local control plane governed by repository-declared capabilities, posture, gates, receipts, and human application; fleet operation does not require moving project authority into a hosted tracker | GitHub and Linear already own issue and review workflows; cloud agents offer lower-friction hosted sandboxes and stronger distribution |
| **Pals** | Linear Agent chat, Slack and Teams bots, GitHub notifications, personal AI companions | Persistent conversation, summaries, reminders, scheduled or event-driven messages, character or identity | Hard separation between speech and authority; local-first postbox; multiple named characters can read tool-published evidence without receiving operational powers | Personality may look cosmetic; established chat and work systems have distribution, collaboration, mobile access, and notification reliability |
| **Vibecraft** | Backstage software templates, Nx generators and plugins, developer-environment launchers, agent workflow and template marketplaces | Golden paths, reusable setup, recipes, starting local services, sharing team conventions | A reviewed recipe could bundle repository procedures, gates, agent profiles, proof templates, and optional personalities while remaining inspectable repository changes | It risks becoming a thin umbrella brand or unsafe code-adjacent marketplace before recipe outcomes and trust signals are proven |

Official reference points: [GitHub Copilot agents](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/kick-off-a-task), [Linear Agent](https://linear.app/docs/linear-agent), [Linear cloud coding agent](https://linear.app/docs/linear-cloud-coding-agent), [Backstage Software Catalog](https://backstage.io/docs/features/software-catalog/), [Backstage Software Templates](https://backstage.io/docs/software-templates/generated-index/), [Nx project graph](https://nx.dev/docs/features/explore-graph), and [Nx affected tasks](https://nx.dev/docs/features/ci-features/affected).

# Paths forward

## Design paths

- **Evidence-first interface:** lead with current revision, what holds, what is stale, and the next consequential action. Reveal ontology progressively.

- **Two-speed presentation:** compact defaults for daily work; complete diagnostic and JSON views for operators and automation.

- **One policy surface:** make repository posture, grants, task authority, gates, and patch readiness visible in the same review experience.

- **Optional character layer:** allow every Pals surface to render in neutral operational language as well as named-character form.

- **Review as the hero interface:** prioritize the column of patches and decisions waiting for a person before building broad dashboards.

- **Recipe diffs, not recipe installs:** Vibecraft recipes should always preview exact files, declared authority, and executable changes before adoption.

## Research paths

- Run five adoption studies on existing repositories with different planning formats and build systems.

- Compare comprehension and response time between compact factual alerts, steward prose, and character-mediated messages.

- Calibrate the health model against human assessments and observable outcomes such as escaped defects, review time, and landing failure.

- Measure which checks actually catch agent regressions and which merely add latency.

- Study false positives and corrections in `hs init` discovery.

- Test whether pins remain maintained after several weeks or decay into another documentation obligation.

- Benchmark local versus frontier models by task type, intervention count, accepted patches, and total cost—not only gate passage.

## Marketing paths

- Lead with: **Make your repository’s promises and landing policy executable without moving them out of git.**

- Demonstrate one before-and-after repository rather than the complete universe of concepts.

- Position Haystack against brittle repository knowledge, not against issue trackers generally.

- Position Needle as agent traffic control and policy enforcement, not as another coding model.

- Market Pals through measured usefulness—faster awareness, fewer missed reviews, quieter notifications—rather than novelty alone.

- Delay a broad Vibecraft brand launch until the launcher and at least one recipe produce repeatable adoption wins.

- Publish dogfood evidence carefully: accepted-patch rate, interventions, caught regressions, setup corrections, and friction trends.

## Technological paths

- Extract independently installable packages and minimize Haystack’s dependency closure.

- Introduce typed discovery evidence and confidence rather than returning only inferred configuration.

- Centralize dispatch authorization and write conformance tests against every entry point.

- Harden OS-level sandboxing, job-scoped credentials, cancellation, heartbeat, and resume before remote goals.

- Version receipts, health formulas, recipe schemas, and protocol contracts.

- Preserve a transport-neutral coordinator interface so local stdio, loopback, and cloud runners retain identical semantics.

- Build a warm read-only Haystack service only after the CLI view model stabilizes.

- Add migration and deprecation machinery early; the current pace of concept changes will otherwise make repositories expensive to upgrade.

# Worked example: building a small notes app with Haystack

This example uses a small Bun application named **Pocket Notes**. It stores notes in a local JSON file and provides `add`, `list`, `search`, and `delete` commands. The purpose is not to showcase every Haystack feature. It demonstrates a progressive adoption loop while treating developer difficulty as first-class evidence in a root-level `friction.md` file.

## 1. Start with the application and its own support door

Create the repository with a small structure:

```text
pocket-notes/
  src/cli.ts
  src/store.ts
  test/store.test.ts
  docs/register.md
  docs/atlas.md
  script/support
  friction.md
  package.json
```

The application should work without Haystack. `script/support` remains its normal procedure:

```sh
#!/bin/sh
set -eu

case "${1:-}" in
  test) bun test ;;
  check) bun check && bun test ;;
  demo) bun src/cli.ts list ;;
  *) echo "usage: script/support test|check|demo" >&2; exit 2 ;;
esac
```

Seed `friction.md` immediately:

```markdown
# Friction

Record concrete difficulty encountered while building or operating Pocket Notes.
Keep the raw observation here before deciding whether it deserves backlog work.

| Date | Context | Difficulty | Evidence | Disposition |
| --- | --- | --- | --- | --- |
```

The important practice is to capture friction at the moment it occurs, without interrupting work to fully classify it.

## 2. Write the first register in ordinary project language

```markdown
# Pocket Notes register

| id | what | kind | state | pri | owner |
| --- | --- | --- | --- | --- | --- |
| PN-1 | A user can add a note and see it later | requirement | open | P1 | human |
| PN-2 | Searching is case insensitive | requirement | open | P2 | human |
| PN-3 | A partial write must not corrupt existing notes | defect | open | P1 | human |
```

At this point, the register describes intended work. It is not yet a second implementation plan.

## 3. Let Haystack inspect before configuring

```sh
hs stats
hs init
```

Review what Haystack detected: the register, its state words, `script/support`, test files, package scripts, and CI. If discovery is wrong, record that before correcting configuration:

```markdown
| 2026-12-03 | `hs init` | It found `docs/roadmap.md` as a second register because an example table used an `id` column | `hs init` output listed two sources | Filed as PN-4; configured only `docs/register.md` |
```

Then keep only the reviewed configuration:

```sh
hs init --apply
hs verify
```

If `hs verify` fails immediately after generated setup, add another friction row with the exact command, stderr, and workaround. Friction is evidence about the adoption product.

## 4. Implement the smallest vertical feature

Implement `add` and `list`, then write a test proving persistence:

```ts
import { expect, test } from "bun:test";
import { addNote, readNotes } from "../src/store";

test("a note is available after it is added", async () => {
  const path = `${process.env.TMPDIR}/pocket-notes-test.json`;
  await addNote(path, "buy tea");
  expect(await readNotes(path)).toContainEqual(
    expect.objectContaining({ text: "buy tea" }),
  );
});
```

Run the repository’s procedure rather than an improvised command:

```sh
hs check
```

Close PN-1 only when the behavior and test both hold.

## 5. Turn a product claim into a pin

Add a capability and its proof to `docs/atlas.md`:

```markdown
# Pocket Notes atlas

## Notes

### Persistence

- Notes survive separate commands
  - pin: a note is available after it is added → test/store.test.ts › a note is available after it is added (PN-1)
```

Configure the atlas source, then run:

```sh
hs verify
hs pins --run
```

Now renaming or removing the proof makes the executable product documentation fail visibly.

## 6. Add one ratchet from real pain

Suppose corrupted JSON initially produces an unhelpful stack trace. Capture the experience first:

```markdown
| 2026-12-03 | Running `list` after interrupting a write | The CLI exposed a JSON parser stack trace and gave no recovery path | Reproduced with a truncated store file | PN-5 added; implement atomic replacement and a user-facing error |
```

After implementing atomic writes, add a ratchet only if it represents a stable, measurable standard. For example, prevent direct non-atomic writes to the storage path:

```toml
[ratchet.direct-store-writes]
command = "rg -n 'Bun.write\\(storePath' src | wc -l"
baseline = "ratchets/direct-store-writes.json"
compare = "nonincreasing"
```

Adopt today’s value, then tighten it when the unsafe call is removed. The point is not to manufacture metrics; it is to prevent a known failure mode from returning.

## 7. Add an architectural boundary only when structure warrants it

Once the CLI and persistence code begin to grow, declare that storage cannot import the CLI:

```toml
[boundary.layers]
modules = { cli = "src/cli.ts", store = "src/store.ts" }
allow = { cli = ["store"], store = [] }
ignore = ["**/*.test.ts"]
baseline = "ratchets/layers.json"
```

Then run:

```sh
hs boundaries --adopt
hs verify
```

This preserves an intentional direction without requiring the codebase to begin perfectly clean.

## 8. Define the landing policy

```toml
[gate.land]
requires = [
  "lint",
  "pins",
  "ratchets",
  "boundaries",
  "register: no open P0",
  "repo:check",
]
```

The repository now has one named policy usable by a person, CI, or an agent:

```sh
hs gate land
```

A later Needle adoption can invoke the same policy rather than inventing agent-specific validation.

## 9. Review friction at the end of the build

Do not leave `friction.md` as an unbounded diary. At the end of the exercise:

1. Merge duplicate observations.

2. Promote recurring or consequential difficulty into `docs/register.md`.

3. Link the register ID in the friction row’s disposition.

4. Close observations that were misunderstandings, documenting what clarified them.

5. Keep the original evidence so onboarding claims can be tested later.

A useful result is not “zero friction.” It is a short chain from difficulty to evidence, decision, implementation, and prevention.

## Expected outcome

Pocket Notes remains an ordinary Bun repository. Haystack has not replaced its code, tests, register, or support script. It has made four things checkable:

- the current work and its priority;

- a product claim and the test proving it;

- a known quality failure that may not return;

- one landing policy shared by people, CI, and future agents.

The worked example should become an executable journey test. Every displayed command should be driven against a fixture, and the fixture’s `friction.md` should demonstrate the intended capture and promotion flow.

# Conclusion and general recommendations

Needlestack is healthy as a research and product-discovery project: the architectural principles are coherent, the repository contains real end-to-end behavior, the project records its own disagreements, and the dogfood loop is producing concrete defects rather than only confirming the design.

It is not yet healthy as a stable product platform. The open surface is expanding rapidly; installation and terminology remain demanding; the health model is not calibrated for cross-repository interpretation; and Needle has acknowledged enforcement gaps that prevent unattended or externally sourced work. These are appropriate conditions for an experimental system, but they should shape the claims made to users.

## General recommendations

1. Make Haystack the unequivocal adoption wedge.

2. Validate three external repository journeys before adding top-level concepts.

3. Treat setup, diagnostics, policy enforcement, and test reliability as product strategy.

4. Keep Needle supervised until posture, sandbox, stall, and evidence policies are uniform.

5. Keep Pals optional and measure whether it improves operational comprehension.

6. Treat Vibecraft as packaging and recipe distribution until it proves a distinct recurring job.

7. Publish raw evidence alongside scores and claims.

8. Measure accepted outcomes, interventions, setup corrections, and caught regressions—not only activity or gate passage.

## Overall assessment

The project’s strongest opportunity is to become the repository-native policy and evidence layer for an agent-rich engineering environment. Its strongest moat would not be a proprietary agent or a novel dashboard. It would be a portable, inspectable body of project knowledge that different humans, agents, runners, and hosted systems can use without changing what the repository considers true.

The next phase should make that proposition feel smaller, calmer, and easier than the system underneath it. If the project can deliver immediate value through Haystack, enforce trust consistently through Needle, and allow Pals and Vibecraft to remain optional expressions of the same facts, it has a credible path from an unusually thoughtful experiment to a durable developer tool.

