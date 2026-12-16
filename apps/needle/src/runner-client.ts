// Coordinator side of the runner protocol over stdio. The coordinator only ever
// sends `run` and `cancel` for named capabilities.

import { decodeLines, encode, type CoordinatorMessage, type Hello, type Receipt, type RunEvent } from "../../../packages/protocol/src/index.ts";
import { type RunnerConfig } from "./config.ts";

import { MOVED } from "./from-hs/commands.ts";

const HS_CLI = new URL("../../../apps/haystack/src/cli.ts", import.meta.url).pathname;
const FROM_HS_CLI = new URL("./from-hs/cli.ts", import.meta.url).pathname;

/** `hs ...` resolves to this monorepo's Haystack (or to from-hs, for a command that left it); anything else is taken as given. */
export function runnerArgv(root: string, config: RunnerConfig | undefined): string[] {
  const command = config?.command ?? "hs serve --stdio";
  const words = command.split(/\s+/).filter(Boolean);
  if (words[0] === "hs") return [process.execPath, MOVED.some((c) => c.name === words[1]) ? FROM_HS_CLI : HS_CLI, "--root", root, ...words.slice(1)];
  return words;
}

export interface Runner {
  hello: Hello;
  run(req: Omit<Extract<CoordinatorMessage, { type: "run" }>, "type">, onEvent?: (e: RunEvent) => void): Promise<Receipt>;
  cancel(run: string): void;
  close(): Promise<void>;
}

export async function connectStdio(root: string, config: RunnerConfig | undefined): Promise<Runner> {
  if (config && config.kind !== "local") throw new Error(`${config.kind} runners are not implemented yet`);
  const proc = Bun.spawn(runnerArgv(root, config), {
    cwd: root,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, HAYSTACK_TELEMETRY: "off" },
  });
  const pending = new Map<string, { resolve: (r: Receipt) => void; onEvent?: (e: RunEvent) => void }>();
  const { promise: ready, resolve: hello, reject: failed } = Promise.withResolvers<Hello>();
  ready.catch(() => {}); // a runner that exits after hello is reported through pending receipts
  const stderr = new Response(proc.stderr).text();

  (async () => {
    for await (const raw of decodeLines(proc.stdout)) {
      const m = raw as { type: string; run?: string };
      if (m.type === "hello") hello(m as Hello);
      else if (m.type === "event") pending.get(m.run!)?.onEvent?.(m as RunEvent);
      else if (m.type === "receipt") {
        pending.get(m.run!)?.resolve(m as Receipt);
        pending.delete(m.run!);
      }
    }
    const err = new Error(`runner exited: ${(await stderr).trim() || `code ${await proc.exited}`}`);
    failed(err);
    for (const [run, p] of pending)
      p.resolve({
        type: "receipt",
        run,
        status: "error",
        capability: { name: "unknown", version: "unknown", source: "runner" },
        revision: "unknown",
        runner: "unknown",
        started_at: new Date().toISOString(),
        finished_at: new Date().toISOString(),
        outputs: { reason: err.message },
      });
  })();

  const timer = setTimeout(() => {
    failed(new Error("runner did not say hello within 10s"));
    proc.kill();
  }, 10_000);
  const h = await ready.finally(() => clearTimeout(timer));

  return {
    hello: h,
    run(req, onEvent) {
      return new Promise((resolve) => {
        pending.set(req.run, { resolve, onEvent });
        proc.stdin.write(encode({ type: "run", ...req }));
        proc.stdin.flush();
      });
    },
    cancel(run) {
      proc.stdin.write(encode({ type: "cancel", run }));
      proc.stdin.flush();
    },
    async close() {
      await proc.stdin.end();
      await proc.exited;
    },
  };
}
