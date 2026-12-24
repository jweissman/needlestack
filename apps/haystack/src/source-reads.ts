// What a version of a source file says, kept by git's name for its content (NS-814): the same content says the same, in any checkout and at any
// commit. On a large repository nearly every file is as git has it, so its imports are known without opening it.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { indexZ, statusLines, statusZ } from "./gitmemo.ts";
import { haystackDir, localState, stampSchemas } from "./state.ts";

const FILE = "source-reads.json";
/** Below this many files, opening them is as quick as asking git which are changed. */
const FEW = 400;
/** Contents remembered: past this, only what the last look used. */
const MOST = 30_000;

interface Kept { by: string; said: Record<string, unknown> }
interface File { version: 1; readers: Record<string, Kept> }

/** git's name for the content of each file here that is as the index has it. An edited, new or hidden file has none: it is opened. */
function contents(root: string): Map<string, string> {
  const status = statusZ(root);
  if (status === null) return new Map();
  const edited = new Set(statusLines(status).filter((l) => l[1] !== " ").map((l) => l.slice(3))); // staged alone is as the index has it
  // "H 100644 BLOB 0\tPATH": H is an ordinary entry; one git was told not to look at, or in conflict, is another letter or stage.
  return new Map(indexZ(root).flatMap(([path, line]) => {
    const blob = /^H 100\d{3} ([0-9a-f]+) 0\t/.exec(line)?.[1];
    return blob && !edited.has(path) ? [[path, blob] as const] : [];
  }));
}

/**
 * What `read` says of each file's text, opening only those whose content it was not asked about before. `read` depends on nothing but the text; its own
 * code is part of the key, so that an answer is never one an older hs gave.
 */
export function readSources<T>(root: string, files: Iterable<string>, name: string, by: string, read: (text: string) => T): Map<string, T> {
  const list = [...files];
  const open = (f: string) => read(readFileSync(join(root, f), "utf8"));
  if (list.length < FEW || !haystackDir(root)) return new Map(list.map((f) => [f, open(f)]));
  const path = localState(root, FILE);
  let file: File = { version: 1, readers: {} };
  try {
    if (existsSync(path)) {
      const f = JSON.parse(readFileSync(path, "utf8")) as File;
      if (f.version === 1) file = f;
    }
  } catch {}
  const had = file.readers[name]?.by === by ? file.readers[name]!.said : {};
  const blobs = contents(root);
  const used: Record<string, unknown> = {};
  let learned = 0;
  const out = new Map<string, T>();
  for (const f of list) {
    const blob = blobs.get(f);
    const known = blob !== undefined && Object.hasOwn(had, blob);
    const said = known ? (had[blob] as T) : open(f);
    out.set(f, said);
    if (blob === undefined) continue;
    used[blob] = said;
    if (!known) learned++;
  }
  if (learned) {
    const all = { ...had, ...used };
    file.readers[name] = { by, said: Object.keys(all).length > MOST ? used : all };
    try {
      mkdirSync(dirname(path), { recursive: true });
      stampSchemas(dirname(path));
      const tmp = `${path}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(file));
      renameSync(tmp, path);
    } catch {
      // Not kept: the next look opens them again.
    }
  }
  return out;
}
