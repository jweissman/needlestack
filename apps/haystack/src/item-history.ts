// What happened to a register item, from where a repository already keeps it (NS-680, docs/decisions/2026-12-21-a-warehouse-of-facts.md).
//
// Three sources the warehouse had not read. A provider's register at past commits: `hs facts refresh register` runs the provider there, in throwaway
// worktrees, and keeps what changed from one to the next (the mirror of it is the source, as with GitHub). The commits whose subject names an item. And the
// numbers a repository keeps in JSON files it commits: ratchet baselines, test timings.

import type { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { gitOk } from "./git.ts";
import { commonDirOf, prefetch, recordsIn, refShaFromFiles } from "./gitmemo.ts";
import { allCapabilities, parseAtlas } from "./atlas.ts";
import { blobs, fetchVersions, git, isPartial, openOf, registerKey, registerVersions, replay, rowOf, sameRow, transitions, versionsTo, type Row, type Version } from "./history.ts";
import { trunkOf, trunkRefJob, trunkTip } from "./git-trunk.ts";
import { writeAtomic } from "./lock.ts";
import { providersOf, readManifest, type ProviderConfig } from "./providers.ts";
import { expandSources, providerRows } from "./register.ts";
import { normalize } from "./register-parse.ts";
import { CODE_ONLY } from "./source-reads.ts";
import { prepareWorktree } from "./worktree.ts";

interface Kept { version: 1; chain: Version[]; /** Commits at which the provider gave no register: not asked again. */ failed: string[] }

export const registerMirror = (root: string, name: string): string | undefined => {
  const common = commonDirOf(root);
  return common && join(recordsIn(common, root), "mirror", "register", `${name}.json.gz`);
};
const readKept = (path: string): Kept => {
  try {
    const k = JSON.parse(gunzipSync(readFileSync(path)).toString("utf8")) as Kept;
    if (k.version === 1) return k;
  } catch {}
  return { version: 1, chain: [], failed: [] };
};
/** The register's versions as its provider gave them, oldest first; none before the first refresh. */
export const providedVersions = (root: string, name: string): Version[] => {
  const path = registerMirror(root, name);
  return path && existsSync(path) ? readKept(path).chain : [];
};
/** The providers the register is read through. */
export const registerProviders = (register: HaystackConfig["register"]): string[] => (register?.sources ?? []).filter((s) => s.startsWith("provider:")).map((s) => s.slice("provider:".length));

/**
 * The register's past wherever it is kept, oldest first (NS-811): git's versions of its files, and what its providers were asked for
 * (hs facts refresh register). Each source's versions change ids of their own, so together they are one past, in order of time.
 */
export async function pastOf(root: string, config: HaystackConfig): Promise<Version[]> {
  const names = registerProviders(config.register);
  if (!names.length) return registerVersions(root, config.register);
  const files = (config.register?.sources ?? []).some((s) => !s.startsWith("provider:")) ? await registerVersions(root, config.register) : [];
  const kept = [files, ...names.map((n) => providedVersions(root, n))].filter((c) => c.length);
  if (kept.length < 2) return kept[0] ?? [];
  const open = kept.map(() => 0);
  return kept.flatMap((c, from) => c.map((v) => ({ v, from }))).sort((a, b) => Date.parse(a.v.at) - Date.parse(b.v.at)).map(({ v, from }) => {
    open[from] = v.open;
    return { ...v, open: open.reduce((n, k) => n + k, 0) };
  });
}

/** What of a repository a provider's register depends on, as git pathspecs; none where it does not say, and then any commit may change it. */
const inputsOf = (p: ProviderConfig): string[] => (p.inputs?.length ? ["--", ...p.inputs.map((i) => (i.startsWith("!") ? `:(exclude,glob)${i.slice(1)}` : `:(glob)${i}`))] : []);

/**
 * The register as its providers gave it at `rev` (NS-802): the version kept for the last commit up to there that could have changed it. Where none is
 * kept, `unread` names the provider: nobody knows what was in it, which is not that nothing was.
 */
export async function providedAt(root: string, config: HaystackConfig, rev: string): Promise<{ rows: Row[]; unread?: string }> {
  const rows: Row[] = [];
  const names = registerProviders(config.register);
  for (const [name, p] of providersOf(config).filter(([n]) => names.includes(n))) {
    const versions = providedVersions(root, name);
    const sha = versions.length ? (await git(root, ["log", "--first-parent", "-n1", "--format=%H", rev, ...inputsOf(p)])).out.trim() : "";
    const upTo = sha ? versions.findIndex((v) => v.sha === sha) : -1;
    if (upTo < 0) return { rows: [], unread: name };
    rows.push(...replay(versions.slice(0, upTo + 1)).values());
  }
  return { rows };
}

const TIMEOUT_MS = 120_000;
async function shell(command: string, cwd: string, ms: number): Promise<string | undefined> {
  const p = Bun.spawn(["sh", "-c", command], { cwd, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: ms, killSignal: "SIGKILL" });
  const out = await new Response(p.stdout).text();
  return (await p.exited) === 0 ? out : undefined;
}

/** What each new version changed, given every version's rows in order: those kept replayed, those just read whole. */
function chained(order: { sha: string; at: string; subject: string }[], chain: Version[], read: Map<string, Map<string, Row>>): Version[] {
  const out: Version[] = [];
  const was = new Map<string, Row>(); // the kept chain, as far as it has been replayed
  const known = new Map(chain.map((v) => [v.sha, v]));
  let before = new Map<string, Row>();
  for (const c of order) {
    const old = known.get(c.sha);
    if (old) {
      for (const id of old.gone) was.delete(id);
      for (const r of old.changed) was.set(r.id, r);
    }
    const now = old ? new Map(was) : read.get(c.sha)!;
    const changed = [...now.values()].filter((r) => { const b = before.get(r.id); return !b || !sameRow(b, r); });
    out.push({ ...c, changed, gone: [...before.keys()].filter((id) => !now.has(id)), open: openOf(now.values()), ...(out.length ? {} : { boundary: true }) });
    before = now;
  }
  return out;
}

export interface Refreshed { ok: boolean; lines: string[]; /** Versions came that were passed over before: they are to be read again. */ reread?: boolean }

interface Read { sha: string; at: string; subject: string }
/** How far back to ask, and how finely: the newest so many commits, or the last one of each of so many days. */
export interface Reach { commits?: number; days?: number }
const COMMITS = 50;
const DAYS = 14;

/** The last commit of each day, in UTC as the tables have it, of commits given oldest first. */
export const dayEnds = (log: Read[]): Read[] => log.filter((c, k) => new Date(c.at).toISOString().slice(0, 10) !== (log[k + 1] && new Date(log[k + 1]!.at).toISOString().slice(0, 10)));

/** The versions that are read, of all the commits there were: one that stands for several says so, as what changed in it may be the work of any (NS-1006). */
export function spanning(log: Read[], read: (sha: string) => boolean, failed: Set<string>): Read[] {
  let last: string | undefined;
  let between = 0;
  return log.flatMap((c) => {
    if (!failed.has(c.sha)) between++;
    if (!read(c.sha)) return [];
    const said = last && between > 1 ? { ...c, subject: `one of ${between} commits since ${last.slice(0, 9)}` } : c;
    [last, between] = [c.sha, 0];
    return [said];
  });
}

/**
 * Asks each provider of the register what it said at past trunk commits that touched its inputs, those not yet asked about. Unless it is told how
 * far: at the newest 50, and where those are less than two weeks, at the last of each day of two weeks. On Kyrie 50 commits were two hours (NS-1006).
 */
export async function refreshRegister(root: string, config: HaystackConfig, reach: Reach = {}): Promise<Refreshed> {
  const names = registerProviders(config.register);
  if (!names.length) {
    if (!isPartial(root)) return { ok: true, lines: ["the register is read from files here, so its history is already in git: nothing to refresh"] };
    const files = [...new Set([...expandSources(root, config.register?.sources), ...countedFiles(config).map((f) => f.file)])];
    const got = await fetchVersions(root, files, trunkTip(root, config.land?.trunk));
    if (!got.ok) return { ok: false, lines: [`could not fetch the versions this partial clone leaves out: ${got.why}; what is here is still read`] };
    return { ok: true, reread: got.fetched > 0, lines: [got.fetched ? `fetched ${got.fetched} versions of ${files.length} files this partial clone had left out` : "every version is here already: nothing to refresh"] };
  }
  const lines: string[] = [];
  let ok = true;
  for (const [name, p] of providersOf(config).filter(([n]) => names.includes(n))) {
    const path = registerMirror(root, name);
    if (!path) return { ok: false, lines: ["not a git repository, so hs keeps no history here"] };
    const done = await refreshOne(root, config, name, p, path, reach);
    ok &&= done.ok;
    lines.push(...done.lines);
  }
  return { ok, lines };
}

async function refreshOne(root: string, config: HaystackConfig, name: string, p: ProviderConfig, path: string, reach: Reach): Promise<Refreshed> {
  const kept = readKept(path);
  const have = new Set([...kept.chain.map((v) => v.sha), ...kept.failed]);
  const tip = trunkTip(root, config.land?.trunk);
  const logOf = async (...how: string[]): Promise<Read[] | undefined> => {
    const log = await git(root, ["log", "--first-parent", "--format=%H%x09%cI%x09%s", ...how, ...inputsOf(p)]);
    return log.ok ? log.out.split("\n").filter(Boolean).reverse().map((l) => { const [sha, at, ...s] = l.split("\t"); return { sha: sha!, at: at!, subject: s.join("\t") }; }) : undefined;
  };
  const days = reach.days ?? (reach.commits ? 0 : DAYS);
  let log = days ? await logOf(`--since=${new Date(Date.now() - days * 86_400_000).toISOString()}`, tip) : [];
  const daily = !!log && (!!reach.days || log.length > COMMITS);
  if (log && !daily) log = await logOf(`-n${reach.commits ?? COMMITS}`, tip);
  if (!log) return { ok: false, lines: [`${name}: git log failed`] };
  const window = daily ? dayEnds(log) : log;
  const reading = daily ? `the last commit of each of ${window.length} days` : `the newest ${window.length} commits`;
  const wanted = window.filter((c) => !have.has(c.sha));
  if (!wanted.length) return { ok: true, lines: [`${name}: ${reading} that could change the register ${daily ? "is" : "are"} here already`] };
  const began = performance.now();
  const read = new Map<string, Map<string, Row>>();
  const failed: string[] = [];
  const temp = mkdtempSync(join(tmpdir(), "hs-register-"));
  const workers = Math.min(4, Math.max(1, availableParallelism() >> 1), wanted.length);
  let problem: string[] | undefined;
  try {
    // Each worker walks a run of neighbouring commits, so that a checkout changes few files.
    const share = Math.ceil(wanted.length / workers);
    const walks = Array.from({ length: workers }, (_, k) => ({ wt: join(temp, String(k)), mine: wanted.slice(k * share, (k + 1) * share) })).filter((w) => w.mine.length);
    // One after another: git worktree add reads its siblings, and dies on one that is half written (NS-689).
    for (const { wt, mine } of walks) if (!(await git(root, ["worktree", "add", "--detach", "-q", wt, mine[0]!.sha])).ok) problem = ["could not add a worktree"];
    if (!problem) await Promise.all(walks.map(async ({ wt, mine }) => {
      // What setup made at one commit need not suit one of another day: Kyrie's generated files then failed the provider, or were old. And where setup
      // cannot be run at an old commit, that one gives no register, and the others still do (NS-1006).
      let ready = false;
      const prepare = () => {
        const did = prepareWorktree(root, wt, { link: config.adopt?.link, setup: config.adopt?.setup });
        if (!did.ok) problem = did.problem;
        return (ready = did.ok);
      };
      const ask = () => shell(p.command!, wt, p.timeout ?? TIMEOUT_MS);
      const links = (config.adopt?.link ?? []).flatMap((l) => ["-e", l.replace(/\/+$/, "")]);
      for (const c of mine) {
        await git(wt, ["checkout", "-qf", "--detach", c.sha]);
        await git(wt, ["clean", "-fdq", ...links]);
        // A commit that gives no register is never asked again, so one bad moment (a full machine, an old setup) is not taken for its answer.
        const text = ((ready && !daily) || prepare() ? await ask() : undefined) ?? (prepare() ? await ask() : undefined);
        const items = text === undefined ? undefined : readManifest(name, text, c.sha).items;
        if (!items) failed.push(c.sha);
        else read.set(c.sha, new Map(normalize((await providerRows("", `provider:${name}`, { [name]: items }))!, config.register).items.map((i) => [i.id, rowOf(i)])));
      }
    }));
  } finally {
    for (let k = 0; k < workers; k++) gitOk(root, "worktree", "remove", "--force", join(temp, String(k)));
    rmSync(temp, { recursive: true, force: true });
    gitOk(root, "worktree", "prune");
  }
  if (problem && !read.size) return { ok: false, lines: [`${name}: a throwaway worktree could not be made ready: ${problem.join("; ")}`] };
  // Every commit since the oldest that is kept, so that each version knows how many it stands for.
  const oldest = kept.chain[0]?.sha;
  const since = oldest && !log.some((c) => c.sha === oldest) ? await logOf(`${oldest}..${tip}`) : undefined;
  const all = since && since.length >= log.length ? [{ sha: oldest!, at: kept.chain[0]!.at, subject: kept.chain[0]!.subject }, ...since] : log;
  const inLog = new Set(all.map((c) => c.sha));
  const was = new Set(kept.chain.map((v) => v.sha));
  const order = [...kept.chain.filter((v) => !inLog.has(v.sha)).map(({ sha, at, subject }) => ({ sha, at, subject })), ...spanning(all, (sha) => read.has(sha) || was.has(sha), new Set([...kept.failed, ...failed]))];
  const chain = chained(order, kept.chain, read);
  mkdirSync(dirname(path), { recursive: true });
  await writeAtomic(path, gzipSync(JSON.stringify({ version: 1, chain, failed: [...kept.failed, ...failed] } satisfies Kept)));
  return {
    ok: read.size > 0,
    lines: [
      `${name}: read the register at ${read.size} commit${read.size === 1 ? "" : "s"} in ${((performance.now() - began) / 1000).toFixed(0)} s; ${chain.length} are kept, ${chain[0]?.at.slice(0, 10) ?? "none"} to ${chain.at(-1)?.at.slice(0, 10) ?? "none"}`,
      ...(failed.length ? [`${name}: it gave no register at ${failed.length} of them (first ${failed[0]!.slice(0, 9)}); they are not asked again`] : []),
    ],
  };
}

const ID = /(?<![\w-])[A-Z][A-Z0-9]*-\d+(?![\w-])/g;
export interface TrunkCommit { sha: string; at: string; subject: string; changes: [path: string, added: number | null, removed: number | null][] }

/**
 * The commits since `from` (all of them, without it) and the files each changed; a merge says nothing of its own. A partial clone may not hold the
 * old versions, and counting their lines would fetch them all: there the files are named and the lines are not known. Nor are they for a file that is
 * not code: in Kyrie's 9,712 commits counting those took 40 s of 43, and nothing asks (NS-935).
 */
export async function trunkCommits(root: string, from: string | undefined, to: string): Promise<TrunkCommit[]> {
  const partial = isPartial(root);
  const common = commonDirOf(root);
  const attributes = common && join(common, "haystack", "code-only.attributes");
  if (attributes && !partial) {
    mkdirSync(dirname(attributes), { recursive: true });
    await writeAtomic(attributes, CODE_ONLY);
  }
  const quick = attributes && !partial ? ["-c", `core.attributesFile=${attributes}`, "-c", "core.deltaBaseCacheLimit=512m"] : [];
  const log = await git(root, [...quick, "log", partial ? "--name-only" : "--numstat", "--no-renames", "-z", "--format=%x01%H%x09%cI%x09%s%x02", from ? `${from}..${to}` : to, "--"]);
  return log.out.split("\u0001").filter((c) => c.includes("\u0002")).map((c) => {
    const [head, files] = c.split("\u0002") as [string, string];
    const [sha, at, ...subject] = head.split("\t");
    const changes = files.split("\0").map((l) => l.trim()).filter(Boolean).map((l): TrunkCommit["changes"][number] => {
      const m = partial ? null : /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(l);
      return m ? [m[3]!, m[1] === "-" ? null : Number(m[1]), m[2] === "-" ? null : Number(m[2])] : [l, null, null];
    });
    return { sha: sha!, at: at!, subject: subject.join("\t"), changes };
  });
}

/** What a subject names, or anything that is written like an item. */
export const named = (subject: string): string[] => [...new Set(subject.match(ID) ?? [])];

/** The items a subject starts with: those the commit is the work of ("NS-1 NS-2: …"), not those it mentions. */
export const leading = (subject: string): string[] => named(/^(?:[A-Z][A-Z0-9]*-\d+(?:[\s,&+]+|(?=\W|$)))+/.exec(subject)?.[0] ?? "");

/** Every number in a JSON value by its path; `.value` at an end is left out, since {"value": 3} is how a kept number is usually written. */
export function numbersIn(v: unknown, at = "", out = new Map<string, number>()): Map<string, number> {
  if (typeof v === "number") out.set(at.replace(/(^|\.)value$/, ""), v);
  else if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) numbersIn(x, at ? `${at}.${k}` : k, out);
  return out;
}

/** The committed JSON files whose numbers are kept over time: the ratchets' baselines and sources, and those [facts] numbers names. */
export const numberFiles = (config: HaystackConfig): string[] =>
  [...new Set([...Object.values(config.ratchet ?? {}).flatMap((r) => [r.baseline, r.source]).filter((p) => p?.endsWith(".json")) as string[], ...(config.facts?.numbers ?? [])])].sort();

/** How many pins each capability of a feature map has (NS-652): a capability with none counts 0, so its first pin is a move from 0. */
export function pinCounts(text: string, file: string): Map<string, number> {
  return new Map([...allCapabilities(parseAtlas(text, file).atlas)].map(([id, { cap }]) => [id, cap.pins?.length ?? 0]));
}

/** The committed files read at every version: the kept numbers, and the authored feature map's pins. */
const countedFiles = (config: HaystackConfig) => [
  ...numberFiles(config).map((file) => ({ file, table: "number_event" as const, source: `git:${file}`, count: (text: string) => numbersIn(JSON.parse(text)) })),
  ...(config.atlas?.source ? [config.atlas.source] : []).map((file) => ({ file, table: "pin_event" as const, source: `git:pins:${file}`, count: (text: string) => pinCounts(text, file) })),
];

/** Git gives a commit's time with its author's offset; every other log here writes UTC, and SQL compares them as text (NS-892). */
const UTC = "strftime('%Y-%m-%dT%H:%M:%fZ', ?)";

/**
 * Adds the events of a register's versions to the warehouse. Where they are `all` that is kept and begin in the middle, what
 * the first already held is `there`: nobody knows when it was filed, but it was by then (NS-822).
 */
export function putEvents(db: Database, source: string, versions: Version[], all = false): void {
  const put = db.prepare(`insert into item_event values (?, ?, ?, ?, ?, ${UTC}, ?, ?, ?, ?)`);
  if (all) for (const v of versions.slice(0, 1)) if (v.boundary) for (const r of v.changed) put.run(source, r.id, "there", null, null, v.at, v.sha, r.kind, r.what, v.subject);
  for (const e of transitions(versions).events) put.run(source, e.id, e.change, e.from, e.to, e.at, e.sha, e.kind, e.what, e.subject);
}

/** Brings the trunk's commits, the files they changed, the items they name, what happened to the register's items and the numbers they moved up to the trunk. Each file and the log remember the commit they were read to; history that was rewritten is read again. */
export async function readTrunk(root: string, config: HaystackConfig, known: Map<string, { head: string }>): Promise<(db: Database, now: string) => void> {
  await prefetch(root, trunkRefJob(trunkOf(root, config.land?.trunk))); // it may have been asked already
  const tip = trunkTip(root, config.land?.trunk);
  const to = refShaFromFiles(root, `refs/heads/${tip}`) ?? refShaFromFiles(root, `refs/remotes/${tip}`) ?? (await git(root, ["rev-parse", "--verify", "--quiet", tip])).out.trim();
  if (!to) return () => {};
  // Usually nothing moved, and then git is asked nothing more: whether a commit is its own ancestor took 250 ms in a clone with 1,131 packs (NS-709).
  const since = new Map<string, boolean>();
  const from = async (source: string) => {
    const had = known.get(source)?.head;
    if (!had) return undefined;
    if (!since.has(had)) since.set(had, had === to || (await git(root, ["merge-base", "--is-ancestor", had, to])).ok);
    return since.get(had) ? had : undefined;
  };
  const LOG = "git:log";
  // The register's source also remembers what its rows were read with: "<commit> <key>".
  const REGISTER = "git:register";
  const [read, key] = known.get(REGISTER)?.head.split(" ") ?? [];
  const wanted = config.register ? registerKey(root, config.register) : "";
  const had = key === wanted && read && (read === to || await git(root, ["merge-base", "--is-ancestor", read, to]).then((r) => r.ok)) ? read : undefined;
  const versions = !config.register || had === to ? [] : await versionsTo(root, config.register, to, had);
  const start = await from(LOG);
  const commits = start === to ? [] : await trunkCommits(root, start, to);
  const files = await Promise.all(countedFiles(config).map(async ({ file, table, source, count }) => {
    const had = await from(source);
    if (had === to) return undefined;
    const log = await git(root, ["log", "--reverse", "--format=%H%x09%cI", had ? `${had}..${to}` : to, "--", file]);
    const versions = log.out.split("\n").filter(Boolean).map((l) => l.split("\t") as [string, string]);
    const texts = versions.length ? await blobs(root, [...(had ? [had] : []), ...versions.map(([sha]) => sha)].map((sha) => `${sha}:${file}`)) : [];
    let was = new Map<string, number>();
    const rows: [string, string, number | null, number | null, string, string][] = [];
    const read = (text: string | undefined) => { try { return text === undefined ? new Map<string, number>() : count(text); } catch { return undefined; } };
    if (had) was = read(texts.shift()) ?? was;
    versions.forEach(([sha, at], k) => {
      const now = read(texts[k]);
      if (!now?.size) return; // nothing to count at that commit, or a partial clone that does not hold it
      for (const [name, value] of now) if (was.get(name) !== value) rows.push([file, name, was.get(name) ?? null, value, at, sha]);
      for (const [name, value] of was) if (!now.has(name)) rows.push([file, name, value, null, at, sha]);
      was = now;
    });
    return { source, table, fresh: !had, rows };
  }));
  return (db, now) => {
    const keep = db.prepare("insert or replace into source (path, bytes, head, read_at) values (?, ?, ?, ?)");
    if (start !== to) {
      if (!start) for (const t of ["item_commit", "trunk_commit", "file_change"]) db.run(`delete from ${t}`);
      const put = db.prepare(`insert into trunk_commit values (?, ?, ${UTC}, ?)`);
      const item = db.prepare(`insert into item_commit values (?, ?, ?, ${UTC}, ?, ?)`);
      const change = db.prepare(`insert into file_change values (?, ?, ${UTC}, ?, ?, ?)`);
      for (const c of commits) {
        put.run(LOG, c.sha, c.at, c.subject);
        const own = new Set(leading(c.subject));
        for (const id of named(c.subject)) item.run(LOG, id, c.sha, c.at, c.subject, Number(own.has(id)));
        for (const f of c.changes) change.run(LOG, c.sha, c.at, ...f);
      }
      keep.run(LOG, 0, to, now);
    }
    if (!config.register || had !== to) {
      if (!had) db.run("delete from item_event where source = ?", [REGISTER]);
      putEvents(db, REGISTER, versions.map((v) => ({ ...v, sha: v.sha.slice(0, 7) })));
      const before = had ? (db.query("select bytes n from source where path = 'absent:register'").get() as { n: number } | null)?.n ?? 0 : 0;
      keep.run("absent:register", before + versions.filter((v) => v.absent).length, "", now);
      if (config.register) keep.run(REGISTER, 0, `${to} ${wanted}`, now);
    }
    for (const f of files) {
      if (!f) continue;
      const put = db.prepare(`insert into ${f.table} values (?, ?, ?, ?, ?, ${UTC}, ?)`);
      if (f.fresh) db.run(`delete from ${f.table} where source = ?`, [f.source]);
      for (const r of f.rows) put.run(f.source, ...r);
      keep.run(f.source, 0, to, now);
    }
    // A file no longer named keeps nothing.
    const still = new Set(countedFiles(config).map((f) => f.source));
    for (const t of ["number_event", "pin_event"])
      for (const { source } of db.query(`select distinct source from ${t}`).all() as { source: string }[]) if (!still.has(source)) db.run(`delete from ${t} where source = ?`, [source]), db.run("delete from source where path = ?", [source]);
  };
}
