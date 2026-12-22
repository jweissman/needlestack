# The warehouse: what happened here

`hs facts` keeps this clone's history in one SQLite file, so it can be counted and joined. The logs, git and the mirror
of GitHub are the source; the file is a copy, brought up to date each time you ask and safe to delete
([decision](../decisions/2026-12-21-a-warehouse-of-facts.md)). Everyday commands (`hs`, `next`, `register`, `stats`)
never open it.

```sh
hs facts                                            # the tables, their columns, and the days they cover
hs facts refresh github nightly.yml --event schedule --runs 14
hs facts report                                     # the named questions
hs facts report failing-specs workflow=nightly.yml times=3 seconds=5
hs facts query 'select name, count(*) n from ci_job where conclusion = $c group by name' c=failure
```

## What GitHub said

Only `hs facts refresh github` calls the network. It needs `GITHUB_TOKEN` or `GH_TOKEN`, and it records completed runs that
are not here yet: their jobs, the steps that failed, and the JUnit reports in artifacts named like `junit…`, `test-results…`
or `test-report…`. GitHub deletes artifacts after some days, so what was recorded is kept under `<git dir>/haystack/mirror`.

An answer about CI ends with what it cannot see: runs that kept no test results, and runs that failed though every
published test passed. To see into those, have the failing job upload its report.

## Your own questions

```toml
[report.slow-landings]
description = "landings whose gate took over $minutes minutes"
sql = "select key, at, round(gate_ms / 60000, 1) minutes from landing where gate_ms > $minutes * 60000 order by at desc"
params = { minutes = 6 }
```

A question is one `SELECT`, asked read-only, and every `$name` in it needs a value. Agents, through MCP, can run named
reports but not write a query or refresh the mirror.
