// GitHub mirrored as point-in-time facts (NS-659, docs/decisions/2026-12-21-a-warehouse-of-facts.md point 4). Only
// `hs facts refresh github` calls the network. What it observes is appended under <common dir>/haystack/mirror and never
// rewritten: GitHub deletes artifacts after some days, so these files are the source and the warehouse is built from them.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync, inflateRawSync } from "node:zlib";
import { failedInLog } from "./flakes.ts";
import { commonDirOf } from "./gitmemo.ts";
import { lookAtIssues } from "./issues.ts";
import { refreshPulls, repoOf } from "./pulls.ts";

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Whether a run's test results are here, and if not, why: a question about failures must be able to say what it cannot see. */
/** "log": no report is here, and the failed tests are those the failed jobs' logs name; what passed, and any time, is not known (NS-1050). */
export type Reports = "kept" | "log" | "none published" | "expired" | "unreadable";

export interface Job { id: number; name: string; conclusion: string; started_at: string | null; completed_at: string | null; failed_steps: string[] }
export interface Run {
  id: number;
  attempt: number;
  workflow: string;
  path: string;
  event: string;
  branch: string;
  sha: string;
  conclusion: string;
  created_at: string;
  started_at: string | null;
  completed_at: string;
  observed_at: string;
  reports: Reports;
  jobs: Job[];
}
/**
 * One spec file in one report. `timed` says how its time is known (NS-737): "suite" is the file's own, measured whole, since a file can spend it all
 * loading; "cases" is its cases' sum, where the report gives the file none; null is no time at all. A report kept before it was said has no `timed`.
 * `earlier`: the run was tried again, and this report was made before that attempt began.
 */
export interface TestFile {
  report: string;
  file: string;
  ms: number | null;
  timed?: "suite" | "cases" | null;
  earlier?: true;
  cases: { name: string; status: "passed" | "failed" | "skipped"; ms: number | null }[];
}

/** A look at GitHub: what was asked for, and whether all of it came. One that finds nothing new still says how things stood then (NS-738). */
export interface Poll {
  at: string;
  workflow: string | null;
  event: string | null;
  /** The most runs asked for, how many were listed, how many of those were new, and when the oldest listed was made. */
  asked: number;
  listed: number;
  added: number;
  reaches: string | null;
  whole: boolean;
}

/** A report bigger than this, unpacked, is not read: a zip can claim anything. */
const MAX_REPORT = 200 * 1024 * 1024;
const REPORTS = /junit|test-?(results|reports?)/i;
const plain = (s: unknown) => String(s ?? "").replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

export const mirrorDir = (root: string): string | undefined => {
  const common = commonDirOf(root);
  return common && join(common, "haystack", "mirror", "github");
};
export const testsFile = (dir: string, r: { id: number; attempt: number }) => join(dir, "tests", `${r.id}-${r.attempt}.json.gz`);
/** A report kept before `timed` was: a time that is not its cases' sum was the file's own. One that is, or a 0, may have been either. */
export const readTests = (path: string): TestFile[] =>
  (JSON.parse(gunzipSync(readFileSync(path)).toString("utf8")) as TestFile[]).map((f) =>
    f.timed !== undefined || !f.ms || Math.abs(f.ms - f.cases.reduce((n, c) => n + (c.ms ?? 0), 0)) < 0.001 ? f : { ...f, timed: "suite" });

/** The files of a zip archive, by its central directory; stored or deflated, as GitHub makes them. */
export function unzip(zip: Buffer): { name: string; text: () => string }[] {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip archive");
  let at = zip.readUInt32LE(end + 16);
  return Array.from({ length: zip.readUInt16LE(end + 10) }, () => {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("a damaged zip archive");
    const [method, packed, size, n, extra, note, local] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)];
    const name = zip.toString("utf8", at + 46, at + 46 + n);
    at += 46 + n + extra + note;
    const text = () => {
      if (size > MAX_REPORT) throw new Error(`${name} is larger than hs reads`);
      const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(from, from + packed);
      if (method !== 0 && method !== 8) throw new Error(`${name} is packed in a way hs does not read`);
      return (method ? inflateRawSync(data, { maxOutputLength: MAX_REPORT }) : data).toString("utf8");
    };
    return { name, text };
  });
}

const unxml = (t: string) =>
  t.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (all, e: string) => {
    if (e[0] !== "#") return ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" } as Record<string, string>)[e.toLowerCase()]!;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

/**
 * A JUnit report by file. bun names a file's own suite by the file; elsewhere a file's time is its cases'. A case is named as its runner prints it,
 * outermost first: bun writes a nested test's classname innermost first ("mid > out"), so where the suites around it say so, their order is used (NS-672).
 */
export function junit(report: string, xml: string): TestFile[] {
  const files = new Map<string, TestFile & { own?: number | null }>();
  const of = (file: string) => files.get(file) ?? files.set(file, { report, file, ms: 0, cases: [] }).get(file)!;
  const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1]!, unxml(m[2]!)]));
  const ms = (t?: string) => (t?.trim() && Number.isFinite(Number(t)) ? Number(t) * 1000 : null);
  const around: string[] = [];
  for (const m of xml.matchAll(/<\/testsuite>|<testsuite\s((?:[^>"]|"[^"]*")*)>|<testcase\s((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    if (m[0] === "</testsuite>") {
      around.pop();
      continue;
    }
    if (m[1] !== undefined) {
      const a = attrs(m[1]);
      if (!m[1].endsWith("/")) around.push(a.name ?? "");
      if (a.file && a.file === a.name) of(a.file).own = ms(a.time);
      continue;
    }
    const a = attrs(m[2]!);
    const body = m[3] ?? "";
    const nest = around.slice(1);
    const group = nest.length && a.classname === nest.toReversed().join(" > ") ? nest.join(" > ") : a.classname;
    const name = group && group !== a.name ? `${group} > ${a.name}` : a.name ?? "";
    of(a.file ?? a.classname ?? report).cases.push({ name: plain(name), status: /<(failure|error)\b/.test(body) ? "failed" : /<skipped\b/.test(body) ? "skipped" : "passed", ms: ms(a.time) });
  }
  return [...files.values()].map(({ own, ...f }) => {
    if (typeof own === "number") return { ...f, ms: own, timed: "suite" };
    const sum = f.cases.every((c) => c.ms !== null) && f.cases.length ? f.cases.reduce((n, c) => n + c.ms!, 0) : null;
    return { ...f, ms: sum, timed: sum === null ? null : "cases" };
  });
}

/** The runs recorded so far, the last observation of each attempt winning. */
export function readRuns(dir: string): Map<string, Run> {
  const path = join(dir, "runs.ndjson");
  const out = new Map<string, Run>();
  for (const line of existsSync(path) ? readFileSync(path, "utf8").split("\n") : []) {
    try {
      const r = JSON.parse(line) as Run;
      out.set(`${r.id}-${r.attempt}`, r);
    } catch {}
  }
  return out;
}

/** `f` over `list`, at most `n` at once, in order. */
async function pool<T, R>(list: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await f(list[i]!);
    }
  }));
  return out;
}

/** What hs asks of GitHub about this repository's CI, or why it cannot ask. */
export function github(root: string, o: { env?: Record<string, string | undefined>; fetch?: Fetch } = {}) {
  const env = o.env ?? process.env;
  const token = env.GITHUB_TOKEN || env.GH_TOKEN;
  const repo = repoOf(root);
  if (!token) return { problem: "no GITHUB_TOKEN or GH_TOKEN in the environment" };
  if (!repo) return { problem: "origin is not a github.com remote" };
  const send = o.fetch ?? (fetch as Fetch);
  const headers = { accept: "application/vnd.github+json", "user-agent": "haystack", authorization: `Bearer ${token}` };
  const call = async (path: string, wait = 20_000) => {
    // GitHub answers an artifact with a redirect to another host; fetch drops the authorization header there itself.
    const res = await send(`https://api.github.com/repos/${repo}${path}`, { headers, signal: AbortSignal.timeout(wait) });
    if (!res.ok) throw new Error(`GitHub ${path.split("?")[0]}: ${res.status}`);
    return res;
  };
  const get = async (path: string) => (await (await call(path)).json()) as any;
  const paged = async (path: string, key: string, most = Infinity) => {
    const out: any[] = [];
    for (let page = 1; out.length < most; page++) {
      const got = (await get(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`))[key] as any[];
      out.push(...got);
      if (got.length < 100) break;
    }
    return out.slice(0, most);
  };
  const zip = async (artifact: number) => Buffer.from(await (await call(`/actions/artifacts/${artifact}/zip`, 60_000)).arrayBuffer());
  /** The tests a failed job's log names, as a report would give them; none where GitHub no longer has the log. */
  const logged = async (job: { id: number; name: string }): Promise<TestFile[]> => {
    const text = await call(`/actions/jobs/${job.id}/logs`, 60_000).then((r) => r.text(), (e: Error) => {
      if (/: (404|410)$/.test(e.message)) return "";
      throw e;
    });
    return [...Map.groupBy(failedInLog(text), (f) => f.file)].map(([file, all]) => ({
      report: `log of ${plain(job.name)}`, file: plain(file), ms: null, timed: null, cases: all.map((f) => ({ name: plain(f.test), status: "failed" as const, ms: null })),
    }));
  };
  return { repo, send, get, paged, zip, logged };
}

/** Whether an artifact of this name holds test results. */
export const holdsReports = (name: string): boolean => REPORTS.test(name);

/** The test results in one artifact, by file. */
export const reported = (name: string, zip: Buffer): TestFile[] => unzip(zip).filter((f) => f.name.endsWith(".xml")).flatMap((f) => junit(`${plain(name)}/${plain(f.name)}`, f.text()));

type Hub = Exclude<ReturnType<typeof github>, { problem: string }>;

/** The test results of a run: from its published reports, else the failed tests its failed jobs' logs name. */
async function resultsOf(hub: Hub, r: any, jobs: any[], artifacts: any[]): Promise<{ tests: TestFile[]; reports: Reports }> {
  const published = artifacts.filter((a) => holdsReports(a.name));
  // An artifact belongs to the run, not to one try of it. Of one name the newest counts: a second try writes its own over the first's.
  const newest = new Map<string, any>();
  for (const a of published.filter((a) => !a.expired)) if (!((newest.get(a.name)?.created_at ?? "") > (a.created_at ?? ""))) newest.set(a.name, a);
  const live = [...newest.values()];
  const earlier = (a: any) => r.run_attempt > 1 && !!a.created_at && !!r.run_started_at && Date.parse(a.created_at) < Date.parse(r.run_started_at);
  const tests: TestFile[] = [];
  let unreadable = 0;
  // A report that will not come is an error and the run is asked for again; one that came and cannot be read never will be.
  await pool(live, 4, async (a) => {
    const zip = await hub.zip(a.id);
    try {
      tests.push(...reported(a.name, zip).map((t) => (earlier(a) ? { ...t, earlier: true as const } : t)));
    } catch {
      unreadable++;
    }
  });
  const reports: Reports = unreadable ? "unreadable" : tests.length ? "kept" : published.length && !live.length ? "expired" : "none published";
  if (!tests.length) await pool(jobs.filter((j) => j.conclusion === "failure"), 4, async (j) => void tests.push(...(await hub.logged(j))));
  return { tests, reports: reports !== "kept" && tests.length ? "log" : reports };
}

export interface Refresh { ok: boolean; lines: string[] }

/** Collect: the newest completed runs not here yet, with their jobs and test reports, and the open pull requests. */
export async function refreshGithub(root: string, opts: { workflow?: string; event?: string; runs?: number; env?: Record<string, string | undefined>; fetch?: Fetch; now?: Date } = {}): Promise<Refresh> {
  const env = opts.env ?? process.env;
  const dir = mirrorDir(root);
  const hub = github(root, { env, fetch: opts.fetch });
  if ("problem" in hub) return { ok: false, lines: [`${hub.problem}: nothing recorded`] };
  if (!dir) return { ok: false, lines: ["origin is not a github.com remote: nothing recorded"] };
  const { repo, send, paged } = hub;

  mkdirSync(join(dir, "tests"), { recursive: true });
  const known = readRuns(dir);
  const lines: string[] = [];
  const failed: string[] = [];
  const asked = opts.runs ?? 30;
  const at = (opts.now ?? new Date()).toISOString();
  const poll = (listed: { created_at?: string }[], added: number) =>
    appendFileSync(join(dir, "polls.ndjson"), `${JSON.stringify({ at, workflow: opts.workflow ?? null, event: opts.event ?? null, asked, listed: listed.length, added, reaches: listed.map((r) => r.created_at ?? "").sort()[0] || null, whole: !failed.length } satisfies Poll)}\n`);
  try {
    const from = opts.workflow ? `/actions/workflows/${encodeURIComponent(opts.workflow)}/runs` : "/actions/runs";
    const listed = await paged(`${from}?status=completed${opts.event ? `&event=${encodeURIComponent(opts.event)}` : ""}`, "workflow_runs", asked);
    const fresh = listed.filter((r) => !known.has(`${r.id}-${r.run_attempt}`));
    const done = await pool(fresh, 4, async (r): Promise<Run | undefined> => {
      try {
        const [jobs, artifacts] = await Promise.all([paged(`/actions/runs/${r.id}/attempts/${r.run_attempt}/jobs`, "jobs"), paged(`/actions/runs/${r.id}/artifacts`, "artifacts")]);
        const { tests, reports } = await resultsOf(hub, r, jobs, artifacts);
        const run: Run = {
          id: r.id, attempt: r.run_attempt, workflow: plain(r.name), path: plain(r.path), event: plain(r.event), branch: plain(r.head_branch), sha: plain(r.head_sha), conclusion: plain(r.conclusion),
          created_at: r.created_at, started_at: r.run_started_at ?? null, completed_at: r.updated_at, observed_at: at,
          reports,
          jobs: jobs.map((j) => ({ id: j.id, name: plain(j.name), conclusion: plain(j.conclusion), started_at: j.started_at ?? null, completed_at: j.completed_at ?? null, failed_steps: ((j.steps ?? []) as any[]).filter((s) => s.conclusion === "failure").map((s) => plain(s.name)) })),
        };
        if (tests.length) {
          const path = testsFile(dir, run);
          writeFileSync(`${path}.${process.pid}`, gzipSync(JSON.stringify(tests)));
          renameSync(`${path}.${process.pid}`, path);
        }
        // The run's line goes last: a run is recorded only once its tests are safely down.
        appendFileSync(join(dir, "runs.ndjson"), `${JSON.stringify(run)}\n`);
        return run;
      } catch (e) {
        failed.push(`run ${r.id}: ${(e as Error).message}`);
        return undefined;
      }
    });
    const kept = done.filter((r) => r !== undefined);
    poll(listed, kept.length);
    lines.push(`recorded ${kept.length} new run${kept.length === 1 ? "" : "s"} of ${listed.length} looked at from github:${repo}`);
    const logs = kept.filter((r) => r.reports === "log").length;
    if (logs) lines.push(`  ${logs} with no test report, whose failed tests are read from the log`);
    for (const why of ["none published", "expired", "unreadable"] as const) {
      const n = kept.filter((r) => r.reports === why).length;
      if (n) lines.push(`  ${n} with test reports ${why}`);
    }
  } catch (e) {
    failed.push((e as Error).message);
    poll([], 0);
  }
  if (failed.length) lines.push(`could not record: ${failed.slice(0, 3).join("; ")}${failed.length > 3 ? `; and ${failed.length - 3} more` : ""} (the next refresh asks again)`);
  const pulls = await refreshPulls(root, { env, fetch: send as never, now: opts.now });
  lines.push(pulls.message);
  // Which issues are open, so that one no item answers is said (NS-794). A token for runs may not read them, and a repository may have none: that is said, and fails nothing.
  lines.push(await lookAtIssues(root, { env, fetch: send as never, now: opts.now }).then((s) => `recorded ${s.open.length} open issue${s.open.length === 1 ? "" : "s"}`, (e: Error) => e.message));
  return { ok: !failed.length && pulls.ok, lines };
}
