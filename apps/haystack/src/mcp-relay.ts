// A server that outlives its code (NS-312): old modules in memory and new files loaded beside them answer "Export named ... not found", or
// judge wrongly. So once what `hs mcp` was started from has changed, it answers no more itself: it starts a fresh `hs mcp` with the same
// grants as a child, held to the .haystack this one was started with, and relays. One level only: the child never starts another.

import { inputLines } from "./input-lines.ts";

export interface Message { id?: unknown; method?: string; params?: any }

export interface Restart {
  /** Starts this hs again as a server, with the same grants. */
  argv: string[];
  /** The digest of the .haystack the first server was started with. */
  held: string;
  /** What the running code was started from (self.ts builtFrom). */
  stamp: () => string;
}

async function start(how: Restart, from: string, init: unknown, write: (m: unknown) => unknown) {
  const p = Bun.spawn(how.argv, { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, HS_MCP_HELD: how.held } });
  let said = "";
  const drained = (async () => { for await (const c of p.stderr) said = (said + new TextDecoder().decode(c)).slice(-600); })();
  const lines = inputLines(p.stdout);
  const ask = async (msg: Message): Promise<any> => {
    try {
      p.stdin.write(`${JSON.stringify(msg)}\n`);
      await p.stdin.flush();
      for (let next = await lines.next(); !next.done; next = await lines.next()) {
        const m = JSON.parse(next.value) as Message;
        if (m.id === msg.id) return m;
        write(m); // its progress
      }
    } catch {}
    p.kill();
    await Promise.all([p.exited, drained]);
    throw new Error(said.trim() || `it exited with ${p.exitCode}`);
  };
  await ask({ jsonrpc: "2.0", id: "relay", method: "initialize", params: init } as Message);
  return { from, ask, alive: () => p.exitCode === null, stop: () => (p.stdin.end(), p.exited) };
}

/** `local` until the code changes, then the child. `rereadable`: may be asked again when the code changed while it was being answered. */
export function relaying(local: (m: Message) => Promise<unknown>, write: (m: unknown) => unknown, how: Restart, rereadable: (m: Message) => boolean) {
  const mine = how.stamp();
  let stale = false;
  let init: unknown;
  let child: Awaited<ReturnType<typeof start>> | undefined;
  const through = async (msg: Message, now: string): Promise<unknown> => {
    let started = false;
    try {
      if (!child?.alive() || child.from !== now) {
        await child?.stop();
        child = undefined;
        child = await start(how, now, init, write);
        write({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      }
      started = true;
      return await child.ask(msg);
    } catch (e) {
      child = undefined;
      const text = `hs's own code changed since this server started, and ${started ? "the new server stopped while answering (what it was doing may be half done)" : "the new server does not start"}; the next call tries again.\n${(e as Error).message}`;
      return msg.method === "tools/call" ? { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text }], isError: true } } : { jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: text } };
    }
  };
  const handle = async (msg: Message): Promise<unknown> => {
    if (msg.method === "initialize") init = msg.params;
    if (msg.id === undefined || !msg.method?.startsWith("tools/")) return local(msg);
    for (let again = false; ; again = true) {
      const now = how.stamp();
      stale ||= now !== mine;
      const answer = stale ? await through(msg, now) : await local(msg);
      if (again || !rereadable(msg) || how.stamp() === now) return answer;
    }
  };
  return { handle, close: async () => void (await child?.stop()) };
}
