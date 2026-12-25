// A note with an address (NS-910, docs/design/2026-12-24-five-verbs.md): it is left in another clone's own log on this machine, for a person to read
// there. Nothing in it is run and nothing leaves the machine.

import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { readHaystackConfig, type HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { commonDirOf } from "./gitmemo.ts";
import { gitOk } from "./git.ts";
import { addNote, notesPath, type Note } from "./notes.ts";

/** The main checkout of a clone, from any worktree of it. */
const mainOf = (root: string): string => {
  const common = commonDirOf(root);
  return common && basename(common) === ".git" ? dirname(realpathSync(common)) : realpathSync(root);
};

/** Who left a note from another clone: `joe at kyrie`. */
const FROM = / at (\S+)$/;
export const senderOf = (n: Pick<Note, "author">): string | undefined => FROM.exec(n.author)?.[1];

/** The clone a name stands for; refused by name where there is none, or none that hs reads. */
export function neighbour(root: string, config: HaystackConfig, name: string): string {
  const known = config.neighbour ?? {};
  const said = Object.hasOwn(known, name) ? known[name]!.path : undefined;
  if (typeof said !== "string" || !said) throw new Error(`no neighbour ${name}${Object.keys(known).length ? ` (${Object.keys(known).join(", ")})` : ""}: add [neighbour.${name}] path = "../${name}" to .haystack`);
  const path = resolve(mainOf(root), said);
  if (!existsSync(path)) throw new Error(`[neighbour.${name}] ${path} is not there`);
  if (!commonDirOf(path) || !existsSync(resolve(path, ".haystack"))) throw new Error(`[neighbour.${name}] ${path} is not a repository with a .haystack, so nobody would read a note there`);
  if (mainOf(path) === mainOf(root)) throw new Error(`[neighbour.${name}] ${path} is this repository: hs note writes here without --to`);
  return path;
}

/** Leaves the note there, signed with this repository's name. `tracked`: it went into a file that clone commits. */
export async function leaveNote(root: string, config: HaystackConfig, name: string, text: string, author: string): Promise<{ path: string; note: Note; tracked: boolean }> {
  const there = neighbour(root, config, name);
  const register = (await readHaystackConfig(there)).register ?? {};
  const { note } = await addNote(there, register, text, `${author} at ${basename(mainOf(root)).replace(/\s+/g, "-")}`);
  const path = resolve(there, notesPath(there, register));
  return { path, note, tracked: gitOk(there, "ls-files", "--error-unmatch", "--", path) };
}
