// What hs init works out from a repository's files beside its scripts: the test files, and the command that runs Python's.

import { join } from "node:path";
import { gitRaw as tryGit } from "./git.ts";
import { splitRow } from "./register-parse.ts";

/** Names a list's id column goes by that hs does not read (NS-1119). */
const ID_BY_ANOTHER_NAME = new Set(["key", "ref", "ticket", "#", "no", "no."]);

/** The column that holds the ids, where a table has a status and no `id` column: the list hs would pass over. */
export function otherIdColumn(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!line.trim().startsWith("|") || !/^\s*\|[\s|:-]*-{2}[\s|:-]*$/.test(lines[i + 1] ?? "")) continue;
    const header = splitRow(line);
    const names = header.map((h) => h.toLowerCase());
    if (names.includes("id") || !names.some((h) => h === "status" || h === "state")) continue;
    const found = header.find((_, k) => ID_BY_ANOTHER_NAME.has(names[k]!));
    if (found) return found;
  }
  return undefined;
}

export const HISTORY = /(^|[/._-])(archive[sd]?|history|historical|old|legacy|records?|done|closed|retired|attic)([/._-]|$)/i;
export const REGISTER_NAMES = /(register|backlog|bugs?|issues|defects|todo|tasks|tickets|punchlist|roadmap)/i;
// Pages that mention work without keeping it (issue #5: Kyrie's current-sprint table and nightly report were proposed).
export const INCIDENTAL = /(^|[/._-])(sprints?|current-sprint|nightly|reports?|status|standups?|weekly|daily|retros?|minutes|release-notes)([/._-]|$)/i;

/** The lists of work a repository has and hs cannot read, each with what to do: for a page that would say "0 open" above them (NS-1163). */
export async function listsNotRead(root: string): Promise<string[]> {
  const files = ((tryGit(root, "ls-files", "-z", "--", "*.md")) ?? "").split("\0").filter((f) => REGISTER_NAMES.test(f) && !HISTORY.test(f) && !INCIDENTAL.test(f));
  const out: string[] = [];
  for (const f of files.slice(0, 50)) {
    const file = Bun.file(join(root, f));
    const column = (await file.exists()) && file.size < 2_000_000 ? otherIdColumn(await file.text()) : undefined;
    if (column) out.push(`${f}: its table has a status and no ID column. Rename "${column}" to ID, and name the file in .haystack: [register] sources = ["${f}"]`);
  }
  return out;
}

/** What init says of such a list, and what --register refuses it with. */
export const noIdColumn = (file: string, column: string) => `${file}: its table has a status and no ID column. Rename "${column}" to ID and hs init reads it`;

/** A test file by its name, in the languages hs knows the habit of. */
const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?|(^|\/)test_[^/]*\.(py|rb)|_(test|spec)\.(py|rb|go|exs)|[^/]Test\.(java|kt|php))$/;
const PY_TEST = /(^|\/)(test_[^/]*|[^/]*_test)\.py$/;
/** Where a repository says it uses pytest, beside a conftest.py, a pytest.ini or a test that imports it. */
const PY_SETTINGS = /(^|\/)(requirements[^/]*\.txt|pyproject\.toml|setup\.py|setup\.cfg|tox\.ini)$/;
/** More commands than this is not a command a person would keep. */
const MOST_STARTS = 4;

export interface Tests {
  /** Test files of every language. */
  count: number;
  /** The command that runs the Python ones, where one can be told. */
  python?: { command: string; files: number; runner: "pytest" | "unittest" };
}

export async function testsOf(root: string, files: string[]): Promise<Tests> {
  const tests = files.filter((f) => TEST_FILE.test(f));
  const python = tests.filter((f) => PY_TEST.test(f));
  if (!python.length) return { count: tests.length };
  const read = (f: string) => Bun.file(join(root, f)).text().catch(() => "");
  const texts = new Map(await Promise.all(python.map(async (f) => [f, await read(f)] as const)));
  let pytest = files.some((f) => /(^|\/)(pytest\.ini|conftest\.py)$/.test(f)) || [...texts.values()].some((t) => /^\s*(import|from)\s+pytest\b/m.test(t));
  for (const f of files.filter((f) => PY_SETTINGS.test(f))) pytest ||= /\bpytest\b/.test(await read(f));
  if (pytest) return { count: tests.length, python: { command: "python3 -m pytest", files: python.length, runner: "pytest" } };
  // unittest runs what imports it; a file of plain functions would pass with nothing run.
  const own = python.filter((f) => /^\s*(import|from)\s[^\n#]*\bunittest\b|\bTestCase\b/m.test(texts.get(f)!));
  const command = unittest(own, new Set(files));
  return { count: tests.length, ...(command ? { python: { command, files: own.length, runner: "unittest" as const } } : {}) };
}

/**
 * `python3 -m unittest discover` as it finds these files from the root: discovery goes down packages only, so a folder
 * with no __init__.py is a start of its own (`-s`). Modules at the root are still imported, for `-m` puts it on the path.
 */
function unittest(tests: string[], files: Set<string>): string | undefined {
  const starts = new Set<string>();
  for (const f of tests) {
    const dirs = f.split("/").slice(0, -1);
    while (dirs.length && files.has(`${dirs.join("/")}/__init__.py`)) dirs.pop();
    const pattern = /(^|\/)test[^/]*$/.test(f) ? "" : ' -p "*_test.py"';
    const start = dirs.join("/");
    starts.add(`${start ? ` -s ${/^[\w./-]+$/.test(start) ? start : JSON.stringify(start)}` : ""}${pattern}`);
  }
  if (!starts.size || starts.size > MOST_STARTS) return undefined;
  return [...starts].sort().map((s) => `python3 -m unittest discover${s}`).join(" && ");
}

/** The repository's own name for its trunk (NS-1117): the one set, else main, origin's, master, or the branch it is on. */
export function trunkName(root: string, set?: string): string {
  const ref = (...args: string[]) => tryGit(root, ...args)?.trim();
  const has = (name: string) => !!ref("rev-parse", "--verify", "--quiet", `refs/heads/${name}`);
  if (set) return set;
  if (has("main")) return "main";
  const theirs = ref("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD")?.replace(/^origin\//, "");
  return theirs || (has("master") ? "master" : ref("symbolic-ref", "--quiet", "--short", "HEAD") || "main");
}
