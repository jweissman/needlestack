# Verify is one gate

_Decided 2026-12-09 by the director under the owner's standing instruction to settle design questions by judgement.
It answers NS-395 and frames NS-398. Source: [a formal model of haystack](../design/2026-12-09-a-formal-model-of-haystack.md), finding 6._

## The problem

"Verify" means two different things today:

- `hs verify` runs `[gate.verify]` when a repository configures one, and its verdicts are named after the gate's
  requirements (`lint`, `pins`, …).
- The kernel's `verify` op ([kernel.ts](../../apps/haystack/src/kernel.ts)) always runs the built-in check list. Its
  verdicts have different names (`register`, `pins`, …).

So an agent asking through the kernel and a person at the terminal can get different answers, and neither is wrong.
The behaviour spec (NS-384) cannot specify an operation with two meanings. hsr cannot match one without contradicting
the other.

## The decision

1. **Verify is the verify gate, everywhere.** There is one function: from the config to a gate definition. When
   `[gate.verify]` is configured, that is the definition. When it is not, the built-in checks are written as a
   default gate definition (`requires = ["register", "pins", "ratchets", "boundaries"]` or whatever they are today), not as a
   separate code path. `hs verify`, the kernel op, receipts, CI and hsr all call that function, and verdicts are named
   by requirement.
2. **Speed is a mode, not a different program.** The kernel's `verify` op takes `run` (default false for the
   kernel, because agents need the cheap answer). With `run: false` it judges the same requirements, but a requirement
   whose observation needs a command (`repo:test`) is not run. It is judged from the latest recorded observation at
   this revision and inputs, or it is `unknown` and names the command that would observe it. It is never dropped or
   replaced by a cheaper rule. **`--pure` is not this mode.** `--pure` means "read and write no local state"
   ([state.ts](../../apps/haystack/src/state.ts)): CI runs `hs verify --pure` (hs init writes it, and shadow proposes
   `repo:` requirements for it), and there it must run every command. `hs verify`, pure or not, always observes.
3. **Unknown is not passing.** A judge-only verify whose gate has unobserved requirements exits as `unknown`, as the
   formal model requires. A repository that wants a cheap gate that passes declares a cheap `[gate.verify]`.

## Why this, not the alternatives

- *Kernel keeps the built-in list:* it is cheaper to build, but it leaves two meanings and blocks the spec. Rejected.
- *The kernel always runs the full configured gate:* there is one meaning, but a gold query could then take 74 seconds
  (this repository's tests). Rejected: agents need the cheap answer, and part 2 gives them one that is honest.
- *A new name for the cheap one (`check`, `status`):* this splits the vocabulary again. Rejected.

## What follows

- **NS-395:** one resolver from config to the verify gate. The kernel op and `hs verify` both use it, and the verdicts carry
  requirement names. With `run: false` (the kernel's default), unobserved requirements are `unknown`, and each names the command that would observe it.
- **NS-398:** it builds on this. Judging (sources plus observations to verdicts) becomes a pure function. Part 2 is its
  first use.
- **NS-384** is unblocked. The spec's verify is "judge the verify gate".
