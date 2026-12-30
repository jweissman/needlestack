// hs ci watch (NS-963): a run of CI followed while it goes. A red run is known at its first failed job, long before its end; so the first is where this
// stops, unless asked for all of it. Each failed job is said with the tests its report names. It reads GitHub and changes nothing there.

import { github, holdsReports, reported } from "./mirror.ts";

type Fetch = NonNullable<NonNullable<Parameters<typeof github>[1]>["fetch"]>;

export interface FailedJob { id: number; name: string; steps: string[]; /** Seconds from the run's start to this job's end. */ at: number }
export interface Watched {
  run: { id: number; workflow: string; branch: string; sha: string; url: string; created_at: string };
  /** What GitHub says of the run: empty while it goes. */
  conclusion: string;
  failed: FailedJob[];
  /** Each failed test of the reports read, once. */
  tests: { spec: string; test: string }[];
  jobs: { done: number; of: number };
}

export interface WatchOptions {
  /** A run's id, or a workflow's file name; without one, the newest run of the commit. */
  which?: string;
  sha: string;
  /** Follow the run to its end, though a job has failed. */
  all?: boolean;
  every?: number;
  /** Told of each look that has something new. */
  say?: (news: Pick<Watched, "failed" | "tests">, w: Watched) => unknown;
  env?: Record<string, string | undefined>;
  fetch?: Fetch;
  sleep?: (ms: number) => Promise<unknown>;
}

/** Looks in a row that may fail before the watch gives up: a network drops out for a minute, and the run goes on. */
const LOST = 5;

export async function watch(root: string, o: WatchOptions): Promise<Watched | { problem: string }> {
  const hub = github(root, o);
  if ("problem" in hub) return { problem: hub.problem! };
  const find = async () => {
    if (/^\d+$/.test(o.which ?? "")) return hub.get(`/actions/runs/${o.which}`);
    const from = o.which ? `/actions/workflows/${encodeURIComponent(o.which)}/runs` : "/actions/runs";
    const runs = (await hub.get(`${from}?head_sha=${o.sha}&per_page=30`)).workflow_runs as any[];
    // The newest still going; else the newest: a commit has a run of each workflow, and the quick ones end first.
    return runs.find((r) => r.status !== "completed") ?? runs[0];
  };
  const sleep = o.sleep ?? ((ms: number) => Bun.sleep(ms));
  let run: any;
  try {
    run = await find();
  } catch (e) {
    return { problem: (e as Error).message };
  }
  if (!run) return { problem: `no run of ${o.which ?? "any workflow"} is there for ${o.sha.slice(0, 9)}: push it, or name a run` };
  const began = Date.parse(run.run_started_at ?? run.created_at);
  const w: Watched = { run: { id: run.id, workflow: run.name, branch: run.head_branch, sha: run.head_sha, url: run.html_url, created_at: run.created_at }, conclusion: "", failed: [], tests: [], jobs: { done: 0, of: 0 } };
  const read = new Set<number>();
  const known = new Set<string>();
  const look = async () => {
    // The run before its jobs: one that has ended has all of them.
    run = await hub.get(`/actions/runs/${w.run.id}`);
    const jobs = await hub.paged(`/actions/runs/${w.run.id}/attempts/${run.run_attempt ?? 1}/jobs`, "jobs");
    const red = jobs.filter((j) => /^(failure|timed_out)$/.test(j.conclusion ?? "") && !w.failed.some((f) => f.id === j.id));
    const tests: Watched["tests"] = [];
    // A green run's reports are not asked for. A job uploads its report before it ends, so a failed one's is there.
    if (red.length || w.failed.length) {
      const fresh = (await hub.paged(`/actions/runs/${w.run.id}/artifacts`, "artifacts")).filter((a) => holdsReports(a.name) && !a.expired && !read.has(a.id) && !(run.run_attempt > 1 && Date.parse(a.created_at) < Date.parse(run.run_started_at)));
      await Promise.all(fresh.map(async (a) => {
        const zip = await hub.zip(a.id);
        read.add(a.id);
        let files: ReturnType<typeof reported> = [];
        try {
          files = reported(a.name, zip);
        } catch {} // one that cannot be read names nothing; its job is said all the same
        for (const f of files) for (const c of f.cases) if (c.status === "failed" && !known.has(`${f.file}\0${c.name}`)) known.add(`${f.file}\0${c.name}`), tests.push({ spec: f.file, test: c.name });
      }));
    }
    // No report names a test of these: their logs may (NS-1050).
    if (red.length && !tests.length) {
      const said = (await Promise.all(red.map((j) => hub.logged(j)))).flat();
      for (const f of said) for (const c of f.cases) if (!known.has(`${f.file}\0${c.name}`)) known.add(`${f.file}\0${c.name}`), tests.push({ spec: f.file, test: c.name });
    }
    const failed = red.map((j) => ({ id: j.id, name: j.name, steps: ((j.steps ?? []) as any[]).filter((s) => s.conclusion === "failure").map((s) => String(s.name)), at: Math.round((Date.parse(j.completed_at) - began) / 1000) })).sort((a, b) => a.at - b.at);
    w.failed.push(...failed);
    w.tests.push(...tests);
    w.jobs = { done: jobs.filter((j) => j.status === "completed").length, of: jobs.length };
    w.conclusion = run.status === "completed" ? run.conclusion ?? "" : "";
    if (failed.length || tests.length) await o.say?.({ failed, tests }, w);
  };
  for (let lost = 0; ; ) {
    try {
      await look();
      lost = 0;
    } catch (e) {
      if (++lost >= LOST) return { problem: `${(e as Error).message}, ${LOST} times in a row; the run goes on: ${w.run.url}` };
    }
    if (!lost && (w.conclusion || (w.failed.length && !o.all))) return w;
    await sleep((o.every ?? 20) * 1000);
  }
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The jobs that failed, each with when and at which step; under them what is known of their tests. */
export const failedLines = (failed: readonly FailedJob[], known: readonly string[]): string[] => [
  ...failed.map((f) => `${clock(f.at)}  failed  ${f.name}${f.steps.length ? `  (${f.steps.join(", ")})` : ""}`),
  ...known.map((l) => `    ${l}`),
];

/** How the run stands where the watch ended, and which files to run here; of a branch of several commits (`stack`), also what says which of them did it (NS-1013). */
export function endLines(w: Watched, stack = 0): string[] {
  const specs = [...new Set(w.tests.map((t) => t.spec))];
  return [
    `${w.run.workflow} ${w.run.id} on ${w.run.branch} at ${w.run.sha.slice(0, 9)}: ${w.conclusion || `still going, ${w.jobs.of - w.jobs.done} of ${many(w.jobs.of, "job")} to come: hs ci watch ${w.run.id} --all follows it to the end`}`,
    ...(w.failed.length && !specs.length ? [`  no report or log of a failed job names a test: gh run view --job ${w.failed[0]!.id} --log-failed`] : []),
    ...(specs.length ? [`  ${many(w.tests.length, "failed test")} in ${many(specs.length, "file")}: ${specs.join(" ")}`] : []),
    ...(specs.length && stack > 1 ? [`  which of its ${stack} commits did it: hs proofs blame ${specs.join(" ")} --tip ${w.run.sha.slice(0, 9)}`] : []),
  ];
}
