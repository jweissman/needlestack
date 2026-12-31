// What a version of a source file says, kept by git's name for its content (NS-814): the same content says the same, in any checkout and at any
// commit. On a large repository nearly every file is as git has it, so its imports are known without opening it.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { indexZ, statusLines, statusZ } from "./gitmemo.ts";
import { pauses } from "./phase.ts";
import { haystackDir, localState, stampSchemas } from "./state.ts";
import { whileSame } from "./stays.ts";

const FILE = "source-reads.json";
/** Below this many files, opening them is as quick as asking git which are changed. */
const FEW = 400;
/** Contents remembered: past this, only what the last look used. */
const MOST = 30_000;

interface Kept { by: string; said: Record<string, unknown> }
interface File { version: 1; readers: Record<string, Kept> }

/** git's name for the content of each file here that is as the index has it. An edited, new or hidden file has none: it is opened. */
function contents(root: string): Pick<Map<string, string>, "get"> {
  const status = statusZ(root);
  if (status === null) return new Map();
  const edited = new Set(statusLines(status).filter((l) => l[1] !== " ").map((l) => l.slice(3))); // staged alone is as the index has it
  const index = indexZ(root);
  let all = named.get(index);
  // "H 100644 BLOB 0\tPATH": H is an ordinary entry; one git was told not to look at, or in conflict, is another letter or stage.
  if (!all) named.set(index, (all = new Map(index.flatMap(([path, line]) => {
    const blob = /^H 100\d{3} ([0-9a-f]+) 0\t/.exec(line)?.[1];
    return blob ? [[path, blob] as const] : [];
  }))));
  const as = all;
  return { get: (path) => (edited.has(path) ? undefined : as.get(path)) };
}
/** By the index they were read from, which a process that stays keeps while it is the same. */
const named = new WeakMap<object, Map<string, string>>();

/**
 * What `read` says of each file's text (a file that is not there is left out), opening only those whose content it was not asked about before. `read` depends on nothing but the text; its own
 * code is part of the key, so that an answer is never one an older hs gave.
 */
export async function readSources<T>(root: string, files: Iterable<string>, name: string, by: string, read: (text: string) => T): Promise<Map<string, T>> {
  const list = [...files];
  const out = new Map<string, T>();
  const open = (f: string): T | undefined => {
    try {
      const said = read(readFileSync(join(root, f), "utf8"));
      out.set(f, said);
      return said;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      return undefined;
    }
  };
  if (list.length < FEW || !haystackDir(root)) {
    for (const f of list) open(f);
    return out;
  }
  const path = localState(root, FILE);
  const load = (): File => {
    try {
      if (existsSync(path)) {
        const f = whileSame(path, [path], () => JSON.parse(readFileSync(path, "utf8")) as File);
        if (f.version === 1) return f;
      }
    } catch {}
    return { version: 1, readers: {} };
  };
  const saidIn = (f: File) => (f.readers[name]?.by === by ? f.readers[name]!.said : {});
  const had = saidIn(load());
  const blobs = contents(root);
  const used: Record<string, unknown> = {};
  let learned = 0;
  const pause = pauses();
  for (const f of list) {
    const blob = blobs.get(f);
    if (blob !== undefined && Object.hasOwn(had, blob)) {
      out.set(f, (used[blob] = had[blob]) as T);
      continue;
    }
    const said = open(f);
    await pause();
    if (blob === undefined || said === undefined) continue;
    used[blob] = said;
    learned++;
  }
  if (learned) {
    const file = load(); // another part of the command may have kept its own while this one paused
    const all = { ...saidIn(file), ...used };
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

const DOC = new Set([".md", ".mdx", ".txt", ".rst", ".adoc", ".html"]);
const CODE = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".rs", ".py", ".go", ".rb", ".java", ".kt", ".swift", ".c", ".h", ".cc", ".cpp", ".cs", ".sh", ".sql", ".css", ".scss", ".vue", ".svelte", ".glsl", ".wgsl"]);
/** Git attributes under which git compares the versions of code and of nothing else: a picture or a large data file is named, and never opened. */
export const CODE_ONLY = `* -diff\n${[...CODE].map((ext) => `*${ext} !diff\n`).join("")}`;
/**
 * A file a test runner finds by its name: x.test.ts, x_spec.rb, x_test.go, test_x.py. stake-reports.ts SPEC asks the same in SQL (NS-956).
 */
export const isTestFile = (path: string): boolean => /[._](test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$/.test(path);
/** A file that is about tests, by its name or its folder: one a runner finds, or what stands beside them, as a helper, a fixture or speed-test.ts. */
export const aboutTests = (path: string): boolean => isTestFile(path) || /[._-](test|spec)s?\.[^/]+$|(^|\/)(tests?|__tests__|spec|e2e)\//.test(path);
/** What a file is for, by its name. */
export const kindOf = (path: string): string => {
  const ext = extname(path).toLowerCase();
  if (DOC.has(ext)) return "doc";
  if (!CODE.has(ext)) return "data";
  return aboutTests(path) ? "test" : "code";
};
