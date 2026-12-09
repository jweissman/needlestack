# What Kyrie taught us: the first outside adoption

> Historical: the first adoption report. What the next attempt must satisfy is docs/design/2026-12-04-kyrie-next-attempt.md.

_Status: the director's reading, 2026-12-04, of the adoption report on
[PR #1](https://github.com/jweissman/needlestack/pull/1). That PR's narrow
parser fix is merged. This page weighs the rest of the report and orders our
side of its path. Register items NS-267 to NS-275 carry the work._

## Why this report matters more than our own signals

Kyrie is the first repository we didn't write, and it's large:
- 2,765 register items;
- 321 leaf capabilities;
- 1,024 pinned claims;
- 26 ratchet sources holding 1,019 values.

Every fixture of ours is a toy beside it. The trial confirms two
[blind spots](2026-12-03-blind-spots.md) with numbers:
- **Blind spot 3 (the world outside Bun).** Haystack's own reader proved 949 of
  1,024 pins. The other 75 are written in Kyrie's `.kyr` language or built
  dynamically.
- **Blind spot 4 (decay and history).** A mature register is mostly history:
  closed rows, old priorities, archives, and evidence written into the status
  cell.

It also contradicts our pull factor. We said the first minute should be
`hs stats` saying one true thing about a repository nobody configured. On Kyrie:
- `hs stats` ran for more than 90 seconds without a word and was stopped;
- `hs init` proposed 14 sources in about 109 KB.

That is the opposite of pull.

The verdict is fair: Haystack is ready to be Kyrie's **one door for reports and
gates**, in shadow, but not ready to replace Kyrie's own reader of claims or its
filing rules. Its one safety rule should be ours too:

> Adoption must never pass by dropping claims, flattening the project's
> taxonomy, or rewriting history to fit the generic model.

## The architecture it proposes

The report uses the gists' medallion layers ([NS-252](../register.md)):

| Layer | In Kyrie's trial | Where it should end up |
| --- | --- | --- |
| **bronze** | Kyrie's registers, feature files, specs, baselines: the authority | unchanged |
| **silver** | a generated, git-ignored projection in hs's compact forms | read in memory through **providers**; any file on disk is only a cache of their output |
| **gold** | hs reports and receipts; the verdict delegated to Kyrie's own verifier | the same, with the provider named in every receipt |

**I agree with the shape, and would change one thing.** A generated projection is
the right way to run in shadow now. It shouldn't be the end state: two copies
of the truth on disk is the drift we warn others about. The lasting version is
the provider seam. Haystack asks the repository's declared provider and builds
silver in memory (`facts(root)`, NS-252).

## Finding by finding

1. **Status cells that carry their own history.** Fixed in PR #1, for reading.
   Writing had a matching hole: `hs register set` replaced the whole cell, so
   closing `open (2026-12-03): acceptance: …` would have erased the
   acceptance. **Fixed today:** only the leading word changes, and its date
   becomes today's.
2. **Pin providers** (75 proofs hs can't read). **This is the most important
   idea in the report.** It closes blind spot 3 without teaching Haystack every
   test grammar.
   - A provider is a *declared, named* command in `.haystack`. That fits our
     rule that capabilities are named and no path runs any command.
   - It returns a versioned manifest of pins.
   - It fails closed on duplicates, a stale revision, malformed output or a
     missing result.
   - Its pins can sit beside the ones hs reads itself, but each pin has exactly
     one owner.
   - Everything that reads pins (`pins`, `validate`, `ci`, health, MCP,
     receipts) uses one result.

   I'd make "provider" the one new noun this cycle, and spend it well: the same
   seam can later supply register items (verb `items`) and mutations (verb
   `patch`). One concept with three verbs, not three concepts. → **NS-270**,
   with a design page first.
3. **Stable pin IDs.** A pin's ID is `capability/slug(claim)` today. Shared
   claims collide, and rewording a claim breaks its history. Add an optional
   authored ID, used only where a collision calls for one. Providers need it,
   so it comes first. → **NS-269**
4. **Broad families against leaf capabilities.**
   - I prefer letting an item attach to a non-leaf atlas node (an aspect or
     section), with its own items shown apart from the rollup of everything
     below it.
   - A small alias map in `.haystack` covers names that don't match any node.
   - Never guess from titles, and never count one item twice. → **NS-271**
5. **Lint on history.** Check priority only on open, actionable rows; allow a
   configured set of ID prefixes; group repeated warnings in human output and
   keep every row in JSON; `--strict` keeps all of it. → **NS-272**
6. **`hs init` chose too much.**
   - Make "observe one authority first" the rule.
   - Rank current files above archives, history and generated files, and skip
     files marked "do not edit".
   - Show a short summary that says why each source was chosen; allow
     `--register PATH`.
   - Put low-confidence candidates in a commented appendix. → **NS-268**
7. **Silence on a cold cache.** Say each phase as it starts (discovery,
   history, pins, ratchets, external commands), give discovery a timeout, and
   offer `hs stats --static`, which never runs a gate. (Done differently: `hs stats` never ran a gate. Its cost was register history, one `git show` per source per commit, now one `git cat-file --batch` for all of it.) Receipts should tell a
   sandbox refusal apart from a timeout or a failing test. This is P1, because
   it is the pull factor's first minute. → **NS-267**
8. **Release posture.** There is no licence, no tag, and every package is
   private. A required gate needs a pinned, reviewed artifact, and every receipt
   should print hs's version. **The licence is your decision**, not an agent's.
   → **NS-273**
9. **Mutations through adapters.** Last, as the report says. A repository
   adapter returns an auditable patch (dry run first, then an explicit apply),
   proven by round-trip tests. This is the `patch` verb of the provider seam,
   and it already matches how needle and pals propose patches. → **NS-274**

## Our path, reordered for the first five minutes

The report's stages are written from Kyrie's side. Ours, in order:

| Order | What | Why now |
| --- | --- | --- |
| **0. Done** | narrative cells: read (PR #1), and write (today) | observe without rewriting |
| **1. First minute** ✓ | NS-267 phase lines when slow, history read in one git process, receipts that tell a sandbox refusal from a failing test; NS-268 one authority first, with reasons, and the feature map found; NS-272 lint quiet on history, grouped | the pull factor; small, independent, testable on fixtures |
| **2. Identity** ✓ | NS-269 `- pin \`ID\`: …`; NS-271 a heading's key and `[atlas] aliases` | cheap, and the provider work depends on them |
| **3. The seam** ✓ | NS-270 pin providers ([providers](../haystack/providers.md)), with the items verb (NS-215); NS-275 the magpie fixture ✓ (journey test, and `adopt-magpie` at 100% on its first cold run) | closes blind spot 3; the parity target |
| **4. Releasable** | NS-273 ✓ version in every receipt, `hs --version`, CI pinned to a revision ([release](../release.md)); NS-276 licence and tag: the owner's | lets Kyrie make hs a required gate |
| **5. Writing** ✓ | NS-274 adapters, with every answer read back before it is written | only after round-trip parity |

**The parity target, made ours.** The report sets a crisp acceptance: "hs
represents and verifies the same 1,024 claims without a Kyrie-specific branch
or reduced coverage". We can't run Kyrie in our tests, so NS-275 builds
`examples/magpie`, a fixture with Kyrie's shapes:
- narrative status cells;
- a proof grammar hs can't read, behind a provider;
- shared claims;
- broad families;
- an archive register;
- a "do not edit" generated file.

A journey test and a cold regime (`adopt-magpie`) hold stages 1 to 3 to it. The
real Kyrie trial stays the outside check, re-run at each stage.

## What it changes in how we work

- **An outside adopter is worth more than any of our measures.** The report
  found in an afternoon what months of dogfooding missed. Ask for one at every
  stage, and file what it finds as friction straight away.
- **"Don't flatten their model" joins "pals never act" as a rule.** Every reader
  and writer we add preserves the repository's own words, shapes and history.
  Normalising happens in silver, never in bronze.
