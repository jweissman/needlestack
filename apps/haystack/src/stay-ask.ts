// The small half of a process that stays (NS-1076): asks it, and says whether it answered. bin/hs runs this before it loads anything of hs, so it imports
// nothing of hs's. Whatever goes wrong here is no answer, and then hs does the work itself, as it does without such a process.

import { spawn } from "node:child_process";
import { mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

/** What is sent for one question: where it was asked, with what, and what its output goes to. */
export interface Question {
  cwd: string;
  argv: string[];
  env: Record<string, string | undefined>;
  tty: { out: boolean; err: boolean; columns?: number };
}
/** `self`: not one for a process that stays, so the one who asked runs it. */
export type Reply = { code: number; out: string; err: string } | { self: true };

/**
 * Where the process of this very hs listens: another version, or the same one installed again, is another file, so no process ever answers for a newer hs.
 * The folder is this user's alone; one that somebody else made is not used.
 */
export function socketOf(program: string): string | undefined {
  try {
    const at = realpathSync(program);
    const s = statSync(at, { bigint: true });
    const { uid } = userInfo();
    const dir = join(tmpdir(), `hs-${uid}`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const d = statSync(dir);
    if (uid >= 0 && (d.uid !== uid || (d.mode & 0o077) !== 0)) return undefined;
    return join(dir, `${Bun.hash(`${at}\0${s.size}\0${s.mtimeNs}\0${s.ino}`).toString(36)}.sock`);
  } catch {
    return undefined;
  }
}

type Env = Record<string, string | undefined>;
/**
 * Whether this hs has a process that stays (NS-1086): HAYSTACK_STAYS=1 and 0 say so, whatever else. Left unsaid, one that bun installed has, and a checkout, whose
 * code is being changed, and CI, where nobody asks twice, have not. `program` is the real path: a checkout linked into a node_modules is still a checkout.
 */
export const stays = (program: string, env: Env): boolean => (env.HAYSTACK_STAYS ? env.HAYSTACK_STAYS === "1" : !env.CI && !env.GITHUB_ACTIONS && /[\\/]node_modules[\\/]/.test(program));

/** What reads its input, or writes, is not even asked. */
export const mayAsk = (argv: string[], program: string, env: Env): boolean =>
  stays(program, env) && process.platform !== "win32" && !argv.some((a) => a === "-" || a === "--apply" || a === "--pure" || a === "--fresh" || a === "stay");

/** How long to wait for an answer before doing the work here. The process answers one question at a time. */
const PATIENCE_MS = 10_000;

export function ask(socket: string, question: Question): Promise<Reply | undefined> {
  return new Promise((done) => {
    const got: Buffer[] = [];
    const s = connect(socket);
    const none = () => (s.destroy(), done(undefined));
    s.setTimeout(PATIENCE_MS, none);
    s.on("error", none);
    s.on("connect", () => s.write(`${JSON.stringify(question)}\n`));
    s.on("data", (d) => got.push(d as Buffer));
    s.on("end", () => {
      try {
        done(JSON.parse(Buffer.concat(got).toString("utf8")) as Reply);
      } catch {
        done(undefined); // it ended in the middle of its answer
      }
    });
  });
}

/** One question alone starts nothing: a process is for whoever asks again within this long, unless it was asked for by name. */
const AGAIN_MS = 10 * 60_000;
/** Whether hs was asked lately and found no process, as the time of a file beside the socket says; from now on it was. */
export function askedLately(socket: string, now = Date.now()): boolean {
  const mark = socket.replace(/\.sock$/, ".asked");
  const at = statSync(mark, { throwIfNoEntry: false })?.mtimeMs;
  if (at !== undefined && now - at < AGAIN_MS) return true;
  try {
    writeFileSync(mark, "");
  } catch {}
  return false;
}

/** Asks the process that stays; true when it answered, and what it said is printed. With none there, one is started for next time and nobody waits for it. */
export async function answered(program: string, argv: string[]): Promise<boolean> {
  // import.meta.path is real already; a name through a link would make a checkout look installed.
  if (!mayAsk(argv, program, process.env)) return false;
  const socket = socketOf(program);
  if (!socket) return false;
  const { stdout: o, stderr: e } = process;
  const reply = await ask(socket, { cwd: process.cwd(), argv, env: process.env, tty: { out: !!o.isTTY, err: !!e.isTTY, columns: o.columns } });
  if (!reply) {
    if (!process.env.HAYSTACK_STAYS && !askedLately(socket)) return false;
    if (e.isTTY && !process.env.HAYSTACK_STAYS) e.write("hs: a process stays from here on, to answer sooner; hs help stays says what it is and how to turn it off\n");
    spawn(process.execPath, [...(program === process.execPath ? [] : process.execArgv), ...(program === process.execPath ? [] : [program]), "stay", socket], { detached: true, stdio: "ignore", cwd: "/" }).unref();
    return false;
  }
  if ("self" in reply) return false;
  o.write(reply.out);
  e.write(reply.err);
  process.exitCode = reply.code;
  return true;
}
