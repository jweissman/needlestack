import { existsSync } from "node:fs";
import { join } from "node:path";
import { headShaFromFiles, refShaFromFiles } from "./gitmemo.ts";

/**
 * The id of HEAD or of a branch, as `git rev-parse` would say it, read from git's own files: a landing asked git for one 300 times, at 5 to 50 ms each. Only
 * an id those files plainly hold is an answer; where they hold none, or are kept another way, git is asked.
 */
function idFromFiles(cwd: string, args: string[]): string | undefined {
  if (args[0] !== "rev-parse" || process.env.GIT_DIR || !existsSync(join(cwd, ".git"))) return undefined;
  const [name, ...more] = args.slice(1).filter((a) => a !== "--verify" && a !== "--quiet" && a !== "-q");
  const ref = name?.replace(/\^\{commit\}$/, ""); // a branch is at a commit already
  if (more.length || !ref || !/^(HEAD|refs\/(heads|remotes)\/[\w./-]+)$/.test(ref) || ref.includes("..")) return undefined;
  const id = ref === "HEAD" ? headShaFromFiles(cwd) : refShaFromFiles(cwd, ref);
  return id && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(id) ? id : undefined;
}

/** The one place hs spawns git: callers pick strict, raw, trimmed or yes/no. */
const run = (cwd: string, args: string[]) => Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe", maxBuffer: 64 * 1024 * 1024 });

/** stdout when git exits 0, else undefined. */
export const gitRaw = (cwd: string, ...args: string[]): string | undefined => {
  const id = idFromFiles(cwd, args);
  if (id) return `${id}\n`;
  const r = run(cwd, args);
  return r.exitCode === 0 ? r.stdout.toString() : undefined;
};

/** What git can say from what is here: a clone that left old versions out is not completed from its remote (NS-743), and the answer ends at the first one missing. */
export const gitHere = (cwd: string, ...args: string[]): string =>
  Bun.spawnSync(["git", ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "ignore", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: "1" } }).stdout.toString();

/** gitRaw without waiting: for questions that can be asked at once. */
export const gitLater = async (cwd: string, ...args: string[]): Promise<string | undefined> => {
  const p = Bun.spawn(["git", ...args], { cwd, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  const out = await new Response(p.stdout).text();
  return (await p.exited) === 0 ? out : undefined;
};

/** Trimmed stdout when git exits 0, else undefined. */
export const gitText = (cwd: string, ...args: string[]): string | undefined => gitRaw(cwd, ...args)?.trim();

/** Whether git exits 0. */
export const gitOk = (cwd: string, ...args: string[]): boolean => !!idFromFiles(cwd, args) || run(cwd, args).exitCode === 0;

/** stdout, or a thrown error naming the subcommand and git's complaint. */
export function gitStrict(cwd: string, ...args: string[]): string {
  const id = idFromFiles(cwd, args);
  if (id) return `${id}\n`;
  const r = run(cwd, args);
  if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
}
