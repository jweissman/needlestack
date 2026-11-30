# Needlestack register

Needlestack's own backlog, managed with `hs register` and observed by `needle`.
Edit by hand or with `hs register add|set ... --apply`.

## Defects

| id | what | kind | state | pri | capability |
|---|---|---|---|---|---|
| NS-5 | needle and hs die with raw ENOENT outside a configured repo; no init (F-1) | friction | closed | P1 | cli |
| NS-6 | needlestack is not under git: revisions read 'worktree' and agent workspaces cannot be worktrees (F-2) | friction | open | P1 | repo |
| NS-7 | register add failed on an empty table (F-3) | defect | closed | P2 | register |
| NS-8 | run_capability returns only an output tail: repo:test reports 5 skipped tests but no tool can show which tests were skipped or why | friction | open | P2 | haystack |
| NS-9 | No way to see what changed between receipts: repo:check went from 30 to 33 files (job 3 to job 6), both at 'worktree', with no diff or file list available (related: NS-6) | friction | open | P2 | observe |
| NS-10 | agent:claude allowlist is not a boundary: non-allowlisted Bash (git ls-files, cat, sed, heredoc append) ran under acceptEdits; needs OS sandboxing before untrusted goals | friction | open | P1 | security |
| NS-11 | needle dispatch/job --follow closed the store before following (missing await) | defect | closed | P2 | cli |
| NS-12 | MCP read tools (register_list, run_capability) create jobs that crowd orientation RECENT | friction | closed | P2 | orient |
| NS-15 | claude -p waits 3s for stdin when not given </dev/null (harness callers) | friction | open | P3 | agents |
| NS-16 | codex exec blocks MCP tool calls by its approval policy in non-interactive mode, so agent:codex never posted to the room; configure per-server approval, and route agent MCP over HTTP to needle serve with a job-scoped token | friction | open | P2 | agents |
| NS-17 | hs register set changes only state; correcting an item's text means hand-editing the Markdown | friction | open | P3 | register |

## Wanted

| id | what | kind | state | pri | capability |
|---|---|---|---|---|---|
| NS-1 | Socket runner transport with reconnect, resume and heartbeat | requirement | open | P2 | runner |
| NS-2 | Globally unique job ids so local and hosted coordinators reconcile | requirement | open | P2 | store |
| NS-3 | Capability resolution beyond repository-local (profile, organization, default) | requirement | open | P3 | haystack |
| NS-4 | GitHub observer with freshness | requirement | open | P2 | observe |
| NS-13 | agent patches are cut against a snapshot; needle apply has no rebase or staleness check against the live tree | requirement | open | P2 | agents |
| NS-14 | project page: agent events, patch review and apply/cancel buttons | requirement | closed | P2 | page |
