// NS-328: the repository's own scripts as support tasks. Executable files tracked by git in the support directory
// (script/ by default, [support] dir to change it) that carry a `# hs: DESCRIPTION` line near the top. They are found,
// never invented: a script without the line is not a task (lint lists it), and a discovered task is permissions
// ["unknown"], so no agent or MCP grant reaches it. A person runs it from the terminal; the words after its name are
// data to the shell ("$@"), never code.

import { existsSync, readFileSync } from "node:fs";
import { builtinWords } from "./aliases.ts";
import { memoized } from "./gitmemo.ts";
import type { HaystackConfig, SupportTask } from "../../../packages/protocol/src/index.ts";
import { gitRaw } from "./git.ts";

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
  // NS-596: a report's scope asks git once; several configs of one run read the same tracked scripts.
  return memoized(root, `scripts\0${dir}`, () => scanScripts(root, dir));
}

function scanScripts(root: string, dir: string): Scripts {
  const out: Scripts = { dir, tasks: {}, undescribed: [] };
  if (!existsSync(`${root}/${dir}`)) return out; // a tracked script gone from the worktree is no task either, so git need not be asked (NS-645)
  const ls = gitRaw(root, "ls-files", "-s", "--", `${dir}/`);
  if (ls === undefined) return out;
  for (const line of ls.split("\n")) {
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
      shell: true,
      permissions: ["unknown"],
      permissions_why: `discovered in ${dir}/ (# hs: line): nothing proves what it does, and no agent, MCP, steward or warden grant reaches it; add [support.${name}] with permissions to author them`,
    };
  }
  return out;
}

/**
 * Add discovered scripts to config.support; a `[support.NAME]` of the same name wins. Lazy: git is asked the first time
 * something reads config.support, so a command that never reads tasks starts no process for it (NS-331).
 */
export function withScripts(root: string, config: HaystackConfig): HaystackConfig {
  const declared = config.support;
  Object.defineProperty(config, "support", {
    configurable: true,
    enumerable: true,
    get() {
      const found = discoverScripts(root, supportDir(config)).tasks;
      const merged = Object.keys(found).length || declared ? { ...found, ...(declared ?? {}) } : undefined;
      Object.defineProperty(config, "support", { value: merged, writable: true, configurable: true, enumerable: true });
      return merged;
    },
    set(v) {
      Object.defineProperty(config, "support", { value: v, writable: true, configurable: true, enumerable: true });
    },
  });
  return config;
}

/** Whether hs itself answers to the word (a command, its alias, help, version, status): the built-in always wins `hs NAME`. The words are aliases.ts's, set at start-up (commands/index.ts). */
export const isBuiltin = (name: string): boolean => builtinWords()?.has(name) ?? false;
