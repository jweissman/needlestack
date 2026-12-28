// The one way a check runs a declared command (NS-482, NS-605): under the observation policy, so that a command that
// only reads cannot start one because a caller forgot to ask.

import type { Command } from "../../../packages/protocol/src/index.ts";
import { collector } from "./observation.ts";
import type { RunContext } from "./run-context.ts";
import { shell, type ShellResult } from "./shell.ts";

export const runCheck = (ctx: RunContext, what: string, command: Command, timeout?: number): Promise<ShellResult> =>
  collector(ctx, what, () => shell(command, ctx.root, {}, undefined, undefined, timeout));
