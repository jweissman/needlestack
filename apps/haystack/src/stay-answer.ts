// The process that stays (NS-1076): it runs the hs that is there, whole, for one question after another, each in the place and with the environment and the
// output of whoever asked. It answers what only reads; what would write, or start one of the repository's own commands, it leaves to the one who asked.

import { chmodSync, existsSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { format } from "node:util";
import { COMMANDS } from "./commands/index.ts";
import { options } from "./commands/kit.ts";
import { booleanFlags } from "./commands/registry.ts";
import { ask, type Question, type Reply } from "./stay-ask.ts";
import { builtFrom } from "./self.ts";
import { isLeft, nextQuestion, RunItYourself, stay } from "./stays.ts";

/** It ends when nobody has asked for this long. */
const IDLE_MS = 30 * 60_000;

type Once = (argv: string[]) => Promise<number>;
type Reads = (argv: string[]) => boolean;

/** Flags with which a command that reads does something else as well: opens a page, waits, or asks another machine. */
const DOES_MORE = ["open", "watch", "refresh", "web", "serve", "live"];
/** What it may answer: a command whose whole work is to read and say. Any other word, a repository's own task among them, is the asker's to run. */
export const onlyReads: Reads = (argv) => {
  const said = argv[0] === "--root" ? argv.slice(2) : argv;
  // Parsed as cli.ts parses it: a flag that takes no value must not swallow the command after it. And `hs --update` is `hs update`, not bare hs (NS-1095).
  const o = options(said, booleanFlags(COMMANDS));
  if (said[0] === "--update" || DOES_MORE.some((f) => o.flags.has(f))) return false;
  const [word] = o.words;
  const c = word === undefined ? undefined : COMMANDS.find(word);
  return word === undefined || word === "status" || word === "help" ? true : !!c && !c.gone && (c.mode === "show" || c.mode === "plan");
};

const STREAMS = ["stdout", "stderr"] as const;
/** Runs `f` as if it were a process of its own: the asker's folder, environment and terminal, and what it prints kept. All is put back after it. */
async function inPlaceOf(q: Question, f: () => Promise<number>): Promise<Reply> {
  const said = { stdout: "", stderr: "" };
  const cwd = process.cwd();
  const env = { ...process.env };
  const say = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const were = STREAMS.map((s) => ({ write: process[s].write, isTTY: process[s].isTTY, columns: process[s].columns }));
  const swap = (to: Record<string, string | undefined>) => {
    for (const k of Object.keys(process.env)) if (!(k in to)) delete process.env[k];
    for (const [k, v] of Object.entries(to)) if (v !== undefined) process.env[k] = v;
  };
  try {
    process.chdir(q.cwd);
    swap(q.env);
    for (const s of STREAMS) {
      process[s].write = ((text: string | Uint8Array) => ((said[s] += typeof text === "string" ? text : new TextDecoder().decode(text)), true)) as typeof process.stdout.write;
      process[s].isTTY = s === "stdout" ? q.tty.out : q.tty.err;
      if (q.tty.columns) process[s].columns = q.tty.columns;
    }
    console.log = console.info = (...a: unknown[]) => void (said.stdout += `${format(...a)}\n`);
    console.error = console.warn = (...a: unknown[]) => void (said.stderr += `${format(...a)}\n`);
    const code = await f();
    return isLeft() ? { self: true } : { code, out: said.stdout, err: said.stderr };
  } catch (e) {
    if (isLeft() || e instanceof RunItYourself) return { self: true };
    throw e;
  } finally {
    Object.assign(console, say);
    STREAMS.forEach((s, i) => Object.assign(process[s], were[i]));
    swap(env);
    process.chdir(existsSync(cwd) ? cwd : "/");
  }
}

/** One question at a time, in the order they came: what a command keeps in this process while it runs is never seen by another. */
export function answerer(once: Once, reads: Reads): (q: Question) => Promise<Reply> {
  stay();
  let last: Promise<unknown> = Promise.resolve();
  return (q) => {
    const mine = last.then(async (): Promise<Reply> => {
      if (!reads(q.argv)) return { self: true };
      nextQuestion();
      return inPlaceOf(q, () => once(q.argv)).catch((): Reply => ({ self: true }));
    });
    last = mine;
    return mine;
  };
}

/**
 * Listens until nobody has asked for a while, or until hs itself is no longer what this process was started from (`changed`): the one who asked then does the work
 * with the hs that is there now, and the next to ask starts another process (NS-1091). Two started at once: the second finds the first, and ends.
 */
export async function serve(socket: string, answer: (q: Question) => Promise<Reply>, changed = () => false): Promise<number> {
  if (existsSync(socket)) {
    if (await ask(socket, { cwd: "/", argv: [], env: {}, tty: { out: false, err: false } })) return 0;
    rmSync(socket, { force: true }); // of one that was killed
  }
  return new Promise((done) => {
    const server = createServer((s: Socket) => {
      let text = "";
      s.setEncoding("utf8");
      s.on("error", () => s.destroy());
      s.on("data", (d: string) => {
        text += d;
        if (!text.endsWith("\n")) return;
        const leave = () => s.end(JSON.stringify({ self: true } satisfies Reply));
        if (busy) return void leave(); // sooner done by the one who asks than after another's question
        clearTimeout(idle);
        busy = true;
        if (changed()) return void (leave(), end());
        // The first byte says that the question is taken (`ask`). Then one look at whether the asker is still there: it may have asked while another's was answered.
        void new Promise<void>((sent) => s.write(" ", () => setImmediate(sent)))
          .then(() => (s.destroyed || s.readableEnded ? { self: true as const } : answer(JSON.parse(text) as Question)))
          .catch((): Reply => ({ self: true }))
          .then((r) => (s.end(JSON.stringify(r)), (busy = false), (idle = setTimeout(end, IDLE_MS))));
      });
    });
    let busy = false;
    let ending = false;
    const end = () => {
      if (ending) return; // by now another may listen there
      ending = true;
      rmSync(socket, { force: true }); // first, so that nobody finds one that is ending
      server.close(() => done(0));
    };
    let idle = setTimeout(end, IDLE_MS);
    server.on("error", () => done(1));
    server.listen(socket, () => chmodSync(socket, 0o600));
  });
}

/** With the word stay and a socket, as the asking half starts it. */
export const start = async (socket: string | undefined, once: Once): Promise<void> => {
  if (!socket) return void (console.error("hs: the process that stays is started by hs itself, where HAYSTACK_STAYS=1"), (process.exitCode = 2));
  const was = builtFrom();
  process.exitCode = await serve(socket, answerer(once, onlyReads), () => builtFrom() !== was);
  process.exit(); // what a question left open does not keep it alive
};
