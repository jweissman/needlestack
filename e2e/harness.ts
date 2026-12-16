// End-to-end harness: a throwaway git copy of examples/widget-repo (or another example), driven only
// through the real `needle` and `hs` CLIs as subprocesses.

import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = new URL("..", import.meta.url).pathname;
const EXAMPLES = join(REPO, "examples");
const NEEDLE = join(REPO, "apps/needle/src/cli.ts");
export const HS = join(REPO, "apps/haystack/src/cli.ts");
const FROM_HS = join(REPO, "apps/needle/src/from-hs/cli.ts");

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
  json<T = any>(): T;
}

export interface Fixture {
  root: string;
  needle(...args: string[]): Promise<Result>;
  hs(...args: string[]): Promise<Result>;
  /** A command that left hs with needle (apps/needle/src/from-hs). */
  fromHs(...args: string[]): Promise<Result>;
  write(path: string, text: string): Promise<void>;
  read(path: string): Promise<string>;
  git(...args: string[]): string;
  revision(): string;
  postbox: string;
  cleanup(): void;
}

export async function run(argv: string[], cwd: string, env: Record<string, string | undefined>): Promise<Result> {
  const proc = Bun.spawn(argv, { cwd, env: { ...cleanEnv(), TZ: "UTC", ...env }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return {
    code,
    stdout,
    stderr,
    json() {
      try {
        return JSON.parse(stdout);
      } catch {
        throw new Error(`not JSON (exit ${code}):\n${stdout}\n${stderr}`);
      }
    },
  };
}

export function fixture(env: Record<string, string | undefined> = {}, example = "widget-repo"): Fixture {
  const root = mkdtempSync(join(tmpdir(), "needlestack-e2e-"));
  cpSync(join(EXAMPLES, example), root, { recursive: true });
  const git = (...args: string[]) => {
    const r = Bun.spawnSync(["git", "-c", "user.email=e2e@example.invalid", "-c", "user.name=e2e", ...args], { cwd: root });
    if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
    return r.stdout.toString().trim();
  };
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "fixture");
  // Each fixture gets its own postbox: tests never touch ~/.postbox.
  const postbox = mkdtempSync(join(tmpdir(), "needlestack-postbox-"));
  const base = { HAYSTACK_RUNNER: "local:e2e", HAYSTACK_TELEMETRY: undefined, HAYSTACK_SESSION: undefined, NEEDLE_JOB: undefined, POSTBOX_HOME: postbox, ...env };
  return {
    root,
    needle: (...args) => run([process.execPath, NEEDLE, "--root", root, ...args], root, base),
    hs: (...args) => run([process.execPath, HS, "--root", root, ...args], root, base),
    fromHs: (...args) => run([process.execPath, FROM_HS, "--root", root, ...args], root, base),
    write: async (path, text) => void (await Bun.write(join(root, path), text)),
    read: (path) => Bun.file(join(root, path)).text(),
    git,
    revision: () => git("rev-parse", "--short", "HEAD"),
    postbox,
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
      rmSync(postbox, { recursive: true, force: true });
    },
  };
}

/** Starts `needle serve` on a free port in the fixture; resolves once it is listening. */
export async function startServe(f: Fixture, ...extra: string[]) {
  const proc = Bun.spawn([process.execPath, NEEDLE, "--root", f.root, "serve", "--port", "0", "--no-schedules", ...extra], {
    stdout: "pipe",
    stderr: "inherit",
    env: { ...cleanEnv(), HAYSTACK_RUNNER: "local:e2e", POSTBOX_HOME: f.postbox },
  });
  const reader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
  let seen = "";
  while (!/at (http:\S+)/.test(seen)) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`serve exited: ${seen}`);
    seen += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  return { proc, url: /at (http:\S+)/.exec(seen)![1]!.replace(/\/$/, "") };
}

/** Gives register item `id` an owner by adding an owner column to the table it lives in. */
export async function setOwner(f: Fixture, id: string, owner: string) {
  const lines = (await f.read("docs/register.md")).split("\n");
  const at = lines.findIndex((l) => l.startsWith(`| ${id} |`));
  let head = at;
  while (head > 0 && !/^\|\s*id\s*\|/.test(lines[head]!)) head--;
  for (let i = head; i < lines.length && lines[i]!.startsWith("|"); i++) {
    const row = lines[i]!.replace(/\s*\|\s*$/, "");
    lines[i] = i === head ? `${row} | owner |` : i === head + 1 ? `${row}|---|` : `${row} | ${i === at ? owner : ""} |`;
  }
  await f.write("docs/register.md", lines.join("\n"));
}

/**
 * The environment for anything an e2e test spawns: the caller's, minus the
 * variables an agent job sets. Without this, tests run inside an agent's copy
 * behave differently (their receipts are tagged as that job's evidence).
 */
export function cleanEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const key of ["HAYSTACK_SESSION", "HAYSTACK_TELEMETRY", "NEEDLE_JOB", "NEEDLE_TOKEN", "NEEDLE_MCP_TOKEN", "NEEDLE_URL"]) delete env[key];
  return env;
}
