// `git status` for a process that stays (NS-1078). Most of what git does for it is a walk through every folder for files nobody has added, and those can only have
// changed where a folder, a list of what to ignore or the index has: git's own untracked cache rests on the same. So that part is kept while they are as they
// were, and git is asked each time of the files it tracks. What is learned is learned after the answer, so no question waits for it.

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { asTheyWere, stampOf } from "./stays.ts";

interface Learned { files: string[]; stamp: string; untracked: string }
/** By working tree and by whose settings of git: the last few asked of. */
const learned = new Map<string, Learned>();
const MOST_TREES = 12;
/** A tree with more folders than this is asked of git whole. */
const MOST_FOLDERS = 20_000;

const STATUS = ["status", "--porcelain=v1", "-z"];
const git = async (root: string, ...args: string[]): Promise<string | null> => {
  const p = Bun.spawn(["git", ...args], { cwd: root, stdout: "pipe", stderr: "ignore" });
  const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  return code === 0 ? out : null;
};

/** Every folder that is not ignored, the empty ones too: a file that is added changes the folder it is added to, and no other. Undefined where there are too many. */
function foldersIn(root: string, ignored: Set<string>): { folders: string[]; rules: string[] } | undefined {
  const folders = [root];
  const rules: string[] = [];
  for (let k = 0; k < folders.length; k++) {
    if (folders.length > MOST_FOLDERS) return undefined;
    for (const e of readdirSync(folders[k]!, { withFileTypes: true })) {
      const path = join(folders[k]!, e.name);
      if (e.name === ".gitignore") rules.push(path);
      if (e.isDirectory() && e.name !== ".git" && !ignored.has(path)) folders.push(path);
    }
  }
  return { folders, rules };
}

/** Looks at the whole tree once, and keeps what is untracked beside the stamps of all it rests on. */
async function learn(root: string, key: string, own: string, common: string): Promise<void> {
  const began = Date.now();
  const [out, excludes] = await Promise.all([git(root, ...STATUS, "--untracked-files=all", "--ignored=matching"), git(root, "config", "--path", "core.excludesFile")]);
  if (out === null) return;
  const lines = out.split("\0").filter(Boolean);
  const found = foldersIn(root, new Set(lines.filter((l) => l.startsWith("!! ") && l.endsWith("/")).map((l) => join(root, l.slice(3, -1)))));
  if (!found) return;
  const config = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  const files = [
    join(own, "index"), join(own, "config.worktree"), join(common, "config"), join(common, "info", "exclude"), join(homedir(), ".gitconfig"), join(config, "git", "config"), join(config, "git", "ignore"),
    ...(excludes?.trim() ? [excludes.trim()] : []), ...found.rules, ...found.folders,
  ];
  const stamp = stampOf(files, began);
  if (stamp === undefined) return void learned.delete(key);
  learned.set(key, { files, stamp, untracked: lines.filter((l) => l.startsWith("?? ")).map((l) => `${l}\0`).join("") });
  if (learned.size > MOST_TREES) learned.delete(learned.keys().next().value!);
}

let learning: Promise<void> | undefined;
/** When what is being learned is learned: for a test. */
export const settled = (): Promise<void> => learning ?? Promise.resolve();

/** What `git status --porcelain=v1 -z --untracked-files=all` says now, or null where git cannot say. */
export async function statusStaying(root: string, own: string, common: string): Promise<string | null> {
  const whole = () => git(root, ...STATUS, "--untracked-files=all");
  // Submodules have trees of their own, a folder within a checkout is not all of it, and settings given in the environment are the asker's alone.
  const plain = existsSync(join(root, ".git")) && !existsSync(join(root, ".gitmodules")) && !Object.keys(process.env).some((k) => /^GIT_(DIR|WORK_TREE|INDEX|CONFIG|COMMON|OBJECT|CEILING)/.test(k));
  if (!plain) return whole();
  const key = [root, homedir(), process.env.XDG_CONFIG_HOME ?? ""].join("\0");
  const was = learned.get(key);
  if (was && asTheyWere(was.files, was.stamp)) {
    const tracked = await git(root, ...STATUS, "--untracked-files=no");
    return tracked === null ? null : tracked + was.untracked;
  }
  const out = await whole();
  learning ??= new Promise<void>((done) => setTimeout(done, 0)).then(() => learn(root, key, own, common)).catch(() => {}).finally(() => (learning = undefined));
  return out;
}
