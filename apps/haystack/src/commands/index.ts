// Every hs command, in one registry (NS-295): the CLI dispatches through it, help is generated from it, and the
// steward and the warden name only what it holds.

import { AGENTS } from "./agents.ts";
import { CORE } from "./core.ts";
import { PEOPLE } from "./people.ts";
import { PLUMBING } from "./plumbing.ts";
import { registry } from "./registry.ts";
import { WORKFLOW } from "./workflow.ts";

export const COMMANDS = registry([...CORE, ...WORKFLOW, ...PEOPLE, ...AGENTS, ...PLUMBING]);
