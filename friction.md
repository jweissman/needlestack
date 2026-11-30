# Friction log

Things that got in the way while using needlestack to develop itself. Temporary:
anything here moves into the register (docs/register.md) once the register can
hold it, with the F-number noted.

| f | when | what happened | moved to |
|---|---|---|---|
| F-1 | 2026-11-30 | `needle`/`hs` in a repo without a Needlefile/.haystack dies with a raw ENOENT; there is no `init` | NS-5 |
| F-2 | 2026-11-30 | needlestack is not a git repository, so every receipt's revision is "worktree" and agent workspaces cannot be git worktrees | NS-6 |
| F-3 | 2026-11-30 | `hs register add` cannot add to an empty table ("no register table in section"): insertRow located tables by their rows | NS-7 (closed) |
| F-4 | 2026-11-30 | (my tooling, not needlestack) an edit script truncated store.ts; rebuilt from the session copy. Without git there was no `git checkout` to recover — another reason for NS-6 | NS-6 |
| F-5 | 2026-11-30 | from here on, friction goes straight into docs/register.md as kind=friction | — |
