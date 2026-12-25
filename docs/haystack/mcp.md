# hs for your agent (MCP)

`hs mcp` is an [MCP](https://modelcontextprotocol.io) server over stdio. An agent connected to it can ask what to do
next, get the brief on an item, see what the feature map promises and run your tasks by name. It gets the same answers
you get from `hs`, not a shell.

## Set it up

In your repository:

```sh
hs mcp setup            # shows the file it would write
hs mcp setup --apply    # writes .mcp.json
hs mcp check            # starts the server as the file says and calls one tool
```

The file is small, has no paths of yours in it, and can be committed:

```json
{ "mcpServers": { "haystack": { "command": "hs", "args": ["mcp", "--grant", "read"] } } }
```

Other servers and keys already in it are kept, with the file's indent. The client finds `hs` on its own PATH, which for
an app started outside a terminal may not be yours.

| Client | What `hs mcp setup --client NAME` does |
| --- | --- |
| `claude` (the default) | `.mcp.json`. Claude Code asks you once to approve a project's server |
| `vscode` | the same `.mcp.json`, which VS Code's Copilot reads |
| `cursor` | `.cursor/mcp.json` |
| `codex`, `claude-desktop` | prints what to paste into the file in your home folder; writes nothing |

**Restart or reconnect the client after any change.** In Claude Code that is `/mcp`.

## What it may do

`--grant` says, and is fixed when the server starts. The default is `read`.

| Grant | An agent can | It cannot |
| --- | --- | --- |
| `read` | see the register, feature map, plan and reports; run tasks declared to only read, which may include your tests | edit the register, queue a landing or write a note. The declaration is trusted, not sandboxed |
| `register` | add an item and set its state, in the register's files | commit or push |
| `landing` | put branches in the landing queue | land them, or approve a change to the gates |
| `note` | append one raw note for a person to triage | anything else |

To widen it: `hs mcp setup --grant read,note`, then the same with `--apply`. Without `--grant`, setup leaves the grants
a file already has.

## The main tools

The examples are arguments on [examples/orchard](../../examples/orchard). Lists are cut short unless `full: true`.

| Tool | For | Example |
| --- | --- | --- |
| `next` | what to do next, and why | `{}` |
| `context` | the brief on an item, a path or some words | `{"args": ["OR-2"]}` |
| `register_list` | items, filtered | `{"state": "open", "pri": "P1"}` |
| `register_show` | one item and where it is written | `{"id": "OR-2"}` |
| `check` | whether what the feature map promises is true; runs your tests | `{"about": "OR-2"}` |
| `capabilities` | what can be run here by name | `{}` |
| `run_capability` | run one of those | `{"name": "verify"}` |
| `note` (grant `note`) | write down a complaint | `{"text": "setup asked twice"}` |

The other commands that only read (`atlas`, `readiness`, `landing`, `sprint` and more) are tools too; the client lists
them.

## When it does not work

`hs mcp check` says which: no file, `hs` not on PATH, an unknown grant, a server that stops (with its last lines) or no
answer in time (`--within SECONDS` waits longer). It exits 0 only when a tool answered. It runs the command the file
names, so read a file you did not write before checking it.

## Take it out

Delete the `haystack` entry from the file (or the file, if nothing else is in it) and reconnect. hs keeps nothing else
for it.
