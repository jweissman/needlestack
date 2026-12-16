// Runner mode over stdio: advertise, accept named runs, stream events, finish
// with receipts. Quiescent until asked; there is no shell method.

import {
  PROTOCOL_VERSION,
  decodeLines,
  encode,
  type CoordinatorMessage,
  type Hello,
  type RunnerMessage,
} from "../../../../packages/protocol/src/index.ts";
import { advertise, catalog } from "../../../haystack/src/capabilities.ts";
import { execute, type RunContext } from "../../../haystack/src/execute.ts";
import { loadHandlers } from "../../../haystack/src/handlers.ts";

// Capabilities and gate rules above core register themselves before anything is dispatched (NS-308).
loadHandlers();

export async function serveStdio(ctx: RunContext, project: string): Promise<void> {
  const write = (m: RunnerMessage) => process.stdout.write(encode(m));
  const hello: Hello = {
    type: "hello",
    protocol: PROTOCOL_VERSION,
    runner: ctx.runner,
    project,
    revision: ctx.revision,
    capabilities: catalog(ctx.config).map(advertise),
    slots: 1,
  };
  write(hello);

  const running = new Map<string, AbortController>();
  let queue = Promise.resolve();
  for await (const raw of decodeLines(Bun.stdin.stream())) {
    const message = raw as CoordinatorMessage | { type: string };
    if (message.type === "run") {
      const req = message as Extract<CoordinatorMessage, { type: "run" }>;
      const abort = new AbortController();
      running.set(req.run, abort);
      // One slot: runs are serialized in arrival order.
      queue = queue.then(async () => {
        const receipt = await execute(ctx, { run: req.run, capability: req.capability, inputs: req.inputs }, write, abort.signal);
        running.delete(req.run);
        write(receipt);
      });
    } else if (message.type === "cancel") {
      running.get((message as { run: string }).run)?.abort();
    } else {
      process.stderr.write(`hs serve: ignoring ${JSON.stringify(message)}\n`);
    }
  }
  await queue;
}
