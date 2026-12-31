// hs update (NS-679): an installed hs replaces itself with a release. It finds itself on disk, takes the release's binaries beside it, checks each
// against the release's SHA256SUMS and the new one's own --version, sees that no hs is cut in half, and only then swaps both files, or neither.

import { accessSync, chmodSync, constants, existsSync, linkSync, mkdirSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { alive } from "./lock.ts";

const REPO = "https://github.com/jweissman/needlestack";
/** Where releases live, as install.sh reads it: `$HS_RELEASES/vX.Y.Z/FILE`. */
const releases = () => (process.env.HS_RELEASES || `${REPO}/releases/download`).replace(/\/+$/, "");
const STAGE = ".hs-update-";

/** How this hs came to be on disk. Only the release's own binaries are replaced; `say` is what to do about the others. */
export type Home = { how: "binary"; dir: string } | { how: "checkout" | "package" | "renamed"; dir: string; say: (tag: string) => string };

export function home(exec: string, compiled: boolean, source: string): Home {
  if (compiled) {
    const at = realpathSync(exec);
    if (/^hs(-ts)?$/.test(basename(at))) return { how: "binary", dir: dirname(at) };
    return { how: "renamed", dir: at, say: () => `it is installed as ${at}, and hs only replaces files named hs and hs-ts: install it again with ${REPO}/releases/latest/download/install.sh (HS_DIR=${dirname(at)})` };
  }
  if (source.includes("/node_modules/")) return { how: "package", dir: source, say: (tag) => `bun installed it: bun install --global github:jweissman/needlestack#${tag}` };
  return { how: "checkout", dir: source, say: () => `it runs from a checkout: git -C ${source} pull` };
}

export const platform = () => `${process.platform}-${process.arch}`;

async function get(url: string, ms: number, redirect: "follow" | "manual" = "follow"): Promise<Response> {
  try {
    return await fetch(url, { redirect, signal: AbortSignal.timeout(ms), headers: { "user-agent": "hs" } });
  } catch (e) {
    throw new Error(`could not reach ${url}: ${(e as Error).message}`);
  }
}

/** The newest release's tag: where the releases page's "latest" leads. */
export async function newest(): Promise<string> {
  const url = `${releases().replace(/\/download$/, "")}/latest`;
  const r = await get(url, 20_000, "manual");
  const tag = /\/tag\/(v\d+\.\d+\.\d+[^/?#]*)$/.exec(r.headers.get("location") ?? "")?.[1];
  if (!tag) throw new Error(`${url} names no release (HTTP ${r.status})`);
  return tag;
}

/** Downloads a release's binaries into `stage` as hs and hs-ts, each checked; throws, with nothing installed, when one is missing or is not what the release says. */
async function download(tag: string, stage: string): Promise<string[]> {
  const base = `${releases()}/${tag}`;
  const list = await get(`${base}/SHA256SUMS`, 20_000);
  if (!list.ok) throw new Error(`there is no release ${tag} at ${releases()} (HTTP ${list.status})`);
  const sums = new Map((await list.text()).split("\n").flatMap((l) => { const m = /^([0-9a-f]{64}) [ *](\S+)$/.exec(l.trim()); return m ? [[m[2]!, m[1]!] as const] : []; }));
  const [ts, native] = [`hs-${platform()}`, `hsr-${platform()}`];
  if (!sums.has(ts)) throw new Error(`release ${tag} has no ${ts}`);
  // Releases before the front door carry no native binary: then the TypeScript hs is hs itself (as install.sh has it).
  const files = sums.has(native) ? [[ts, "hs-ts"], [native, "hs"]] : [[ts, "hs"]];
  await Promise.all(files.map(async ([from, to]) => {
    const r = await get(`${base}/${from}`, 300_000);
    if (!r.ok) throw new Error(`could not download ${from} of ${tag} (HTTP ${r.status})`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== sums.get(from!)) throw new Error(`${from} does not match SHA256SUMS: nothing was installed`);
    writeFileSync(join(stage, to!), bytes);
    chmodSync(join(stage, to!), 0o755);
  }));
  const said = Bun.spawnSync([join(stage, files[0]![1]!), "--version"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (!said.stdout.toString().startsWith(`hs ${tag.slice(1)} `)) throw new Error(`the downloaded hs does not run as ${tag} here: ${(said.stdout.toString() + said.stderr.toString()).trim().slice(0, 200) || `exit ${said.exitCode}`}`);
  return files.map(([, to]) => to!);
}

export interface Running { pid: number; words: string; /** It answers until it is stopped (hs mcp): nothing is lost by ending it. */ serves: boolean }

/** The hs processes started from these files, but for this one, what started it, and the children of one already listed. */
export function running(files: string[], serves: (word: string) => boolean): Running[] {
  const real = new Set(files.filter((f) => existsSync(f)).map((f) => realpathSync(f)));
  let pids: number[];
  if (process.platform === "linux") pids = readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => { try { return real.has(readlinkSync(`/proc/${p}/exe`)); } catch { return false; } }).map(Number);
  else pids = Bun.spawnSync(["lsof", "-w", "-a", "-d", "txt", "-t", "--", ...real], { stdout: "pipe", stderr: "ignore" }).stdout.toString().split("\n").filter(Boolean).map(Number);
  const table = new Map(Bun.spawnSync(["ps", "-axo", "pid=,ppid=,args="], { stdout: "pipe", stderr: "ignore" }).stdout.toString().split("\n").flatMap((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+\S+\s*(.*)$/.exec(l);
    return m ? [[Number(m[1]), { parent: Number(m[2]), words: m[3]! }] as const] : [];
  }));
  const over = (pid: number) => {
    const out: number[] = [];
    for (let p = table.get(pid)?.parent; p && p > 1 && !out.includes(p); p = table.get(p)?.parent) out.push(p);
    return out;
  };
  const mine = new Set([process.pid, ...over(process.pid)]);
  const others = pids.filter((p) => !mine.has(p) && table.has(p));
  // The process that stays is nobody's part, though the hs that happened to start it still runs and is its parent (NS-1095).
  const stays = (p: number) => /^stay\s/.test(table.get(p)!.words);
  return others.filter((p) => stays(p) || !over(p).some((a) => others.includes(a) || a === process.pid)).map((pid) => {
    const words = table.get(pid)!.words.replace(/^--root\s+\S+\s*/, "");
    return { pid, words: words || "(stats)", serves: serves(words.split(/\s/)[0]!) };
  });
}

const stop = (p: Running) => { try { process.kill(p.pid, "SIGTERM"); } catch {} };
const until = async (done: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; !done() && Date.now() < end; ) await Bun.sleep(100);
  return done();
};

/** Puts every staged file in its place, or, when one will not go, puts back those that did. */
export function swap(stage: string, dir: string, names: string[]): void {
  const done: string[] = [];
  const old = (n: string) => join(stage, `old-${n}`);
  for (const n of names) if (existsSync(join(dir, n))) linkSync(join(dir, n), old(n));
  try {
    for (const n of names) {
      renameSync(join(stage, n), join(dir, n)); // a process that has the old file open keeps it
      done.push(n);
    }
  } catch (e) {
    for (const n of done) existsSync(old(n)) ? renameSync(old(n), join(dir, n)) : rmSync(join(dir, n), { force: true });
    throw new Error(`could not replace hs in ${dir}, so it is as it was: ${(e as Error).message}`);
  }
}

export interface Updated { from: string; to: string; dir: string; ended: Running[] }
export interface UpdateOptions {
  /** How long work under way is waited for. */
  waitMs: number;
  /** End work under way too. */
  stop?: boolean;
  /** The hs processes under way, looked at again until none works. */
  running: (files: string[]) => Running[];
  say?: (line: string) => void;
}

/** Replaces the hs in `dir` with release `tag`. */
export async function update(dir: string, from: string, tag: string, o: UpdateOptions): Promise<Updated> {
  try {
    accessSync(dir, constants.W_OK);
  } catch {
    throw new Error(`${dir} cannot be written by this user: run hs update as the one who installed it, or install elsewhere with HS_DIR`);
  }
  for (const f of readdirSync(dir)) if (f.startsWith(STAGE) && !alive(Number(f.slice(STAGE.length)))) rmSync(join(dir, f), { recursive: true, force: true });
  const stage = join(dir, `${STAGE}${process.pid}`);
  mkdirSync(stage);
  try {
    const names = await download(tag, stage);
    // Only now, with the new hs ready, is anything asked to end. One that starts itself again midway would go on as another version.
    const look = () => o.running([join(dir, "hs"), join(dir, "hs-ts")]);
    const working = () => look().filter((p) => !p.serves);
    const ended: Running[] = [];
    let busy = working();
    if (busy.length && o.stop) {
      busy.forEach(stop);
      ended.push(...busy);
    } else if (busy.length && o.waitMs) o.say?.(`waiting for ${busy.map((p) => `hs ${p.words} (pid ${p.pid})`).join(", ")}`);
    if (busy.length) await until(() => !(busy = working()).length, o.stop ? 30_000 : o.waitMs);
    if (busy.length) throw new Error(`still running: ${busy.map((p) => `hs ${p.words} (pid ${p.pid})`).join(", ")}. Nothing was changed; run it again when they are done, or with --stop to end them`);
    const servers = look().filter((p) => p.serves);
    servers.forEach(stop);
    if (servers.length && !(await until(() => !servers.some((p) => alive(p.pid)), 5_000))) throw new Error(`could not end ${servers.filter((p) => alive(p.pid)).map((p) => `hs ${p.words} (pid ${p.pid})`).join(", ")}. Nothing was changed`);
    ended.push(...servers);
    swap(stage, dir, names);
    // A release without the front door leaves one file; an hs-ts from before would never be run again.
    if (!names.includes("hs-ts")) rmSync(join(dir, "hs-ts"), { force: true });
    return { from, to: tag.slice(1), dir, ended };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
