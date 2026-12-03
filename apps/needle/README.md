# Needle (`needle`)

**The operator.** Haystack knows a repository; needle acts on it:
- it puts coding agents to work on register items;
- it reviews and applies their patches;
- it runs schedules;
- it does all this across a fleet of repositories.

```sh
needle                          # orient: in flight, attention, plan, runners
needle next                     # the next best items, with reasons
needle dispatch --item NS-203   # an agent works one item in its own lane
needle patch 12 · needle apply 12
needle fleet                    # every repository: health, next work, posture, agents at work
needle fleet work --focus defects --dry-run
needle mcp --grant read,dispatch   # the same, for an operator agent
```

- **Each repository consents.** Its Needlefile posture decides what needle may
  do there: `observe` (the default), `recommend` or `dispatch`.
- **Agents work under the repository's own rules:**
  - its support tasks;
  - its gates;
  - its permissions;
  - a person's review.
- **Needle never widens what an agent may do,** and never dispatches an item a
  person owns.

See [docs/decisions/2026-12-03-each-tool-alone.md](../../docs/decisions/2026-12-03-each-tool-alone.md).
