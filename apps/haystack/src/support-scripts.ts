// NS-328: the repository's own scripts as support tasks. Executable files tracked by git in the support directory
// (script/ by default, [support] dir to change it) that carry a `# hs: DESCRIPTION` line near the top. They are found,
// never invented: a script without the line is not a task (lint lists it), and a discovered task is permissions
// ["unknown"], so no agent or MCP grant reaches it. A person runs it from the terminal; the words after its name are
// data to the shell ("$@"), never code.

import { readFileSync } from "node:fs";
import type { HaystackConfig, SupportTask } from "../../../packages/protocol/src/index.ts";

export const SUPPORT_DIR = "script";
const HEAD_LINES = 5;
const MARK = /^\s*#\s*hs:\s*(\S.*?)\s*$/;

export interface Scripts {
  dir: string;
  /** Tracked, executable, described: name → task. */
  tasks: Record<string, SupportTask>;
  /** Tracked, executable, no `# hs:` line near the top. */
  undescribed: string[];
}

/** The support directory as a repository-relative path without a trailing slash. */
export function supportDir(config: Pick<HaystackConfig, "supportDir">): string {
  return (config.supportDir ?? SUPPORT_DIR).replace(/^\.\//, "").replace(/\/+$/, "") || SUPPORT_DIR;
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Scan the support directory's tracked executables (direct children). Not a git repository, or no directory: none. */
export function discoverScripts(root: string, dir: string): Scripts {
  const out: Scripts = { dir, tasks: {}, undescribed: [] };
  const ls = Bun.spawnSync(["git", "ls-files", "-s", "--", `${dir}/`], { cwd: root, stderr: "ignore" });
  if (ls.exitCode !== 0) return out;
  for (const line of ls.stdout.toString().split("\n")) {
    const m = /^(\d+) \S+ \d+\t(.+)$/.exec(line);
    if (!m || m[1] !== "100755") continue;
    const path = m[2]!;
    const name = path.slice(dir.length + 1);
    if (!name || name.includes("/") || name.startsWith(".")) continue;
    let head: string[];
    try {
      head = readFileSync(`${root}/${path}`, "utf8").split("\n", HEAD_LINES);
    } catch {
      continue; // tracked but gone from the worktree
    }
    const description = head.map((l) => MARK.exec(l)?.[1]).find((d) => d !== undefined);
    if (description === undefined) {
      out.undescribed.push(path);
      continue;
    }
    out.tasks[name] = {
      description,
      script: path,
      command: `exec ${shq(`./${path}`)} "$@"`,
      permissions: ["unknown"],
      permissions_why: `discovered in ${dir}/ (# hs: line): nothing proves what it does, and no agent, MCP, steward or warden grant reaches it; add [support.${name}] with permissions to author them`,
    };
  }
  return out;
}

/** Add discovered scripts to config.support; a `[support.NAME]` of the same name wins. */
export function withScripts(root: string, config: HaystackConfig): HaystackConfig {
  const found = discoverScripts(root, supportDir(config));
  const names = Object.keys(found.tasks);
  if (!names.length) return config;
  config.support = { ...found.tasks, ...(config.support ?? {}) };
  return config;
}

// Which words are built in is the command registry's to say, and core does not import it: commands/index.ts hands the
// question over once at startup.
let builtin: (name: string) => boolean = () => false;
export function setBuiltins(is: (name: string) => boolean): void {
  builtin = is;
}
export const isBuiltin = (name: string): boolean => builtin(name);
