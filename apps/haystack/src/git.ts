/** The one place hs spawns git: callers pick strict, raw, trimmed or yes/no. */
const run = (cwd: string, args: string[]) => Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe", maxBuffer: 64 * 1024 * 1024 });

/** stdout when git exits 0, else undefined. */
export const gitRaw = (cwd: string, ...args: string[]): string | undefined => {
  const r = run(cwd, args);
  return r.exitCode === 0 ? r.stdout.toString() : undefined;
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
