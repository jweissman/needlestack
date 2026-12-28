// NS-965: a red test that another branch has open already, with the same unlanded commits.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { knownOf } from "./commands/kit.ts";
import { behindLines } from "./views/behind.ts";
import { context } from "./commands/kit.ts";

let root: string;
let day = 1;
const git = (...a: string[]) => {
  const at = `2026-12-01T00:00:${String(day++).padStart(2, "0")}Z`;
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root, stdin: "ignore", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  if (r.exitCode) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const commit = (name: string) => (writeFileSync(join(root, name.replaceAll(" ", "-")), name), git("add", "-A"), git("commit", "-qm", name), git("rev-parse", "HEAD"));
let id = 0;
/** A run of CI at a commit, in which the lamp was lit or was not. */
const ran = (branch: string, sha: string, hour: number, status: "failed" | "passed") => {
  const mirror = join(root, ".git/haystack/mirror/github");
  const at = `2026-12-02T${String(hour).padStart(2, "0")}:00:00Z`;
  mkdirSync(join(mirror, "tests"), { recursive: true });
  writeFileSync(join(mirror, "tests", `${++id}-1.json.gz`), gzipSync(JSON.stringify([{ report: "j", file: "lamp.test.ts", ms: 1, timed: "suite", cases: [{ name: "lamp > lights", status, ms: 1 }] }])));
  appendFileSync(join(mirror, "runs.ndjson"), `${JSON.stringify({ id, attempt: 1, workflow: "CI", path: ".github/workflows/ci.yml", event: "push", branch, sha, conclusion: status === "failed" ? "failure" : "success", created_at: at, started_at: at, completed_at: at, observed_at: at, reports: "kept", jobs: [] })}\n`);
};
const asked = async (revision: string, branch?: string) => {
  const { known, lines } = await knownOf(await context(root), [{ spec: "lamp.test.ts", test: "lamp > lights", revision, ...(branch ? { branch } : {}) }], "2026-12-02T12:30:00Z");
  return { shared: known[0]?.shared, lines: lines.slice(lines.findIndex((l) => l.startsWith("  before")) + 1) };
};
const at: Record<string, string> = {};

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-shared-")));
  writeFileSync(join(root, ".haystack"), "");
  git("init", "-q", "-b", "main");
  commit("begin");
  git("checkout", "-qb", "join");
  commit("a wick");
  at.join = commit("more oil");
  // The same two commits, rebased onto a trunk that went on, and one more.
  git("checkout", "-q", "main");
  at.trunk = commit("the trunk goes on");
  git("checkout", "-qb", "mine");
  git("cherry-pick", at.join + "~1", at.join);
  at.before = git("rev-parse", "HEAD");
  at.mine = commit("only mine");
  git("checkout", "-qb", "mended", at.before);
  at.mended = commit("trim the wick");
  git("checkout", "-qb", "apart", "main");
  at.apart = commit("a bell");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a red test names the branch that shares its unlanded commits, rebased or not, and the later run that passes with them (NS-965)", async () => {
  ran("mine", at.before!, 8, "failed"); // its own earlier run is not another's
  ran("apart", at.apart!, 9, "failed"); // red too, and nothing in common but the trunk
  ran("gone", "f".repeat(40), 9, "failed"); // never fetched
  expect(await asked(at.mine!, "mine")).toEqual({ shared: undefined, lines: [] });

  ran("join", at.join!, 10, "failed");
  expect((await asked(at.mine!, "mine")).lines).toEqual(["  shared   red on join too (run 4), which has 2 of the 3 commits here that the trunk lacks"]);

  ran("apart", at.apart!, 11, "passed"); // it passes, and has none of them
  ran("mended", at.mended!, 13, "passed"); // later than the failure asked about, and known all the same
  const { shared, lines } = await asked(at.mine!, "mine");
  expect(shared).toMatchObject({ branch: "join", run: 4, commits: 2, of: 3, passes: { branch: "mended", run: 6, more: [{ subject: "trim the wick" }] } });
  expect(lines.slice(1)).toEqual(["  passes   on mended (run 6), which has the same 2 and 1 commit not here:", `           ${git("rev-parse", "--short", at.mended!)} trim the wick`]);

  // On the trunk there is nothing unlanded to share.
  expect((await asked(at.trunk!, "main")).lines).toEqual([]);
});

test("a run that passes with the same commits and none besides points back to this branch; one from before the red is no mend", async () => {
  ran("again", at.before!, 14, "passed");
  expect((await asked(at.mine!, "mine")).lines.at(-1)).toBe("  passes   on again (run 7), which has the same 2 and none that is not here: look at what only this branch has, or run it again");
  // Asked of the mended branch, the pass at that very commit is its own.
  expect((await asked(at.join!, "join")).shared).toMatchObject({ branch: "mine", commits: 2, of: 2, passes: { branch: "again" } });
  ran("mine", at.before!, 15, "failed");
  expect((await asked(at.join!, "join")).shared?.passes).toMatchObject({ branch: "again" });
});

test("of several failures, those of this branch alone come first, and the shared ones are counted by branch", () => {
  const one = (name: string, on?: string, mended?: string) => ({ spec: "x", test: name, claims: [], commits: [], before: { times: 0 }, ...(on ? { shared: { branch: on, run: 1, at: "", commits: 1, of: 1, ...(mended ? { passes: { branch: mended, run: 2, at: "", more: [] } } : {}) } } : {}) });
  const lines = behindLines([one("a", "p"), one("b", "q", "r"), one("c", "q", "r"), one("d")]);
  expect(lines.filter((l) => l.startsWith("x "))).toEqual(["x › d", "x › a", "x › b"]);
  expect(lines.slice(-3)).toEqual(["and 1 more failed test", "3 of these 4 are red elsewhere too, on branches with commits in common: q (2), p (1)", "2 of them pass somewhere since: r (2)"]);
  expect(behindLines([one("d"), one("e")]).join()).not.toContain("elsewhere");
});
