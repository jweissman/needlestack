// Every hs command, in one registry (NS-295): the CLI dispatches through it, help is generated from it, and the
// steward and the warden name only what it holds. The registry is the directory (NS-382): each command is one file
// under commands/<group>/, and index.gen.ts (bun scripts/gen-commands.ts) imports them all.

import { ALL } from "./index.gen.ts";
import { ordered, registry } from "./registry.ts";

export const COMMANDS = registry(ordered(ALL));
