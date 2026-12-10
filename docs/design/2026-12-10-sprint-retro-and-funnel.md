# Sprint retros and the funnel: work goes through the sprint, and a sprint closes with a retro

_Status: accepted design, 2026-12-10. The owner asked for it ("to close a sprint you have to do a defined `hs sprint
retro` process … the system errors if you start trying to close tickets not defined in the sprint but also not marked
hotfix … force things into lanes, careful funnels"). The director settled the open questions; see "Decisions"._

## BLUF

- **`hs sprint retro`** runs the retro for the running sprint. It reports what a person would otherwise check by
  hand, asks a few fixed questions, and records the report and the answers in the sprint file.
- **A sprint cannot close without its retro.** `hs sprint cycle --apply` refuses until every question is answered.
  `--no-retro --reason R` closes it anyway and records why.
- **The funnel.** Work enters a lane, lands and closes only if it is in the running sprint. An item outside the
  sprint goes in with `hs sprint add ID --reason R`, or carries `#hotfix`. Either way it shows in the retro as
  unplanned work.
- **Repositories choose.** `[sprint] scope` is `strict`, `warn` (the default) or `off`. `[sprint.retro]` sets the
  questions, whether the retro is required, and an optional support task that adds the repository's own report.

## Why

The S-6 retro (2026-12-10) was done by hand. It found:

- **Most of the delivered work was unplanned.** S-6 was planned on 2026-12-07. From 2026-12-08, almost every
  landing came from the Kyrie issues and the external review, and the sprint file never said so.
- **A decision lapsed without anyone saying so.** S-5 said "no new nouns until an outside journey improves".
  Missions, epics, initiatives, domains, leases, news and a landing queue followed within a week, and no decision
  lifted the freeze.
- **The report was a collection of separate checks.** Each number came from its own command: stats, sprint, upkeep,
  notes, the gates, git log and the register. It can be one command.

A sprint that nothing steers is only a list of items. Checking scope where work starts (the lane) and where it ends
(landing or closing) costs one comparison against the sprint's ids. It makes unplanned work a deliberate step rather
than the default.

## 1. `hs sprint retro`

```
hs sprint retro [S-N] [--answers FILE] [--apply] [--json]
```

**The report.** Every part is computed and none is typed in:

| Section | What it shows |
| --- | --- |
| plan | Planned items done, carried and left (as `sprint cycle` shows them) |
| unplanned | Items closed in the sprint's window that were not planned, each with how it came in: added mid-sprint (with its reason), `#hotfix`, `#review`, an issue reference, or none |
| intake | Items opened in the window, by kind and by source; notes written and notes still untriaged |
| landing | Landings, refusals by cause (gate, config, conflict), median time to land, rebases by hand |
| evidence | Each gate's last verdict and how old it is; ratchets that moved; the tests ratchet's change; measures nobody read in the window |
| found late | Defects closed in the window that came from outside (issue, review, an integrator) rather than from our own gates |
| surface | Commands, config sections and register kinds added in the window (new nouns), next to the source lines measure |
| decisions | Decision records written in the window; the previous retro's actions and whether each was closed |

**The questions.** These are the defaults, and `[sprint.retro] questions` replaces them:

1. What went well?
2. What went badly?
3. Are we building it right? (What did our gates miss that someone else found?)
4. Are we building the right thing? (Who used what we shipped, and what told us?)
5. What do we change? (One action per line. Each becomes an item or a decision.)

**Answers.**
- On a TTY, hs asks each question in turn.
- Anywhere else, `--answers FILE` takes a Markdown file with one `## <question>` section per question.
- An empty answer is allowed but recorded as "(no answer)". hs never writes an answer itself.

**What `--apply` writes.**
- A `## Retro` section in the sprint file: the report, then the answers.
- Each action under question 5 becomes a register item tagged `#retro`, as a dry run first.
- Without `--apply` it prints the report and asks nothing.

**The repository's own report.** `[sprint.retro] support = "NAME"` runs a declared support task and appends its
output under "Also". It is a named capability, never a shell line.

## 2. Closing requires the retro

`hs sprint cycle --apply` reads the closing sprint's `## Retro`. If the section is missing, or a question has no
section, the command refuses and says `hs sprint retro --apply` comes first. `--no-retro --reason R` closes anyway and
writes "Closed without a retro: R" where the retro would be. (`--force` keeps its older meaning: close despite a
failed verify or a missed initiative; it never waives the retro.) `[sprint.retro] required = false` turns the
requirement off.

### Closing on a release (NS-475)

A sprint ends on a release the owner reads before the next one starts. `hs sprint retro` gains a **release** row
(and `release` in `--json`): the `v*` tag cut from the sprint (the oldest one that contains the sprint's last landing,
the newest "Land ...: close its register item" commit in the window), its commit, whether it contains that landing, and the release
workflow's conclusion and URL. When no tag holds the landing it says so and gives the command that releases:
`gh workflow run release.yml -f version=X.Y.Z` with X.Y.Z the next patch after the latest `v*` tag. It never suggests
pushing a tag by hand. `sprint/S-N` tags are not releases.

The facts split in two. The tag and its ancestry are local git, so they are known offline. The run's conclusion
comes from one named, injectable lookup (`gh run list --workflow release.yml`, only when `gh` exists); tests
inject a fake. When it cannot say, the report reads "release run: unknown (gh unavailable)" and that counts as not
proven.

`[sprint.retro] release = "required" | "optional"` (default `optional`, so adopters are unchanged; needlestack's own
`.haystack` says `required`). With `required`, `hs sprint cycle --apply` refuses unless the release is proven (tag holds
the last landing, run succeeded). `--no-release --reason R` closes anyway and writes "Closed without a release: R" in
the review. `--no-retro` and `--no-release` are separate waivers.

## 3. The funnel

`[sprint] scope = "strict" | "warn" | "off"`. The default is `warn`. needlestack sets `strict`.

The check runs at three points, each the earliest place where the work becomes real:

| Where | What it checks |
| --- | --- |
| `hs lane new --item ID` | The item must be in the running sprint or carry `#hotfix`. This is the cheapest refusal: nothing has been built yet. |
| `hs land` (plan stage, before the gate) | Each item the landing would close |
| `hs register set ID --state closed\|done` | The item, but only for a delivered closing (NS-426 `isDelivered`). Closing as a duplicate or won't-fix is grooming, not delivery, so it is not checked. |

- **In the sprint** means listed in the sprint file under a stream, or under `## Added`.
- **`hs sprint add ID --reason R [--apply]`** appends `- [ ] **ID** … — added YYYY-MM-DD: R` under `## Added`, so
  it is unplanned but visible.
- **`#hotfix`** in an item's words lets it through without being added. The retro lists hotfixes on their own line.
- **No sprint running:** `strict` refuses and tells you to start one (`hs sprint plan --apply`). `warn` and `off` let
  the work through.
- **Refusal text** names both ways through: `NS-450 is not in S-7: hs sprint add NS-450 --reason "…" --apply, or
  tag it #hotfix`. `warn` prints the same text as a note.

## Decisions (director, 2026-12-10)

1. **The funnel is checked at the lane, not only at closing.** Refusing at the end throws work away. Refusing at
   the start costs one command.
2. **Grooming closures are not checked.** Duplicates and won't-fix are not delivery (NS-426), and pruning should
   stay cheap.
3. **The default is `warn`, not `strict`.** A repository adopting hs should see the funnel before it bites. Kyrie
   chooses for itself. needlestack runs `strict` from S-7.
4. **Answers are never generated.** An agent may draft a file for `--answers`, but the retro records whoever ran
   it (`git config user.name`), the same as a note.
5. **The report reuses what exists:** stats' flow (with NS-428's observed transitions), landing receipts, upkeep,
   notes, the ledger and register history. It adds no new store.
6. **Retro actions become items**, tagged `#retro`. The next retro's "decisions" section checks them.

## Items

- NS-447 `hs sprint retro`: report, questions, record, actions as items.
- NS-448 `hs sprint cycle` requires the retro.
- NS-475 A sprint closes on a release: the retro reports it, `cycle` requires it (`[sprint.retro] release`).
- NS-449 The funnel: `[sprint] scope`, the three checkpoints, `hs sprint add`, `#hotfix`.
