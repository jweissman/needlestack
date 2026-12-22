# How hs is used in Kyrie, and what would make its inner loop faster

An audit at Kyrie 12e5bf90f, on a scratch copy; times are from a Mac unless marked. Kyrie's own notes give times about five
times longer on the builder's WSL machine (its haystack check 1.2 s against 0.22 s, `test:small` 242 s against 53 s).

## What is there

- One informational CI job (`haystack-shadow`) runs hs 0.3.10 beside Kyrie's own gate. Nothing in `check:fast`, `test:small`,
  the landing scripts or the builders' instructions calls hs. "Haystack" in Kyrie's documents is its own `scripts/haystack.ts`.
- Kyrie's provider gives hs items, pins and capabilities. It gives no ratchets.

## What the register, pins and ratchets cost

| Check | Where | Time |
| --- | --- | --- |
| Register, pins, census | `bun run haystack`, in `check:fast` | 0.22 s |
| Ratchet values hold | specs in `test:small`; `bun run haystack` checks only that the files parse, though STATUS.md says it holds them | with the register's own specs, 50 files: 9.4 s in one worker |
| Ratchets measured again | `ratchets.ts update`, on each `rebase-register.sh`; `gate.sh` rebases twice | 6.1 s each; the largest are kyr-modern 1.8 s and speech 1.5 s |

By the same ratio `ratchets.ts update` would be about 30 s on the builder's machine. That is an estimate, not a measurement.

## What a lookup changes

`hs proofs` already answers for the 50 specs that hold these three: 45 can be looked up, in 0.34 s once NS-667 lands. The other five
write a file they read or start a process. Over Kyrie's last 60 commits, each alone, the specs whose reads changed cost a
median of 3.9 s of 29.6 s of isolated spec time (p75 18.0 s). 13 commits touch what Kyrie's preload loads or reads for every
spec, and need all of them.

The lead's hunch about uniform queries was tested the same day: see the last section of the decision.

## In order

1. **Kyrie calls `hs proofs` for these specs** and its builders see what must run before they run it (Kyrie's change).
2. **A lighter test preload in Kyrie:** 1,486 files are read for every spec. Most specs that count things do not need the engine.
3. **`ratchets.ts update` measures only what moved** (Kyrie's change; hs can say which specs' reads changed). At the least, `gate.sh`
   need not measure twice when main has not moved between its two rebases.
4. **Specs run only when due** (hs): opt-in, for a person's inner loop and never for CI or a landing, after predictions over real
   commits have stayed right.
