# Item-ID leases

Two branches that each file an item take the same next id, and the collision shows only when they meet. A **lease**
gives a lane a range of ids of its own. `hs register add` in that lane takes from the range, and `hs land` checks
what a lane added against every lease. Design: [ways of working §5](../design/2026-12-09-ways-of-working.md).
NS-423's lock covers concurrent writes in one checkout; a lease is the cross-branch half. Without leases nothing
changes.

```sh
hs lease ids --lane NS-12                 # dry run: would lease NS-7850..NS-7899 to NS-12
hs lease ids --lane NS-12 --count 20 --apply
hs lease list                             # each lease, how many of its ids are used, live or released
```

- **Where.** `<git common dir>/haystack/id-leases.ndjson`: append-only, written under the lock, never committed.
  A lease is `{lane, prefix, from, to, at}`; a release is `{lane, release: true, at}`.
- **The range.** Starts above the highest id of that prefix in the register sources on any local branch
  (`git grep` over `refs/heads/*`) and above every range ever leased, rounded up to a multiple of `--count`
  (default 50). Ranges never overlap. The prefix is `--prefix`, else the register's most common one.
- **`hs register add`.** In a lane that holds a live lease in the register's main prefix, with no `--id`, the id is
  one past the highest used in the range. A used-up range is an error that says to lease more. Elsewhere the id is
  chosen as before. A lane knows itself by its path in `lanes.json`; an isolated clone records its lane and the main
  checkout in its own git config (`haystack.lane`, `haystack.parent`) so it reaches the shared file. A register
  adapter files by its own rules and ignores leases.
- **`hs land`.** For each change, the ids it added to the register sources against the leases:
  - an id inside **another** lane's live lease: the landing is refused, status `lease-refused`, nothing stacked or
    gated, the offending ids listed (receipt `leaseRefusals`). This is a new status rather than `config-refused`,
    because that one means "a person approves with `--accept-config`", and nothing here is a person's to accept:
    renumber the item or release the lease.
  - an id outside the lane's **own** lease, while it holds one: a warning (`leaseWarnings`), landing goes on.
  - a lane with no lease, and ids in no lease: nothing.
- **Release.** `hs lane rm` appends a release record. Unused ids go back to the pool only in the sense that the next
  lease is computed from what exists; every range ever leased still counts, so an id a lane used is never issued
  again.
