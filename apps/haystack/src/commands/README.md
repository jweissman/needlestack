# Adding an hs command (NS-382)

The registry is the directory: each command is one file, `commands/<group>/<name>.ts`, where `<group>` is one of
`core`, `workflow`, `people`, `agents`, `plumbing` (see `GROUPS` in `registry.ts`).

1. Create `commands/<group>/<name>.ts`. It exports `command: Command` with its words (`name`, `aliases`), `group`,
   `mode`, `summary`, `usage` (its lines in `hs help all`), what it `reads`, and `run`. The handler lives in the same
   file; import heavy modules inside it (`await import(...)`) so startup stays fast. Optional `order` places it
   among its group's commands in help; without one it sorts after them, by name. A file whose name starts with `_`
   is shared code, not a command (for example `core/_pinlike.ts`).
2. Run `bun scripts/gen-commands.ts`. It rewrites `commands/index.gen.ts`, one static import per file.
3. That is all: help, `hs help NAME`, dispatch, the steward's and the warden's checks read the registry.
   `registry.test.ts` fails when the index is stale (it says to run the generator) and when a file is not registered.

Why a generated index rather than scanning the directory when hs starts: the compiled binary (`bun build --compile`,
`scripts/build-hs.ts`) has no directory to scan, and Bun has no build-time glob import. A static import list is
what the bundler can follow.

The MCP tools (`mcp.ts`) are a fixed surface of their own, not derived from the commands; `hs mcp` is one command
like the rest.
