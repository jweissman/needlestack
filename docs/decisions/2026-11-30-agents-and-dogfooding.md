# 2026-11-30: agents, MCP, and needlestack managing itself

_Status: decision record. Extends [the local outer loop](2026-11-30-local-outer-loop.md)._

## Needlestack is now a needlestack project

The repository root has its own `.haystack`, `Needlefile` and register
([docs/register.md](../register.md)). Its gates are `repo:test`, `repo:check`, the
Bun pin, and two ratchets (type errors may not rise; passing tests may not
fall). Friction found while using it goes into the register as `kind =
friction`; [friction.md](../../friction.md) holds what came before the register
could hold it.

On the first day, the register received:

- items filed by a person through `hs register add`;
- items filed by Claude Code driving needle through MCP only (NS-8, NS-9);
- three items fixed by agents dispatched through needle: NS-5 and NS-14 by
  Claude, NS-12 by Codex. Each patch was reviewed and applied with `needle apply`.

## The loop

```text
needle dispatch GOAL --agent claude      (or the page, or MCP dispatch_agent)
  → queued agent job in the store
  → hs listen (started by `needle serve --actor`) claims it over HTTP with the runner token
  → actor copies the repository to a temp dir with a throwaway git baseline
  → agent profile from .haystack runs there: argv only, goal on stdin
      the agent sees needle as an MCP server with a fixed grant (read, message)
  → events stream back; `needle`, `needle job N --follow` and the page show what it is doing
  → declared gates run in the copy; receipt carries patch, stat, gates, summary, cost
  → a person runs `needle patch N`, then `needle apply N` (refused if gates failed or the patch does not apply)
```

## Security posture

Same-user local processes are trusted. They could run these agents themselves.
What the design protects against:

| Risk | Control |
| --- | --- |
| A web page drives the local server (CSRF, DNS rebinding) | Bind 127.0.0.1; refuse foreign `Host`, foreign `Origin`, and non-JSON writes |
| Anyone claims agent work or forges receipts | Runner endpoints require `.needle/token` (0600) |
| A goal becomes a command | Agents start only from declared argv profiles; goals are stdin data |
| An agent edits the real repository | Agents work in a disposable copy; applying is a separate human command |
| An agent widens its own authority | Its MCP grant is fixed at spawn (`read,message` by default); `dispatch` and `register` are opt-in |
| A pilot or agent asks for more | Coordinator authority checks; `ask`, schedules and HTTP pilot jobs are read-only |
| Runaway agents | Profile timeout, `--max-budget-usd`, remote cancel |

**Not solved.** The Claude profile's `--allowedTools` is not a boundary
(NS-10). In practice, read-only Bash commands and in-directory writes ran even
though they were not on the allowlist. The workspace copy is the only thing keeping such
writes away from the repository, and nothing stops the agent's processes from
reading the rest of the disk or the network. Codex's `workspace-write`
sandbox does confine it at the OS level, which also blocked a test that binds a
port and blocked its MCP posts (NS-16). Before goals come from anyone other
than the machine's owner, agents need OS-level sandboxing (Codex sandbox,
Claude Code sandbox settings, or containers) and a job-scoped token for MCP
over HTTP rather than direct store access.

## Cloud, later

Nothing here requires a cloud service. `hs listen` already makes outbound
calls to a URL with a token: a hosted Space Needle is another URL, and a remote
runner is another `hs listen`. What is missing for that is NS-1 (socket transport and resume),
NS-2 (global ids), and per-runner credentials instead of one shared token.
