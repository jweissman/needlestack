// hs ci watch (NS-963): a run is followed to its first failed job, or to its end. A made-up GitHub answers; nothing here touches the network.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { endLines, failedLines, watch, type Watched, type WatchOptions } from "./ci-watch.ts";

const root = mkdtempSync(join(tmpdir(), "hs-watch-"));
Bun.spawnSync(["git", "init", "-q"], { cwd: root });
Bun.spawnSync(["git", "remote", "add", "origin", "https://github.com/acme/widgets.git"], { cwd: root });
afterAll(() => rmSync(root, { recursive: true, force: true }));

function zip(name: string, text: string): Buffer {
  const data = deflateRawSync(Buffer.from(text));
  const local = Buffer.alloc(30 + name.length), c = Buffer.alloc(46 + name.length), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0), local.writeUInt16LE(8, 8), local.writeUInt16LE(name.length, 26), local.write(name, 30);
  c.writeUInt32LE(0x02014b50, 0), c.writeUInt16LE(8, 10), c.writeUInt32LE(crc32(text), 16), c.writeUInt32LE(data.length, 20), c.writeUInt32LE(text.length, 24), c.writeUInt16LE(name.length, 28), c.write(name, 46);
  end.writeUInt32LE(0x06054b50, 0), end.writeUInt16LE(1, 10), end.writeUInt32LE(c.length, 12), end.writeUInt32LE(local.length + data.length, 16);
  return Buffer.concat([local, data, c, end]);
}
const report = (file: string, name: string, red: boolean) => zip("j.xml", `<testsuites><testsuite name="${file}" file="${file}" time="1"><testcase name="${name}" file="${file}" time="1">${red ? "<failure/>" : ""}</testcase></testsuite></testsuites>`);

/** The run at each look: how each job stands, and which reports are up. */
interface Look { status?: string; conclusion?: string; jobs: Record<string, string>; reports?: Record<string, Buffer> }
let looks: Look[];
let calls: string[];
let slept: number[];
let down: number;
const RUN = { id: 7, name: "CI", head_branch: "b", head_sha: "abc", html_url: "https://github.com/acme/widgets/actions/runs/7", created_at: "2026-12-28T10:00:00Z", run_started_at: "2026-12-28T10:00:00Z", run_attempt: 1 };
const fake = async (url: string) => {
  const path = url.replace("https://api.github.com/repos/acme/widgets", "");
  calls.push(path);
  if (down > 0 && !path.includes("head_sha")) return down--, new Response("no", { status: 502 });
  const at = Math.min(slept.length, looks.length - 1), look = looks[at]!;
  const names = [...new Set(looks.flatMap((l) => Object.keys(l.reports ?? {})))];
  const zipped = path.match(/artifacts\/(\d+)\/zip/);
  if (zipped) return new Response(new Uint8Array(looks.map((l) => l.reports?.[names[Number(zipped[1])]!]).find(Boolean)!));
  if (path.includes("/artifacts")) return Response.json({ artifacts: Object.keys(look.reports ?? {}).map((name) => ({ id: names.indexOf(name), name, expired: false, created_at: RUN.created_at })) });
  if (path.includes("/jobs")) return Response.json({ jobs: Object.entries(look.jobs).map(([name, c], id) => ({ id, name, status: c ? "completed" : "in_progress", conclusion: c || null, completed_at: c ? "2026-12-28T10:03:20Z" : null, steps: c === "failure" ? [{ name: "Set up", conclusion: "success" }, { name: "Run tests", conclusion: c }] : [] })) });
  const run = { ...RUN, status: look.status ?? "in_progress", conclusion: look.conclusion ?? null };
  if (path.includes("head_sha=none")) return Response.json({ workflow_runs: [] });
  return Response.json(path.includes("head_sha") ? { workflow_runs: [{ ...run, id: 9, status: "completed" }, run] } : run);
};
const go = (o: Partial<WatchOptions> = {}) => watch(root, { sha: "abc", env: { GH_TOKEN: "t" }, fetch: fake as never, sleep: async (ms) => slept.push(ms), ...o });
beforeEach(() => ((looks = []), (calls = []), (slept = []), (down = 0)));

const GOING: Look = { jobs: { lint: "success", one: "", two: "" } };
const FIRST: Look = { jobs: { lint: "success", one: "failure", two: "" }, reports: { "junit-one": report("a.test.ts", "lights", true), shots: Buffer.from("x") } };
const BOTH: Look = { status: "completed", conclusion: "failure", jobs: { lint: "success", one: "failure", two: "failure" }, reports: { ...FIRST.reports, "junit-two": report("b.test.ts", "ticks", true), "junit-three": report("c.test.ts", "fine", false) } };

test("it stops at the first failed job, names its tests, and says how many jobs are to come (NS-963)", async () => {
  looks = [GOING, GOING, FIRST, BOTH];
  const w = (await go()) as Watched;
  expect(w).toMatchObject({ run: { id: 7, branch: "b" }, conclusion: "", failed: [{ name: "one", steps: ["Run tests"], at: 200 }], tests: [{ spec: "a.test.ts", test: "lights" }], jobs: { done: 2, of: 3 } });
  expect(slept).toEqual([20_000, 20_000]);
  expect([...failedLines(w.failed, ["behind"]), ...endLines(w)]).toEqual([
    "3:20  failed  one  (Run tests)", "    behind", "CI 7 on b at abc: still going, 1 of 3 jobs to come: hs ci watch 7 --all follows it to the end", "  1 failed test in 1 file: a.test.ts",
  ]);
  // One commit is the culprit already; of several, the command that finds it is given (NS-1013).
  expect(endLines(w, 1)).toHaveLength(2);
  expect(endLines(w, 12)[2]).toBe("  which of its 12 commits did it: hs proofs blame a.test.ts --tip abc");
  // Nothing is downloaded before a job fails, and never what is no report.
  expect(calls.filter((c) => c.includes("/zip"))).toEqual(["/actions/artifacts/0/zip"]);
});

test("with all, it goes on to the end and says each failure once, as it is known", async () => {
  looks = [GOING, FIRST, FIRST, BOTH];
  const said: string[] = [];
  const w = (await go({ all: true, every: 60, say: (n) => said.push([...n.failed.map((f) => f.name), ...n.tests.map((t) => t.test)].join(" ")) })) as Watched;
  expect(said).toEqual(["one lights", "two ticks"]);
  expect([w.conclusion, w.failed.length, w.tests.length]).toEqual(["failure", 2, 2]);
  expect(slept).toEqual([60_000, 60_000, 60_000]);
});

test("a green run ends quietly, with no report asked for; a commit with no run, no token, and a GitHub that stays away are said", async () => {
  looks = [GOING, { status: "completed", conclusion: "success", jobs: { lint: "success", one: "success", two: "success" } }];
  expect(await go()).toMatchObject({ conclusion: "success", failed: [], tests: [] });
  expect(calls.some((c) => c.includes("artifacts"))).toBe(false);
  expect(await go({ sha: "none" })).toEqual({ problem: "no run of any workflow is there for none: push it, or name a run" });
  expect(await go({ env: {} })).toEqual({ problem: "no GITHUB_TOKEN or GH_TOKEN in the environment" });
  // A network that drops out and comes back is waited for; one that does not, is not.
  down = 4;
  expect(await go()).toMatchObject({ conclusion: "success" });
  down = 99;
  expect(((await go()) as { problem: string }).problem).toContain("502, 5 times in a row; the run goes on: https://github.com/acme/widgets/actions/runs/7");
});

test("a report that cannot be read names nothing, and its job is said all the same", async () => {
  looks = [{ ...FIRST, reports: { "junit-one": Buffer.from("not a zip at all, but long enough") } }];
  const w = (await go()) as Watched;
  expect(w).toMatchObject({ failed: [{ name: "one" }], tests: [] });
  expect(endLines(w)[1]).toBe("  no report or log of a failed job names a test: gh run view --job 1 --log-failed");
});

test("where no report names a test, the failed job's log does (NS-1050)", async () => {
  looks = [{ ...FIRST, reports: {} }];
  const log = "##[group]a.test.ts:\n(fail) lights [1.00ms]\n 0 pass\n 1 fail\n";
  const w = (await go({ fetch: (async (url: string) => (url.endsWith("/actions/jobs/1/logs") ? new Response(log) : fake(url))) as never })) as Watched;
  expect(w.tests).toEqual([{ spec: "a.test.ts", test: "lights" }]);
});
