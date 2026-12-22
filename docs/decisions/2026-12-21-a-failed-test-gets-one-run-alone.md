# A failed test file gets one run alone, in a landing

Status: decided 2026-12-21 (NS-656). Extends NS-623 (a gate whose every test timed out ran on a stalled machine).

## What was wrong

A landing's gate runs the whole suite on a machine that other lanes are using. A test about time can fail there for
nothing the batch did, and the landing then blames the batch, bisects it, and takes the time of several more gates.

## Decided

1. **A landing runs each failed file once by itself.** If they all pass, the requirement holds, and each such test is recorded
   in the receipt as a flake, with the machine's load. It is printed, and `hs facts report landing-flakes` counts it.
2. **The bar is narrow.** The failure stands if the batch changed the test file, more than three files failed, a file
   fails alone, or the run did not name every failure.
3. **Only a landing excuses.** `hs verify`, `hs gate` and CI report what happened. CI on trunk runs the whole suite after every
   push, so what this lets through is seen there.
4. **A repository opts in** by naming the task that runs one file (`[support.test] alone`). Doing so, or changing that
   task, is a change to the landing gate and needs `--accept-config`.

## What it gives up

A batch can break another file's test in a way that shows only beside the rest of the suite (shared state in one
process, a port, a lock). That test passes alone, so the batch lands, with the flake on screen and in the receipt. We take
that because the suite here runs each file in its own isolate, so such a break is rare, and a timing failure is not.

## What would change this

- CI on trunk fails on a test that a landing had just recorded as a flake: the excuse hid a real break. Two of those, and the
  excuse goes.
- One test appears in `landing-flakes` three times: that test is a defect and is filed as one.
