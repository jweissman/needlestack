#!/usr/bin/env bun
// The commands that left hs, run by name: `bun apps/needle/src/from-hs/cli.ts [--root PATH] listen --needle URL`.
// hs refuses these words and says where they went; needle spawns this entry for the ones it drives (listen, wake, serve).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { findRoot } from "../../../../packages/protocol/src/index.ts";
import { ALL } from "../../../haystack/src/commands/index.gen.ts";
import { context, options } from "../../../haystack/src/commands/kit.ts";
import { booleanFlags, ordered, registry, unknownFlag, type Call } from "../../../haystack/src/commands/registry.ts";
import { loadHandlers } from "../../../haystack/src/handlers.ts";
import { MOVED } from "./commands.ts";

loadHandlers();
const commands = registry(ordered([...ALL, ...MOVED]));

async function main(argv: string[]): Promise<number> {
  let root = existsSync(join(findRoot(process.cwd(), ".haystack"), ".haystack")) ? findRoot(process.cwd(), ".haystack") : findRoot(process.cwd(), ".git");
  if (argv[0] === "--root") {
    root = argv[1] ?? root;
    argv = argv.slice(2);
  }
  const o = options(argv, booleanFlags(commands));
  const [subject = "", action, name] = o.words;
  const command = MOVED.find((c) => c.name === subject);
  if (!command) return console.error(`from-hs: ${subject || "(no command)"} is not one of: ${MOVED.map((c) => c.name).join(", ")}`), 2;
  const refused = unknownFlag(command, o);
  if (refused) return console.error(refused), 2;
  let ctx: ReturnType<typeof context> | undefined;
  const call: Call = { commands, root, o, json: o.flags.has("json"), subject, action, name, context: () => (ctx ??= context(root, o.flags.has("fresh"), o.flags.has("json"))) };
  return (await command.run(call)) ?? (console.error(`from-hs: that is not a use of ${command.name}`), 2);
}

process.exitCode = await main(process.argv.slice(2));
