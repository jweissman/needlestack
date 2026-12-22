# Proofs: what is already known to pass

`hs proofs run` runs spec files and records everything each one read. `hs proofs` then says, without running anything, which
specs and pins are proved at the files as they are now, and why each other one must run
([decision](../decisions/2026-12-21-a-warehouse-of-facts.md), point 6).

```sh
hs proofs run test/tokenizer.test.ts     # run it, record what it read
hs proofs run all                        # every spec a pin names
hs proofs                                # looked up: proved, failed, or must run and why
hs proofs test/tokenizer.test.ts         # the same for the ones you name
```

A spec is **proved** when its last run passed and everything it read is unchanged: the functions it ran, the files it read,
the directories it listed, the files it looked for that were not there, the lockfile, the bun and package settings, and bun
itself. Lanes of one clone share the record, so a spec proved in a lane is proved on the trunk that took the same files.

A module it loaded is compared function by function ([decision](../decisions/2026-12-22-due-by-function.md)). A change to a function
the spec never ran leaves it proved, and so does a comment, a type, or a new method nobody names yet. A change outside every
function concerns each spec that loaded the module. The reason names the function: `changed: src/shop.ts (static buy)`.

`hs proofs run` runs every spec it is given, and says which a lookup would have skipped and whether any of those failed.
`hs proofs` ends with the count so far.

`hs proofs due` runs only the specs that are not proved, and says how many it left out. It is for a person's inner loop: use
`hs proofs run`, or the suite, for a landing. It refuses in CI, and until this clone has ten full runs that would have
skipped something with none wrong in the last 30 days. One wrong lookup stops it again for 30 days.

If your quick suite already runs its files in shared processes (`bun test --no-isolate`), add `--shared`, and `--workers N` for how
many. It is faster, and each spec adds what it was seen to use to the record it has. A spec with no record is run isolated first.
Recording has a cost, so after a change that every spec is due for, one run takes longer than the plain suite would (on Kyrie,
90 s against 54 s). The runs after it are short again.

## What always runs

A spec that starts another process, uses the network, opens a database file, starts a worker, or reads a file that changed
during the run. `hs proofs` gives the reason for each. A file that a spec writes again with the same contents has not changed.

## What it cannot see

- **The environment and the clock.** A spec that depends on a variable other than `TZ`, `LANG`, `LC_ALL`, `NODE_ENV` or `CI`, or on
  today's date, can be called proved when it would now fail. The predictions are there to catch these.
- **Installed packages** are taken to be what the lockfile says. Editing `node_modules` by hand is seen only for files a spec loaded.
- **A tool's cache.** What is under `node_modules/.cache` is not counted, since a tool may drop it at any time. The sources it was made
  from are, when the spec reads them.
- **Work another spec already did.** In a `--shared` run a value kept by one spec can answer for the next, which then is not seen to
  run the function behind it. The isolated record it started from still counts.
- **Runs outside `hs proofs run`.** Only bun's tests are recorded, each file isolated, because in a shared worker one spec's
  cached read hides the next one's. A repository that shares workers day to day can still look its specs up here.
