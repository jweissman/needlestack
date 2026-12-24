# Command audit: fewer, deeper, obvious (2026-12-11)

Status: accepted (ruling, 2026-12-23): done, in S-10 to S-31: moves, families, one frame (docs/decisions/2026-12-22-questions-and-commands.md). Owner's prompt (2026-12-11): "why does `hs repo` do nothing? … are these the right commands, do they
work, what's missing, what can be coalesced, removed, or moved beneath the porcelain layer?"

## What there is

71 commands. Every reading or planning command was run with no arguments on `examples/orchard`, timed (`bun bin/hs`,
2026-12-11, at 7d71dcd).

- **Time.** 57 to 290 ms. The floor, 57 ms, is Bun starting and loading hs. `attention` (286), `doctor` (230), `verify`
  (192), and `stats` (180) are the slowest. See the perf initiative: a native front door and a git cache.
- **Bare commands that refuse.** `pin`, `ratchet`, `trend`, `validate`, `adopt`, `provider`, `explain`, `support`, and
  `mission` exit 2 with "that is not a use of X". A bare command should show its overview. For example, `hs support` would list the
  tasks and `hs pin` would list the pins.
- **Silent.** `agents` prints nothing and exits 0. `profile` prints one word.
- **`hs repo`** is "no command or support task". Yet `repo:test`, `repo:check`, and `repo:parity` are its tasks.
- **Overlap.** Six commands say "where things stand": `stats`, `news`, `attention`, `health`, `doctor` (which prints the
  health meter first), and `fleet`. Nine commands show the register: `register`, `kanban`, `punchlist`, `streams`,
  `epics`, `initiatives`, `tidy`, `nominations`, and `burnzone`. Three commands show numbers: `measure`, `trend`, and `baselines`.
- **Frozen territory in plain sight.** `agent`, `work`, `warden`, `cold`, `evolve`, `listen`, `steward`, `intake`,
  `wake`, `publish`, and `nominations` serve agents and pals. Those are frozen (docs/decisions/2026-12-09-haystack-alone.md).
  `guru --sketch` and `doctor`'s question use models.

## Proposal

### 1. A porcelain of about twelve, and `hs` alone is status

`hs` with nothing prints the status summary: what `hs stats` prints now, the git-status move. Then it prints one line naming
the commands below. `hs help` lists every command by area.

| | |
| --- | --- |
| `hs` / `hs stats [SECTION]` | where things stand; sections in depth |
| `hs init` | what hs found here; `--apply` keeps it |
| `hs verify` | the first gate; one line when it holds |
| `hs next` | at most four next steps, each with a different intent (fix, ship, decide, learn); `--json` for agents |
| `hs register` | the work: list, show, add, set; `--board`, `--punchlist`, `--epics` take in kanban, punchlist, epics |
| `hs atlas` | the feature map and its pins |
| `hs repo` | the code (new, below) |
| `hs lane` / `hs land` | work in flight, and landing it (`hs landing` is the queue that runs landings) |
| `hs sprint` / `hs mission` | the plan: the sprint's streams, the mission's readiness |
| `hs release` | the release ceremony (new, below) |

### 2. `hs repo`: the code, as deep as the register

- **`hs repo`**, the portrait. It shows size and churn, tests to source, the largest files, and hotspots (today's `recon`).
  It shows domains with their risk (`domains`), boundary health in one line (`boundaries`), and trunk against
  origin: ahead, behind, unpushed, CI at HEAD.
- **`hs repo TASK`** runs a `repo:` support task (`hs repo test` is `repo:test`). **`hs repo tasks`** lists them, which
  `hs support list` does now.
- **`hs repo push`** publishes trunk: the declared `[land] publish`, the same one the landing runner uses.
- **`hs repo boundaries` / `hs repo domains`** give depth, as sections of the portrait.

### 3. `hs release`: the ceremony, with notes worth reading

- **`hs release`** shows what the next release would hold. Items are grouped by kind: features, fixes, friction, with
  the register's words. It also names the version the semantics give: a sprint is a patch, and a mission's close is
  a minor. It checks every precondition release.yml will check (CI green at the commit, a newer version, an untaken tag, the release gate).
- **`hs release --apply`** dispatches the release workflow. **`hs release status`** shows the last run and its tag.
- The CHANGELOG notes become those grouped notes. Today they are the summary, then the items, then the commits.

### 4. Coalesce

- **Status:** `news`, `attention`, `health`, and `doctor` become sections of `hs stats`. Some sections already exist, and
  `hs stats health` and `hs stats attention` would be new. Each old name stays as a hidden alias for one release.
- **Register views:** `kanban`, `punchlist`, `streams`, `epics`, `tidy`, and `burnzone` become views of `hs register`.
  `initiatives` and `nominations` go to `hs sprint`.
- **Numbers:** `trend NAME` becomes `hs ratchet NAME --trend`, and `baselines` becomes `hs ratchets --baselines`.
  `measure` stays as plumbing.
- **Adoption:** `shadow`, `provider`, and `offboard` become `hs adopt shadow|provider|offboard`.

### 5. Below the porcelain

- **Plumbing** (`hs help plumbing`; `--json` contracts): `run`, `kernel`, `mcp`, `serve`, `capabilities`, `explain`,
  `profile`, `state`, `support`, `lease`, and `measure`.
- **Frozen** (hidden from help and still runnable by name): the agents and pals commands listed above. `tutor`,
  `guru`, `handoffs`, and `fleet` wait for the fleet layer.

### 6. Hold it with a gate

An inventory test runs every non-hidden reading command bare on each example repository. Each command must:

- exit 0, or with a code its help documents;
- never print "that is not a use of";
- stay within a time budget, kept by a ratchet per command (the perf initiative's measure);
- keep `--json` contracts unchanged.

The audit then becomes a check that hs runs on itself.

## Order

1. Bare commands show an overview, and the inventory test lands. These are small and make every later step visible.
2. `hs repo`, `hs release`, and `hs next`.
3. The coalescing, with aliases for one release.
4. The help reorder: porcelain first, then areas, with frozen commands hidden.

## Open

- Does `hs` alone print the status, or the help? The proposal is status. This is the git habit, and the help is one
  word away. — ruled 2026-12-24: the status, as proposed and as built: bare hs prints hs stats, with a line of commands under it
- Should `hs repo push` exist at all, or is publishing only the landing runner's job? The proposal keeps both: the runner
  uses it, and a person sometimes needs it alone. — ruled 2026-12-24: keep it: a dry run unless --apply, one git push and nothing else. The landing runner publishes with a push of its own, tied to the exact change it gated; this one is for a person
