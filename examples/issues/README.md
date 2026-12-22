# A backlog that lives in GitHub issues

For a team whose issues are filed, discussed and closed on GitHub, and who want hs's reads and gates over them. Copy `.haystack` and `scripts/` into your
repository. It needs `gh`, signed in.

```sh
hs verify                                  # asks GitHub, checks the answer, accepts it
hs register --where "pri <= P1"            # reads what was accepted: no network, any number of times
hs register set GH-12 --state closed       # refused, with the `gh issue close 12 …` that does it
```

- **GitHub is the authority.** hs keeps the last accepted answer and says when it is more than ten minutes old (`cache_ttl`). `hs verify` asks again.
- **When GitHub cannot be reached** the provider fails, `hs verify` says so, and reads go on showing what was last accepted. An unreachable tracker is never
  read as an empty one.
- **hs writes nothing to GitHub.** Its changes are files, previewed and written whole; an issue is neither. The adapter answers with the `gh` command, and
  you run it.
- **Labels carry what a title does not**: `bug`, `P0` to `P3`, `area: NAME`, `blocked`. Change the few lines in `scripts/issues-provider.ts` to your own.
