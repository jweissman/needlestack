# Needlestack atlas

The feature map. `hs atlas` rolls the register onto it; `hs lint` checks that
every register capability is placed here. Aspects (##) and sections (###) can
nest further (####); a capability is a list line naming its id in backticks.

## I. Haystack — the repository appliance, useful without needle

### A. Register
- `register` The Markdown register — parse, edit, lint, history

### B. Checks and measures
- `haystack` Capabilities, pins, ratchets, metrics, cache, stats, atlas, punchlist
  - pin: atlas pins are checked quasi-statically → packages/haystack/src/pins.test.ts › pins > quasi-static check: file exists, test declared and enabled (NS-20)
- `ci` The CI gate — the same verify locally and in CI, with a PR comment

### C. Landing
- `landing` Batch, bisect and land changes as a repository-defined procedure

## II. Needle — the project front door

### A. Orientation
#### 1. Views
- `orient` Orientation in the terminal
- `page` The project page served by needle serve
- `report` Reports and briefs over a window
#### 2. Observation
- `observe` Provider observers — GitHub PRs, checks and reviews with freshness
- `sessions` Who is working now — agent jobs, MCP and hs sessions

### B. Coordination
- `plan` Initiatives, next best, steering
- `store` Durable jobs, receipts, messages and schedules
- `cli` The needle and hs command lines

### C. Agents
- `agents` Dispatch, the actor, workspaces, patches and review

## III. Platform

### A. Runtime
- `runner` The runner protocol and its transports
- `repo` Repository setup — git, layout, install

### B. Trust
- `security` Authority, sandboxing and credentials

### C. Proof
- `e2e` End-to-end tests over the real executables

### D. Pals and the postbox
- `pals` Named pals that wake, read and post — names and faces shared with needle's agents
- `postbox` The local shelf and forum (RFC 0001)
