// Every hs command, in one registry (NS-295): the CLI dispatches through it, help is generated from it, and the
// steward and the warden name only what it holds. The registry is the directory (NS-382): each command is one file
// under commands/<group>/, and index.gen.ts (bun scripts/gen-commands.ts) holds what each says of itself; its code is loaded when it runs (NS-955).

import { ALL } from "./index.gen.ts";
import { ordered, registry } from "./registry.ts";
import { setBuiltinWords } from "../aliases.ts";

export const COMMANDS = registry(ordered(ALL));

// The words hs itself answers to: what a repository alias may not take and may point at (NS-327), and what a support task or script may not shadow (NS-328).
setBuiltinWords([...COMMANDS.all.flatMap((c) => [c.name, ...(c.aliases ?? [])]), "help", "version", "status"]);
