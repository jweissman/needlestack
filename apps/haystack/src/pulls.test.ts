// NS-638: open pull requests are a recorded observation; only an explicit refresh calls GitHub.
import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPulls, refreshPulls, renderPulls } from "./pulls.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
const hs = (...args: string[]) => {
  const p = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", GITHUB_TOKEN: "", GH_TOKEN: "" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};

// A recorded GitHub response: one open pull request, one failing check, one approval.
const recorded: Record<string, unknown> = {
  "/pulls?state=open": [{ number: 7, title: "Add a thing", user: { login: "ana" }, draft: false, head: { sha: "abc" } }],
  "/check-runs": { check_runs: [{ name: "test", status: "completed", conclusion: "failure" }] },
  "/reviews": [{ user: { login: "bo" }, state: "APPROVED" }],
};
const calls: string[] = [];
const fake = async (url: string) => {
  calls.push(url);
  const key = Object.keys(recorded).find((k) => url.includes(k));
  return key ? new Response(JSON.stringify(recorded[key])) : new Response("no", { status: 404 });
};
const env = { GITHUB_TOKEN: "t" };

beforeEach(() => {
  calls.length = 0;
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-pulls-")));
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["r.md"]\n`);
  writeFileSync(join(root, "r.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| A-1 | one | feature | closed | P2 |\n");
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", "git@github.com:acme/widgets.git");
  git("add", "-A");
  git("commit", "-qm", "fixture");
});

test("a refresh records the open pull requests with their source and time", async () => {
  const at = new Date("2026-12-17T10:00:00Z");
  const r = await refreshPulls(root, { env, fetch: fake as never, now: at });
  expect(r.ok).toBe(true);
  expect(calls[0]).toContain("/repos/acme/widgets/pulls?state=open");
  expect(readPulls(root)).toMatchObject({ source: "github:acme/widgets", observed_at: at.toISOString(), pulls: [{ number: 7, author: "ana", checks: "1 not passing", reviews: ["APPROVED"] }] });
  expect(renderPulls(root, new Date("2026-12-17T10:03:00Z"))).toEqual(["pull requests: 1 open, observed 3m ago from github:acme/widgets", "  #7 1 not passing · approved  Add a thing (ana)"]);
});

test("after ten minutes the observation is stale and names the refresh command", async () => {
  await refreshPulls(root, { env, fetch: fake as never, now: new Date("2026-12-17T10:00:00Z") });
  expect(renderPulls(root, new Date("2026-12-17T10:11:00Z"))[0]).toContain("stale, `hs ci --pulls --refresh` refreshes");
});

test("hs ci --pulls and hs next show a recorded observation and never call GitHub", async () => {
  await refreshPulls(root, { env, fetch: fake as never, now: new Date(Date.now() - 20 * 60_000) });
  calls.length = 0;
  for (const args of [["ci", "--pulls"], ["next"]]) {
    const r = hs(...args);
    if (args[0] === "ci") expect(r.out).toContain("1 open, observed 20m ago from github:acme/widgets; stale, `hs ci --pulls --refresh` refreshes");
  }
  expect(JSON.parse(hs("next", "--json").out).pulls.source).toBe("github:acme/widgets");
  expect(calls).toEqual([]);
});

test("nothing recorded: a read says not observed and the command that observes", () => {
  expect(hs("ci", "--pulls").out).toContain("not observed; `hs ci --pulls --refresh` observes them");
  expect(hs("next").out).not.toContain("pull requests");
});

test("no token: the collector says so and records nothing; a network error keeps the previous observation", async () => {
  const none = await refreshPulls(root, { env: {}, fetch: fake as never });
  expect(none).toEqual({ ok: false, message: expect.stringContaining("no GITHUB_TOKEN or GH_TOKEN") });
  expect(calls).toEqual([]);
  expect(readPulls(root)).toBeUndefined();
  await refreshPulls(root, { env, fetch: fake as never, now: new Date("2026-12-17T10:00:00Z") });
  const down = await refreshPulls(root, { env, fetch: (async () => { throw new Error("offline"); }) as never });
  expect(down.ok).toBe(false);
  expect(down.message).toContain("previous observation is kept");
  expect(readPulls(root)?.observed_at).toBe("2026-12-17T10:00:00.000Z");
  const r = hs("ci", "--pulls", "--refresh");
  expect(r.code).toBe(1);
  expect(r.out).toContain("no GITHUB_TOKEN");
});

test("NS-638: a pull request's title and author reach the terminal without control characters", async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "pulls-esc-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root, stdin: "ignore" });
  Bun.spawnSync(["git", "remote", "add", "origin", "https://github.com/acme/widgets.git"], { cwd: root, stdin: "ignore" });
  const json = (v: unknown) => new Response(JSON.stringify(v));
  const fake = async (url: string) =>
    url.includes("/pulls?") ? json([{ number: 9, title: "evil\x1b[2J\x1b]0;pwned\x07title", user: { login: "m\x1b[31mallory" }, draft: false, head: { sha: "abc" } }])
    : url.includes("/check-runs") ? json({ check_runs: [] })
    : json([]);
  const { refreshPulls, renderPulls } = await import("./pulls.ts");
  expect((await refreshPulls(root, { env: { GITHUB_TOKEN: "t" }, fetch: fake as any })).ok).toBe(true);
  const out = renderPulls(root).join("\n");
  expect(out).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f]/);
  expect(out).toContain("#9");
});
