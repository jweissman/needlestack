/** The one place hs spawns git: callers pick strict, raw, trimmed or yes/no. */
const run = (cwd: string, args: string[]) => Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe", maxBuffer: 64 * 1024 * 1024 });

/** stdout when git exits 0, else undefined. */
export const gitRaw = (cwd: string, ...args: string[]): string | undefined => {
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
export const gitOk = (cwd: string, ...args: string[]): boolean => run(cwd, args).exitCode === 0;

/** stdout, or a thrown error naming the subcommand and git's complaint. */
export function gitStrict(cwd: string, ...args: string[]): string {
  const r = run(cwd, args);
  if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
}
