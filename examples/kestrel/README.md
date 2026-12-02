# kestrel

A small repository that has never heard of needlestack. It has its own
conventions, which `hs` must read as they are:

- bugs in `doc/bugs.md`, one table per area, `Status` as `open (date)`,
  `fixed (date)` or `wontfix`, a `Source` column and people's names as owners;
- one door for everyday work, `script/support test|check|land|merge|batch|release`;
- held numbers in `test/perf-baseline.json`;
- CI that runs `script/support check`.

The end-to-end test `e2e/adopt.e2e.test.ts` copies it into a fresh git
repository and walks the adoption journey in [docs/adopt.md](../../docs/adopt.md).
