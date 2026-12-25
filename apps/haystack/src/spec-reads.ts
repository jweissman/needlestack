// The recorder (NS-661): preloaded first into an isolated `bun test`, it writes down what each spec file loaded, read,
// listed and looked for, one line per spec file. It imports nothing from hs: hs writes this text beside the run.
//
// What it cannot follow it names as a reason ("open"), and a spec with one always runs: another process, the network,
// a database file, a worker. What the environment and the clock said is not seen at all (docs/haystack/proofs.md).
//
// It also keeps the functions each spec ran (NS-677), as the place each ends in the module bun runs. With HAYSTACK_READS_SHARED the specs share a
// process (NS-678): the next spec loads before its first test, so what was seen up to there is
// written with both, and hs tells it apart by the first one's own record.
//
// A bun that a spec starts on a script is followed (NS-683): it gets this same file as its first preload, through BUN_OPTIONS, and writes a record of
// its own, which hs adds to the spec's. It takes hs's words out of its environment before the program sees them. One that is killed leaves no
// record, and then the spec always runs.

import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";

const get = (process as unknown as { getBuiltinModule(n: string): any }).getBuiltinModule;
const { resolve } = nodePath;
const append = get("node:fs").appendFileSync as (path: string, text: string) => void;
const exists = get("node:fs").existsSync as (path: string) => boolean;
/** Set in a bun that a spec, or a program it started, was followed into: the name of its record. */
const kid = process.env.HAYSTACK_READS_OF;
const testing = kid ? undefined : await import("bun:test");
const dir = process.env.HAYSTACK_READS!;
const root = process.env.HAYSTACK_READS_ROOT ?? process.cwd();
const out = kid ? `${dir}/${kid}.kid` : `${dir}/${process.pid}.ndjson`;
const own = import.meta.path;
/** The revision of the repository's hs, asked once by the run: handed to each program that is followed, never left for a spec or a program to see. */
const revision = process.env.HAYSTACK_READS_REVISION;
delete process.env.HAYSTACK_READS_REVISION;
if (kid) {
  if (revision) (globalThis as any)[Symbol.for("haystack.revision")] = JSON.parse(revision);
  // The program sees the environment and the arguments it would have had.
  for (const k of ["HAYSTACK_READS", "HAYSTACK_READS_OF", "HAYSTACK_READS_ROOT"]) delete process.env[k];
  const options = process.env.BUN_OPTIONS!.split(" ").slice(1).join(" ");
  if (options) process.env.BUN_OPTIONS = options;
  else delete process.env.BUN_OPTIONS;
  process.execArgv.shift();
}
/** What a process started without an environment is given: the one this one started with, whatever was set since. */
const env0: Record<string, string | undefined> = { ...process.env };
/** Whatever loaded before this file may have read something unseen. */
const early = Object.keys(require.cache).filter((k) => k !== own && k !== Bun.main && !/^(bun|node):/.test(k));

let reads = new Set<string>();
let open = new Set<string>(early.length ? [`${early[0]} loaded before the recorder`] : []);
let written = false;
/** Each module is named once, then said by its number: a spec of Kyrie's loads some 1,700. */
const numbers = new Map<string, number>();
const names: string[] = [];
const number = (path: string) => {
  let n = numbers.get(path);
  if (n === undefined) numbers.set(path, (n = names.push(path) - 1));
  return n;
};
let named = 0;
/**
 * What a followed program imported, and from where: named as each is asked for, since one that exits while it loads has modules no cache lists. bun asks only
 * for those written with their extension, so what it did load is told too (NS-777), and hs follows the imports each one has.
 */
const asked: [path: string, from: string][] = [];
let resolving = false; // resolving a name asks the same hook that fills `asked`
const loaded = (): string[] => asked.flatMap(([path, from]) => {
  if (/^(bun|node):/.test(path)) return [];
  resolving = true;
  try {
    const at = path.startsWith("/") ? path : Bun.resolveSync(path, from.startsWith("/") ? nodePath.dirname(from) : process.cwd());
    return /^(bun|node):/.test(at) || !at.startsWith("/") || at.endsWith("/[eval]") ? [] : [at];
  } catch {
    open.add(`imports ${path}, which was not found`);
    return [];
  } finally {
    resolving = false;
  }
});
/** `after`: the specs share a process, and the line before this one is what was seen up to this spec's first test. */
const line = (spec = Bun.main, after?: boolean) => {
  if (kid) return append(out, `${JSON.stringify({ modules: [...new Set([...loaded(), Bun.main, ...Object.keys(require.cache)])].filter((m) => m.startsWith("/") && m !== own && exists(m)), reads: [...reads], open: [...open] })}\n`);
  const modules = Object.keys(require.cache).filter((k) => k !== own).map(number);
  const by = ran && Object.entries(ran).map(([path, ends]) => [number(path), ...ends]);
  append(out, `${JSON.stringify({ spec, from: named, names: names.slice(named), modules, reads: [...reads], open: [...open], ran: by, after })}\n`);
  named = names.length;
};

/** The functions run since the last look: for each module, the end of the last function known in it, then the end of each that ran. */
let ran: Record<string, number[]> | undefined;
let coverage: { post(method: string, params?: object): Promise<any> } | undefined;
// A followed program is looked at module by module: what it ran cannot be asked for as it exits.
if (!kid) try {
  const { Session } = get("node:inspector/promises");
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  coverage = session;
} catch {
  // A bun that cannot say: a module is then looked at whole.
}
const look = async (): Promise<Record<string, number[]> | undefined> => {
  if (!coverage) return undefined;
  const found: Record<string, number[]> = {};
  for (const f of (await coverage.post("Profiler.takePreciseCoverage")).result as { url: string; functions: { ranges: { startOffset: number; endOffset: number; count: number }[] }[] }[]) {
    if (!f.url.startsWith("file://") || f.url.includes("/node_modules/")) continue;
    let last = 0;
    const ends: number[] = [];
    f.functions.forEach(({ ranges: [r] }, i) => {
      if (!i || !r) return; // the module itself
      last = Math.max(last, r.endOffset);
      if (r.count) ends.push(r.endOffset);
    });
    found[fileURLToPath(f.url)] = [last, ...ends];
  }
  return found;
};
const add = (to: Set<string>, what: string) => {
  if (to.has(what)) return;
  to.add(what);
  if (written) line(); // seen after the record was written: write it again, whole
};
const met = new Set<string>();
/** One read: how it looked (f: the path itself, l: the names in a directory, L: the names below it, p: a package.json as bun reads it,
 * t: its mode, and where it leads as a link), whether the path was there then (+ or -), and the absolute path. */
const saw = (how: "f" | "l" | "L" | "p" | "t", p: unknown) => {
  if (typeof p === "number" || p === undefined || p === null) return; // a descriptor: its open was seen
  try {
    const path = p instanceof URL ? fileURLToPath(p) : p instanceof Uint8Array ? new TextDecoder().decode(p) : String(p);
    const at = resolve(path.startsWith("file:") ? fileURLToPath(path) : path);
    if (met.has(how + at)) return;
    met.add(how + at);
    add(reads, `${how}${exists(at) ? "+" : "-"}${at}`);
  } catch {
    add(open, "a read whose path could not be told");
  }
};

/** `f` with `before` called first, and everything hung on `f` (promisify.custom, realpathSync.native) kept. */
const watched = (f: any, before: (args: any[]) => void) =>
  new Proxy(f, {
    apply: (t, self, a) => (before(a), Reflect.apply(t, self, a)),
    construct: (t, a, n) => (before(a), Reflect.construct(t, a, n)),
  });

const WRITES = /^(write|append|mkdir|mkdtemp|rm|unlink|rename|truncate|chmod|chown|lchown|lchmod|utimes|lutimes|symlink|close|fsync|fdatasync|watch|unwatch|createWriteStream|f[a-z]+Sync$|fstat|fchmod|fchown|futimes|ftruncate|read$|readSync|readv|openAsBlob$)/;
/** What a copy reads: the file, or the folder's names and every file below it. */
const copied = (from: unknown) => {
  saw("f", from);
  const at = from instanceof URL ? fileURLToPath(from) : String(from);
  const disk = get("node:fs");
  if (!disk.statSync(at, { throwIfNoEntry: false })?.isDirectory()) return;
  saw("L", at);
  for (const e of disk.readdirSync(at, { recursive: true, withFileTypes: true })) if (!e.isDirectory()) saw("f", `${e.parentPath}/${e.name}`);
};
const fsBefore = (name: string) => (a: any[]) => {
  if (/^(glob|globSync)$/.test(name)) return add(open, `calls fs.${name}`);
  if (/^cp(Sync)?$/.test(name)) return copied(a[0]);
  if (/^(readdir|opendir)/.test(name)) return saw(a[1]?.recursive ? "L" : "l", a[0]);
  saw("f", a[0]);
  // What these tell is not in what the file holds: a chmod or a link led elsewhere changes it.
  if (/^(l?stat|access|readlink|realpath)(Sync)?$/.test(name)) saw("t", a[0]);
};
const watchFs = (o: any) => {
  const w: any = { ...o };
  for (const n of Object.keys(o)) {
    if (typeof o[n] !== "function") continue;
    if (/^(File)?ReadStream$/.test(n) || n === "openAsBlob" || (/^[a-z]/.test(n) && !WRITES.test(n) && !n.startsWith("_"))) w[n] = watched(o[n], fsBefore(n));
  }
  return w;
};
const all = (o: any, why: string, only?: RegExp) => {
  const w: any = { ...o };
  for (const n of Object.keys(o)) if (typeof o[n] === "function" && (only ? only.test(n) : true)) w[n] = watched(o[n], () => add(open, why));
  return w;
};
/** Both doors: the live object (require, a default import) and the named imports. */
const put = (name: string, w: any) => {
  const live = get(`node:${name}`);
  for (const n of Object.keys(w)) if (n !== "default" && live[n] !== w[n]) try { live[n] = w[n]; } catch { add(open, `node:${name} could not be watched`); }
  if (!testing) return; // a named import of a program's own is made after this, from the live object
  const module = { ...w, default: live };
  testing.mock.module(`node:${name}`, () => module);
  testing.mock.module(name, () => module);
};

let starts = 0;
const real = get("node:fs").realpathSync as (path: string) => string;
const SETTINGS = ["bunfig.toml", ".env", ".env.local", ".env.development", ".env.production", ".env.test", "package.json", "tsconfig.json"];
/** Whether a command is this bun on one script (or on code given to it), and nothing else that would run beside it. */
const isScript = (cmd: string[], cwd: string, env: Record<string, string | undefined>): boolean => {
  const is = (path: string | null) => !!path && exists(path) && real(path) === real(process.execPath);
  const [name = "", ...args] = cmd;
  const program = name.includes("/") ? resolve(cwd, name) : Bun.which(name, { PATH: env.PATH ?? "", cwd });
  if (!program || !exists(program)) return false;
  if (is(program)) {
    if (/^(-e|--eval|-p|--print)$/.test(args[0] ?? "")) return args.length > 1;
    // `bun run` tells the program its package's version in the environment, where no read is seen.
    if (args[0] === "run") for (let d = cwd, shifted = args.shift(); shifted; d = nodePath.dirname(d)) {
      saw("f", nodePath.join(d, "package.json"));
      if (d === root || d === nodePath.dirname(d) || exists(nodePath.join(d, "package.json"))) break;
    }
    const script = args[0] ?? "";
    // A bare word may be a package's script, which is a shell command.
    return /^[^-].*[./]/.test(script) && !/\.(?![cm]?[jt]sx?$)\w+$/.test(script) && !!get("node:fs").statSync(resolve(cwd, script), { throwIfNoEntry: false })?.isFile();
  }
  const first = (get("node:fs").readFileSync(program) as Buffer).subarray(0, 200).toString("latin1").split("\n")[0]!;
  const by = /^#!\s*(?:\/usr\/bin\/env\s+bun|(\/\S*\/bun))\s*$/.exec(first);
  if (!by || !is(by[1] ?? Bun.which("bun", { PATH: env.PATH ?? "", cwd }))) return false;
  saw("f", program);
  return true;
};
const under = (path: string, dirs: string[]) => dirs.some((d) => path === d || path.startsWith(`${d}/`));
const temps = [...new Set([get("node:os").tmpdir(), "/tmp"].flatMap((d: string) => (exists(d) ? [resolve(d), real(d)] : [])))];
/** Whether a path is in a directory of the spec's own: a temporary one, not under the repository. */
const mine = (p: string) => under(resolve(p), temps) && !under(resolve(p), [root, real(root)]);
/** What git can be asked again: about the repository, and for a setting, which a test's setup asks before every spec (NS-879). proofs.ts has the same. */
const QUESTIONS = /^(ls-files|cat-file|rev-parse|rev-list|merge-base|status --porcelain|diff --quiet|config( --(global|local|system|null|bool|type=\w+))* --get(-all|-regexp)?)( |$)/;
/** Where git finds the user's settings: asked again, it is asked with those hs has. */
const SETTINGS_AT = ["HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM"];
/** What git does in a directory of the spec's own, reading nothing else. */
const OWN = new Set("init add commit config rev-parse status log show diff branch checkout switch tag rm mv merge reset ls-files cat-file merge-base rev-list symbolic-ref update-ref for-each-ref show-ref count-objects ls-tree grep blame worktree remote clean cherry cherry-pick revert rebase stash restore archive describe name-rev shortlog diff-tree diff-index hash-object write-tree commit-tree read-tree mktree update-index merge-tree merge-file apply fast-import fast-export gc prune pack-refs repack notes reflog".split(" "));
/** What git asks of another repository: followed where that one is named by its path. */
const OTHER = /^(clone|fetch|pull|push|ls-remote)$/;
/** A setting that has git run a program, or reach another place. */
const RUNS = /^(alias|credential|diff|difftool|merge|mergetool|filter|gpg|pager|sequence|uploadpack|url|http|include|includeif|browser|interactive)\.(?!(conflictstyle|ff|renames|algorithm|gpgsign|renamelimit|autostash|defaulttoupstream)\b)|^core\.(sshcommand|editor|pager|fsmonitor|hookspath|gitproxy|askpass|alternaterefscommand)\b/i;
/**
 * Git, where what it reads can be told: a question about the repository, kept to be asked again, or work in a temporary directory, which the spec made and
 * which reads the user's settings besides. Whether it was one of these.
 */
const isGit = (cmd: string[], cwd: string, env: Record<string, string | undefined>): boolean => {
  if (cmd[0] !== "git" || Object.keys(env).some((k) => /^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_.*|COMMON_DIR|NAMESPACE|EXTERNAL_DIFF|SSH.*|TRACE.*)$/.test(k))) return false;
  const args = cmd.slice(1);
  for (; args[0] === "-C" && args[1]; args.splice(0, 2)) cwd = resolve(cwd, args[1]);
  if (args[0] !== "init" && under(real(cwd), [real(root)])) {
    if (!QUESTIONS.test(args.join(" ")) || args.some((a) => /^--(textconv|filters|batch|stdin)/.test(a))) return false;
    if (args[0] === "config" && SETTINGS_AT.some((k) => env[k] !== env0[k])) return false;
    add(reads, `q${JSON.stringify([cwd, args])}`);
    return true;
  }
  while (args[0] === "-c" || args[0] === "-C") {
    const [how, what = ""] = args.splice(0, 2);
    if (how === "-C") cwd = resolve(cwd, what);
    else if (RUNS.test(what) && !/^core\.hookspath=(\/dev\/null)?$/i.test(what)) return false;
    else if (/=\//.test(what) && !under(what.slice(what.indexOf("=") + 1), [...temps, "/dev/null"])) return false;
  }
  const verb = args[0] ?? "";
  if (OTHER.test(verb) ? !args.some((a) => a.startsWith("/")) || args.some((a) => /:\/\/|^[\w.-]+@[\w.-]+:/.test(a)) : !OWN.has(verb)) return false;
  if (verb === "config" && args.some((a) => RUNS.test(a)) && !args.some((a) => /^--(get|list|unset)/.test(a))) return false;
  // Naming a remote's address reaches nothing; the rest of `remote` may.
  const named = verb === "remote" && /^(add|set-url)$/.test(args[1] ?? "") && !args.some((a) => /^(-\w*f|--f)/.test(a));
  if (verb === "remote" && !named && !(args.length === 1 || (args.length === 2 && args[1] === "-v") || /^(get-url|remove|rm|rename)$/.test(args[1] ?? ""))) return false;
  const paths = args.filter((a) => !(named && /^((https?|ssh|git):\/\/|[\w.-]+@[\w.-]+:)/.test(a))).flatMap((a) => /(?:^|=|:)(\/.*)$/.exec(a)?.[1] ?? []);
  if (args.some((a) => /(^|\/)\.\.(\/|$)/.test(a)) || !paths.every((p) => mine(p))) return false;
  if (args[0] === "init" ? !(mine(cwd) || paths.length) : !mine(cwd)) return false;
  // A hook is another program.
  const hooks = `${cwd}/.git/hooks`;
  if (exists(hooks) && (get("node:fs").readdirSync(hooks) as string[]).some((h) => !h.endsWith(".sample"))) return false;
  if (env.GIT_TEMPLATE_DIR) saw("L", env.GIT_TEMPLATE_DIR);
  for (const f of [env.GIT_CONFIG_SYSTEM, ...(env.GIT_CONFIG_GLOBAL ? [env.GIT_CONFIG_GLOBAL] : [".gitconfig", ".config/git/config"].map((f) => `${env.HOME}/${f}`))]) if (f) saw("f", f);
  return true;
};
/** Programs of the system's that read only what their arguments name; the first ones the shell has of its own. */
const BUILTINS = /^(echo|true|false|exit|test)$/;
/** What would have a shell read something its line does not say. */
const BENT = /^(BASH_ENV|ENV|SHELLOPTS|BASH_FUNC_.*)$/;
/** Whether a path stays in the spec's own directory: no ".." and no link on the way, which could lead back into the repository. */
const within = (cwd: string, path: string) => {
  let at = resolve(cwd, path);
  if (/(^|\/)\.\.(\/|$)/.test(path) || !mine(at)) return false;
  for (; !temps.includes(at) && at !== "/"; at = nodePath.dirname(at)) if (get("node:fs").lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  return true;
};
/** Whether a program found in the PATH is the system's: it, or what it is a link to, is where only the system puts programs. Ubuntu 26.04 has links there to
 * its coreutils in /usr/lib, and a folder in the PATH may be a link to /usr/bin. */
const isSystems = (program: string | null): boolean => !!program && [program, real(program)].some((p) => /^(\/usr)?\/bin\/[^/]+$/.test(p));
/**
 * The files one such program would read or make, all in the spec's own directory; undefined when it cannot be told. No other is taken, and no option that is
 * not named here: each more is a way to read what was not said.
 */
const filesOf = ([name = "", ...args]: string[], cwd: string, env: Record<string, string | undefined>, shell: boolean): string[] | undefined => {
  if (!(shell && BUILTINS.test(name))) {
    const program = /^[a-z]+$/.test(name) ? Bun.which(name, { PATH: env.PATH ?? "", cwd }) : null;
    if (!isSystems(program)) return undefined; // one of the spec's own by that name
  }
  const numbers = (a: string[]) => (a.every((n) => /^\d+(\.\d+)?$/.test(n)) ? [] : undefined);
  if (/^(echo|true|false)$/.test(name)) return [];
  if (/^(sleep|seq|exit)$/.test(name)) return numbers(args);
  if (name === "head") return args[0] === "-c" && args.length === 2 ? numbers(args.slice(1)) : undefined; // of what is piped to it
  if (!/^(cat|test|touch|mkdir)$/.test(name)) return undefined;
  const flag = name === "test" ? /^-[def]$/ : name === "mkdir" ? /^-p$/ : undefined;
  const files = flag?.test(args[0] ?? "") ? args.slice(1) : args;
  if (name === "test" && (files === args || files.length !== 1)) return undefined;
  return files.every((f) => !f.startsWith("-") && within(cwd, f)) ? files : undefined;
};
/** A word, a quoted text with nothing in it for the shell to work out, a joint between commands, or a redirection of what is written. */
const TOKEN = /(\s+)|(&&|\|\||;|\|)|(\d?>&\d|\d?>>?)|'([^']*)'|"([^"$`\\]*)"|([\w.,:\/=+@%^-]+)/y;
/** A shell line as its commands and the files it writes; undefined when it has anything else: expansion, a glob, a substitution, a group, input from a file. */
const commandsOf = (line: string): { commands: string[][]; written: string[] } | undefined => {
  if (/[\n\r]/.test(line)) return undefined;
  const commands: string[][] = [[]];
  const written: string[] = [];
  let word: string | undefined;
  let to = false; // the next word names the file written
  const end = () => {
    if (word === undefined) return;
    (to ? written : commands.at(-1)!).push(word);
    [word, to] = [undefined, false];
  };
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < line.length) {
    const t = TOKEN.exec(line);
    if (!t) return undefined;
    const [, space, joint, redirect, single, double, bare] = t;
    if (space === undefined && joint === undefined && redirect === undefined) {
      // `2>` is one thing only where it starts a word.
      if (bare && /^\d$/.test(bare) && word === undefined && line[TOKEN.lastIndex] === ">") return undefined;
      word = (word ?? "") + (single ?? double ?? bare);
      continue;
    }
    end();
    if (space !== undefined) continue;
    if (to) return undefined;
    if (joint) commands.push([]);
    else if (redirect && !redirect.includes("&")) to = true;
  }
  end();
  return !to && commands.every((c) => c.length && !c[0]!.includes("=")) ? { commands, written } : undefined;
};
/**
 * A program of the system's, or a shell line of them, in a directory of the spec's own: what it reads there the spec made. A line may have one bun, which is
 * followed: with two, one's record would be taken for both.
 */
const isPlain = (cmd: string[], cwd: string, env: Record<string, string | undefined>): "plain" | "bun" | undefined => {
  if (!mine(real(cwd)) || Object.keys(env).some((k) => BENT.test(k) && env[k] !== undefined)) return undefined;
  if (cmd[0] !== "sh") return filesOf(cmd, cwd, env, false) ? "plain" : undefined;
  const sh = Bun.which("sh", { PATH: env.PATH ?? "", cwd });
  const line = cmd[1] === "-c" && isSystems(sh) ? commandsOf(cmd[2] ?? "") : undefined;
  if (!line || !line.written.every((f) => f === "/dev/null" || within(cwd, f))) return undefined;
  let buns = 0;
  const files: string[] = [];
  for (const c of line.commands) {
    if (c[0] === "bun") {
      if (++buns > 1 || !isScript(c, cwd, env)) return undefined;
    } else {
      const its = filesOf(c, cwd, env, true);
      if (!its) return undefined;
      files.push(...its);
    }
  }
  // Beside a bun, what is read has to be there already and nothing is written: the bun could make a link of one, and a bunfig written for it would be passed over.
  if (buns && (!files.every((f) => exists(resolve(cwd, f))) || line.written.some((f) => f !== "/dev/null"))) return undefined;
  return buns ? "bun" : "plain";
};
/** The arguments of Bun.spawn, with the program followed where it can be; else the reason is kept, and they are as they were. */
const following = (a: any[]): any[] => {
  starts++;
  const given = (Array.isArray(a[0]) ? a[1] : a[0]) ?? {};
  const env: Record<string, string | undefined> = given.env ?? env0;
  const as = (e: object) => (Array.isArray(a[0]) ? [a[0], { ...given, env: e }] : [{ ...given, env: e }]);
  try {
    const cwd = resolve(given.cwd instanceof URL ? fileURLToPath(given.cwd) : String(given.cwd ?? "."));
    const cmd = (Array.isArray(a[0]) ? a[0] : given.cmd).map(String);
    if (isGit(cmd, cwd, env)) return kid && !given.env ? as(env) : a;
    const plain = isPlain(cmd, cwd, env);
    if (plain === "plain") return kid && !given.env ? as(env) : a;
    // The repository's own settings are in kid.toml, with this file first; another directory's would load before it.
    const settings = cwd === root ? "kid.toml" : exists(`${cwd}/bunfig.toml`) ? undefined : "bare.toml";
    if (settings && !/\s/.test(dir) && (plain === "bun" || isScript(cmd, cwd, env))) {
      const name = crypto.randomUUID();
      add(reads, `k${name}`);
      return as({ ...env, HAYSTACK_READS: dir, HAYSTACK_READS_OF: name, HAYSTACK_READS_ROOT: root, ...(revision ? { HAYSTACK_READS_REVISION: revision } : {}), BUN_OPTIONS: `--config=${dir}/${settings}${env.BUN_OPTIONS ? ` ${env.BUN_OPTIONS}` : ""}` });
    }
  } catch {} // told as any other
  const [name, first] = [Array.isArray(a[0]) ? a[0] : given.cmd].flat().map(String);
  add(open, `starts another process (${nodePath.basename(name ?? "")}${/^[\w./-]{1,40}$/.test(first ?? "") ? ` ${first}` : ""})`);
  // bun gives a process the environment it was itself started with, which here still holds hs's words.
  return kid && !given.env ? as(env) : a;
};
/** node's ways of starting a process all go through Bun.spawn; one that did not was not looked at. */
const through = (f: any) => new Proxy(f, {
  apply: (t, self, a) => {
    const before = starts;
    try {
      return Reflect.apply(t, self, a);
    } finally {
      if (starts === before) add(open, "starts another process");
    }
  },
});

const fsp = watchFs(get("node:fs/promises"));
const fs = watchFs(get("node:fs"));
put("fs/promises", fsp);
put("fs", { ...fs, promises: get("node:fs/promises") });
const cp = { ...get("node:child_process") };
for (const n of Object.keys(cp)) if (/^(spawn|exec|fork)/.test(n)) cp[n] = through(cp[n]);
put("child_process", cp);
put("worker_threads", all(get("node:worker_threads"), "starts a worker", /^Worker$/));
for (const n of ["http", "https"]) put(n, all(get(`node:${n}`), "uses the network", /^(request|get|createServer)$/));
for (const n of ["net", "tls"]) put(n, all(get(`node:${n}`), "uses the network", /^(connect|createConnection|createServer)$/));

const B = Bun as any;
const set = (o: any, n: string, w: unknown) => { try { o[n] = w; } catch { add(open, `${n} could not be watched`); } };
for (const n of ["spawn", "spawnSync"]) set(B, n, new Proxy(B[n], { apply: (t, self, a) => Reflect.apply(t, self, following(a)) }));
set(B, "$", watched(B.$, () => add(open, "starts another process")));
for (const n of ["serve", "connect", "listen", "udpSocket"]) if (B[n]) set(B, n, watched(B[n], () => add(open, "uses the network")));
if (B.build) set(B, "build", watched(B.build, () => add(open, "calls Bun.build")));
for (const n of ["file", "mmap"]) set(B, n, watched(B[n], (a) => saw("f", a[0])));
set(B, "FileSystemRouter", watched(B.FileSystemRouter, () => add(open, "calls Bun.FileSystemRouter")));
set(globalThis, "fetch", watched(globalThis.fetch, () => add(open, "uses the network")));
for (const n of ["WebSocket", "Worker"]) if ((globalThis as any)[n]) set(globalThis, n, watched((globalThis as any)[n], () => add(open, n === "Worker" ? "starts a worker" : "uses the network")));

const patterns = new WeakMap<object, string>();
const Glob = B.Glob;
set(B, "Glob", new Proxy(Glob, { construct: (t, a, n) => { const g = Reflect.construct(t, a, n); patterns.set(g, String(a[0])); return g; } }));
for (const n of ["scan", "scanSync"]) {
  const real = Glob.prototype[n];
  Glob.prototype[n] = function (this: object, o?: any) {
    const pattern = patterns.get(this);
    if (pattern === undefined) add(open, "scans a glob made before the recorder");
    else add(reads, `g${JSON.stringify([resolve(typeof o === "string" ? o : (o?.cwd ?? ".")), pattern, typeof o === "object" && o ? { ...o, cwd: undefined } : {}])}`);
    return real.call(this, o);
  };
}

const sqlite = require("bun:sqlite");
const Database = watched(sqlite.Database, (a) => { if (a[0] !== undefined && a[0] !== "" && a[0] !== ":memory:" && !mine(String(a[0]))) add(open, "opens a database file"); });
if (testing) testing.mock.module("bun:sqlite", () => ({ ...sqlite, Database, default: Database }));
else [sqlite.Database, sqlite.default] = [Database, Database];

if (!testing) {
  // Of package.json bun reads only what finds modules; one the program opens itself is seen as any file is.
  for (const s of SETTINGS) saw(s === "package.json" ? "p" : "f", s);
  Bun.plugin({ name: "haystack-reads", setup: (b) => void b.onResolve({ filter: /.*/ }, (a) => {
    if (resolving) return undefined;
    asked.push([a.path, a.importer]);
    if (written) line();
    return undefined;
  }) });
  process.on("exit", () => {
    written = true;
    line();
  });
} else if (process.env.HAYSTACK_READS_SHARED) {
  let spec: string | undefined;
  let after = false;
  const put = async () => {
    ran = await look();
    line(spec, after);
    after = true;
    [reads, open] = [new Set(), new Set()];
    met.clear();
  };
  testing.beforeEach(async () => {
    if (spec !== undefined && spec !== Bun.main) await put();
    spec = Bun.main;
  });
  testing.afterAll(async () => {
    if (spec !== undefined) await put();
  });
} else {
  testing.afterAll(async () => {
    ran = await look();
    written = true;
    line();
  });
}
