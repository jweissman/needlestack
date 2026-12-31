# Kyrie's long runs, dealt the dearest spec first

31 December 2026 (NS-1066). Sent as their pull request 109, on their main at 932ba9fcf4, after 107 was landed: [kyrie-dealt-shares.patch](kyrie-dealt-shares.patch). One pull request of ours is open there at a time.

Their "On demand" workflow is what they wait for longest: 40 runs in the nine hours looked at, and the whole suite or the browser specs in ten or so of them. Such a run ends when its longest share does.

| Longest share, minutes | As it was | Dealt | Best a share could do |
| --- | ---: | ---: | --- |
| The suite, 16 shares, 3 runs | 23.6 | 17.5 | |
| The browser specs, 6 shares, 8 runs | 32.4 | 22.9 | 13.4, the one spec `spectrum-hour` |

**Why the shares were uneven.** The suite's are split by `bun test --shard --timings`, and bun 1.4.3 gives each share *neighbours by name*, cut where the times add up: dear neighbours stay together.
The browser's are split by turns, without times: 47 of the 114 had one, some of them read from jobs that skip them.

**What the patch does.** `scripts/test-lane.ts LANE --shard=k/n` prints one share, dealt by their own `SmallLane.dealt`; both jobs ask for it. The browser jobs keep their reports, and
`scripts/timings-from-ci.ts` writes those times to a file of their own, `test/timings-browser.json`.

## What to know before it is sent

- Nothing of it has run in GitHub Actions. The minutes are reckoned: each spec's measured time, laid out anew. The same reckoning of the suite's old shares came within 3 % of the clock in 13 of
  16, and 13 to 17 % under it in shares 1 and 6; so the suite's 17.5 may be some two minutes more.
- The browser times kept are the middle of the runs they are scored on. Kept from one run and scored on the others, with a plainer dealer, it was 23.4.
- The browser's gain depends on luck as it stands: by turns over today's list of files, the same runs would have taken 27.5. One spec more or less deals them all anew.
- Browser times are **not** in `test/timings.json`, so their ratchet `suite.minutes` does not count them. It did not before either, but for 47 of them. Whether it should is their lead's to say.
- Fresh times alone (`timings-from-ci.ts RUN --all`) were tried first and gain next to nothing with bun's split: 19.5 to 19.0.
- Eight specs of `test/small` fail in our clone, with the patch and without it.
