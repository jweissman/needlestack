#!/usr/bin/env bun
// NS-541: an adapter from Kyrie's landing queue (scripts/landing/queue.sh) to hs's external-queue JSON
// (docs/haystack/landing.md, "An external queue"). Read only: it looks at files and processes and writes nothing.
//
//   bun kyrie-queue.ts [DIR|QUEUEFILE] [--ps FILE] [--holders FILE] [--nightly FILE] [--main FILE]
//
// NS-553, against Kyrie's own files: queue.sh takes one queue file by path (KYRIE_QUEUE or a file argument here reads exactly that
// one); a DIR argument (default /var/tmp/kyrie) reads DIR/queue.txt and DIR/queue-*.txt. A batch line is `<tag> - <sha>,<sha>,...`.
// queue.sh also appends `HH:MM <tag>: ...` to KYRIE_LOGS/queue.log (default DIR/logs). It exits on a red main, saying
// "main is red: stopped before <tag>" (exit 3) or "<tag>: pushed and main is red: stopped" (exit 4); when the log's last line
// is one of those and the watcher is gone, main is reported red (inferred from queue.log alone; --main, if given, wins).
// heavy.sh's heavy*.lock files are flock slots that persist when free, so they say nothing about a dead holder and are not listed.
// DIR holds the queue files. queue.sh's lines are `<tag> <worktree> <sha>`; a line it has taken is
// rewritten `# done <tag> ...`, a gate that failed `# failed <tag> ...`, a landing that left main red `# red <tag> ...`.
// The watcher is a process running queue.sh (it leaves no pid file). land.sh holds flock on DIR/land.lock; the kernel frees
// that on death, so it is reported only while some process holds it. gate.sh's fixed worktree DIR/wt-gate is left behind
// when the watcher dies mid-gate; it is reported as a stale lock (gate.sh removes it at the start of its next gate).
// For offline use: --ps FILE is `ps -eo pid=,args=` output, --holders FILE the pids holding land.lock (one per line),
// --nightly FILE and --main FILE are `gh run list --json conclusion,status,createdAt,url` output, newest first.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv.splice(i, 2)[1]; };
const ps = flag("ps"), holdersFile = flag("holders"), nightlyFile = flag("nightly"), mainFile = flag("main");
const target = argv[0] ?? process.env.KYRIE_QUEUE ?? "/var/tmp/kyrie";
const isFile = existsSync(target) && statSync(target).isFile();
const dir = isFile ? dirname(target) : target;
const run = (cmd: string[]) => { try { const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" }); return r.exitCode === 0 ? r.stdout.toString() : ""; } catch { return ""; } };

type Entry = { tag: string; sha: string; state: "queued" | "gating" | "landed" | "failed"; at?: string; worktree?: string; note?: string };
const logs = process.env.KYRIE_LOGS ?? join(dir, "logs");
const logOf = (tag: string) => join(logs, `${tag}-run.log`);
const when = (p: string) => (existsSync(p) ? statSync(p).mtime.toISOString() : undefined);
const lastLine = (p: string) => (existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").pop() : undefined);

// The process list: who is running queue.sh.
const procs = (ps ? readFileSync(ps, "utf8") : run(["ps", "-eo", "pid=,args="])).split("\n").map((l) => l.trim().match(/^(\d+)\s+(.*)$/)).filter((m): m is RegExpMatchArray => !!m).map((m) => ({ pid: Number(m[1]), args: m[2]! }));
const watchers = procs.filter((p) => /(^|[\s/])queue\.sh(\s|$)/.test(p.args) && !p.args.includes("kyrie-queue.ts"));
const watcherAlive = watchers.length > 0;

const files = isFile ? [target] : existsSync(dir) ? readdirSync(dir).filter((f) => /^queue(-.*)?\.txt$/.test(f)).sort().map((f) => join(dir, f)) : [];
const entries: Entry[] = [];
let head = true;
for (const f of files) {
  for (const raw of readFileSync(f, "utf8").split("\n")) {
    const line = raw.trim();
    const done = line.match(/^#\s*(done|failed|red)\s+(\S+)\s*(\S*)\s*(\S*)/);
    if (done) {
      const [, how, tag, wt, sha] = done as unknown as [string, string, string, string, string];
      const state = how === "done" ? "landed" : "failed";
      const note = how === "red" ? "pushed, main went red, queue stopped" : how === "failed" ? lastLine(logOf(tag)) : undefined;
      entries.push({ tag, sha, state, ...(when(logOf(tag)) ? { at: when(logOf(tag)) } : {}), ...(wt && wt !== "-" ? { worktree: wt } : {}), ...(note ? { note } : {}) });
      continue;
    }
    if (!line || line.startsWith("#")) continue;
    const [tag, wt, sha] = line.split(/\s+/) as [string, string, string];
    // queue.sh takes the first live line; with the watcher running that line is the one being gated.
    entries.push({ tag, sha: sha ?? "", state: head && watcherAlive ? "gating" : "queued", ...(wt && wt !== "-" ? { worktree: wt } : {}) });
    head = false;
  }
}

const out: Record<string, unknown> = { entries };
const w = watchers[0];
out.watcher = { alive: watcherAlive, ...(w ? { pid: w.pid } : {}) };

const locks: { path: string; holder?: string; alive?: boolean }[] = [];
const lockPath = process.env.KYRIE_LAND_LOCK ?? join(dir, "land.lock");
if (existsSync(lockPath)) {
  const pids = (holdersFile ? readFileSync(holdersFile, "utf8") : run(["lsof", "-t", lockPath])).split(/\s+/).filter(Boolean).map(Number);
  for (const pid of pids) locks.push({ path: lockPath, holder: `pid ${pid}`, alive: procs.length ? procs.some((p) => p.pid === pid) : true });
}
const gateTree = join(process.env.KYRIE_WORKTREES ?? dir, "wt-gate");
if (!watcherAlive && existsSync(gateTree)) locks.push({ path: gateTree, holder: "queue.sh (not running)", alive: false });
if (locks.length) out.locks = locks;

// gh run list --json conclusion,status,createdAt,url: newest first. Red is a conclusion of failure; pending runs are skipped.
const runs = (f: string): { conclusion?: string; status?: string; createdAt?: string; url?: string }[] => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return []; } };
const verdict = (f: string) => {
  const done = runs(f).filter((r) => r.status === "completed");
  if (!done.length) return { status: "unknown" as const };
  if (done[0]!.conclusion !== "failure") return { status: done[0]!.conclusion === "success" ? ("green" as const) : ("unknown" as const) };
  let i = 0;
  while (done[i + 1]?.conclusion === "failure") i++;
  return { status: "red" as const, since: done[i]!.createdAt, ...(done[0]!.url ? { url: done[0]!.url } : {}) };
};
if (nightlyFile) out.nightly = verdict(nightlyFile);
if (mainFile) out.main = { status: verdict(mainFile).status };
else {
  const qlog = join(logs, "queue.log");
  if (!watcherAlive && /main is red: stopped|pushed and main is red/.test(lastLine(qlog) ?? "")) out.main = { status: "red" };
}

console.log(JSON.stringify(out, null, 2));
