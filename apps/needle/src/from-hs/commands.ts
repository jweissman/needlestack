// The commands that left hs with needle (docs/decisions/2026-12-16-agent-commands-leave-hs.md), and the entry that runs them.

import type { Command } from "../../../haystack/src/commands/registry.ts";
import { command as agent } from "./commands/agent.ts";
import { command as agents } from "./commands/agents.ts";
import { command as cold } from "./commands/cold.ts";
import { command as evolve } from "./commands/evolve.ts";
import { command as intake } from "./commands/intake.ts";
import { command as listen } from "./commands/listen.ts";
import { command as nominations } from "./commands/nominations.ts";
import { command as publish } from "./commands/publish.ts";
import { command as serve } from "./commands/serve.ts";
import { command as steward } from "./commands/steward.ts";
import { command as wake } from "./commands/wake.ts";
import { command as warden } from "./commands/warden.ts";
import { command as work } from "./commands/work.ts";

export const MOVED: Command[] = [agent, agents, cold, evolve, intake, listen, nominations, publish, serve, steward, wake, warden, work];
