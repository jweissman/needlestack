// The small half of a process that stays (NS-1076): asks it, and says whether it answered. bin/hs runs this before it loads anything of hs, so it imports
// nothing of hs's. Whatever goes wrong here is no answer, and then hs does the work itself, as it does without such a process.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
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

/** The folder of this user's sockets. */
export const folderOf = (): string => join(tmpdir(), `hs-${userInfo().uid}`);

/**
 * Where the process of this very hs listens: another version, or the same one installed again, is another file, so no process ever answers for a newer hs.
 * The folder is this user's alone; one that somebody else made is not used. The native program names it the same way (crates/hsr/src/stay.rs).
 */
export function socketOf(program: string): string | undefined {
  try {
    const at = realpathSync(program);
    const s = statSync(at, { bigint: true });
    const { uid } = userInfo();
    const dir = folderOf();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const d = statSync(dir);
    if (uid >= 0 && (d.uid !== uid || (d.mode & 0o077) !== 0)) return undefined;
    // sha256, which the native program has too.
    const of = new Bun.CryptoHasher("sha256").update(`${at}\0${s.size}\0${s.mtimeNs}\0${s.ino}`).digest("hex");
    return join(dir, `${of.slice(0, 16)}.sock`);
  } catch {
    return undefined;
  }
}

type Env = Record<string, string | undefined>;
/**
 * Whether this hs has a process that stays (NS-1086): HAYSTACK_STAYS=1 and 0 say so, whatever else. Left unsaid, one that bun installed has, and a checkout, whose
 * code is being changed, and CI, where nobody asks twice, have not. `program` is the real path: a checkout linked into a node_modules is still a checkout.
 * The binaries of install.sh have one too: there the native program asks, and counts its hs-ts as installed (NS-1095).
 */
export const stays = (program: string, env: Env): boolean => (env.HAYSTACK_STAYS ? env.HAYSTACK_STAYS === "1" : !env.CI && !env.GITHUB_ACTIONS && /[\\/]node_modules[\\/]/.test(program));

/** What reads its input, or writes, is not even asked. */
export const mayAsk = (argv: string[], program: string, env: Env): boolean =>
  stays(program, env) && process.platform !== "win32" && !argv.some((a) => a === "-" || a === "--apply" || a === "--pure" || a === "--fresh" || a === "stay");

/**
 * The process answers one question at a time, and says by a first byte that it has taken this one. Without that byte this soon it is at work for somebody else:
 * six commands at once were done later by one process in turn than by each alone, so then the work is done here (NS-1095).
 */
const TAKEN_MS = 50;
/** How long to wait for an answer to a question that was taken, before doing the work here. */
const PATIENCE_MS = 1_000;

/** What the process says; undefined where there is none, or none that can answer. */
export function ask(socket: string, question: Question, taken = TAKEN_MS, patience = PATIENCE_MS): Promise<Reply | undefined> {
  return new Promise((done) => {
    const got: Buffer[] = [];
    const s = connect(socket);
    const none = () => (s.destroy(), done(undefined));
    s.on("error", none);
    s.on("connect", () => {
      s.write(`${JSON.stringify(question)}\n`);
      s.setTimeout(taken, () => (s.destroy(), done({ self: true })));
    });
    s.on("data", (d) => {
      if (!got.length) s.removeAllListeners("timeout").setTimeout(patience, none);
      got.push(d as Buffer);
    });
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

/** Whether this user is still to be told that a process stays: once, whatever the output goes to, so that an agent or a script hears of it too (NS-1165). */
export function toTell(socket: string): boolean {
  try {
    writeFileSync(join(socket, "..", "told"), "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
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
    if (!process.env.HAYSTACK_STAYS && toTell(socket)) e.write("hs: a process stays from here on, to answer sooner; hs stay stop ends it, and hs help stays says what it is (said once)\n");
    spawn(process.execPath, [...(program === process.execPath ? [] : process.execArgv), ...(program === process.execPath ? [] : [program]), "stay", socket], { detached: true, stdio: "ignore", cwd: "/" }).unref();
    return false;
  }
  if ("self" in reply) return false;
  o.write(reply.out);
  e.write(reply.err);
  process.exitCode = reply.code;
  return true;
}

/** What `hs stay stop` sends in place of a question, and what it hears back from one that ends. */
export const STOP = `${JSON.stringify({ stop: true })}\n`;
export const STOPPED = JSON.stringify({ stopped: true });

/** One process told to end: whether it does, or is of an hs that knows no such word; undefined where nobody listens. */
function told(socket: string): Promise<boolean | undefined> {
  return new Promise((done) => {
    let got = "";
    const s = connect(socket, () => void s.write(STOP));
    s.setEncoding("utf8");
    s.setTimeout(2_000, () => (s.destroy(), done(false)));
    s.on("error", () => done(undefined));
    s.on("data", (d: string) => void (got += d));
    s.on("end", () => done(got === STOPPED));
  });
}

/** hs stay stop (NS-1165): ends each process that stays of this user, of whatever hs it is, by asking it. Nothing is killed. */
export async function stop(folder: string): Promise<string> {
  const names = existsSync(folder) ? readdirSync(folder) : [];
  const said = await Promise.all(names.filter((n) => n.endsWith(".sock")).map((n) => told(join(folder, n))));
  // The next question is a first one again.
  for (const n of names.filter((n) => n.endsWith(".asked"))) rmSync(join(folder, n), { force: true });
  const [ended, older] = [said.filter((x) => x === true).length, said.filter((x) => x === false).length];
  const many = (n: number) => `${n} process${n === 1 ? "" : "es"}`;
  return [
    ended ? `✓ ended ${many(ended)} that stayed` : older ? "" : "no process stays",
    older ? `${many(older)} did not take the word (of an older hs, or busy): each ends by itself after half an hour with no question` : "",
    "another starts when hs is asked twice within ten minutes; HAYSTACK_STAYS=0 in your environment keeps it off",
  ].filter(Boolean).join("\n");
}
