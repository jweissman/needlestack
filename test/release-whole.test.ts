// A release is public only once its files are there (NS-1026). The workflow's own steps are run against a gh that keeps a release in a file. Tier 0: no network.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Step = { name?: string; run?: string };
const jobs = (Bun.YAML.parse(readFileSync(join(import.meta.dir, "../.github/workflows/release.yml"), "utf8")) as { jobs: Record<string, { steps: Step[] }> }).jobs;
const step = (job: string, name: string) => jobs[job]!.steps.find((s) => s.name === name)!.run!;
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A gh whose release is release.json; each thing it is asked goes to log, with whether the release was public by then and how many files it had. */
const GH = `#!${process.execPath}
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const [, what, , ...rest] = process.argv.slice(2);
const has = existsSync("release.json");
let r = has ? JSON.parse(readFileSync("release.json", "utf8")) : undefined;
if (what === "view") { if (!has) process.exit(1); if (rest.includes("-q")) console.log(Bun.spawnSync(["jq", "-r", rest[rest.indexOf("-q") + 1]], { stdin: Buffer.from(JSON.stringify(r)) }).stdout.toString().trim()); process.exit(0); }
if (what === "create") r = { isDraft: rest.includes("--draft"), assets: [] };
if (what === "upload") { if (process.env.UPLOAD_FAILS) process.exit(1); r.assets = rest.filter((a) => !a.startsWith("--")).map((name) => ({ name })); }
if (what === "edit" && rest.includes("--draft=false")) r.isDraft = false;
writeFileSync("release.json", JSON.stringify(r));
appendFileSync("log", what + " " + (r.isDraft ? "draft" : "public") + " " + r.assets.length + "\\n");
`;
function run(script: string, env: Record<string, string> = {}, release?: object) {
  const dir = mkdtempSync(join(tmpdir(), "hs-release-"));
  made.push(dir);
  mkdirSync(join(dir, "bin")), mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "bin/gh"), GH), chmodSync(join(dir, "bin/gh"), 0o755);
  for (const f of ["dist/hs-a", "dist/hsr-a", "dist/SHA256SUMS", "install.sh"]) writeFileSync(join(dir, f), f);
  writeFileSync(join(dir, "CHANGELOG.md"), "# Changes\n\n## v9.9.9\n\nnew\n");
  writeFileSync(join(dir, "package.json"), '{ "version": "9.9.9" }');
  if (release) writeFileSync(join(dir, "release.json"), JSON.stringify(release));
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: dir });
  git("init", "-q", "-b", "main"), git("add", "-A"), git("commit", "-qm", "one"), git("tag", "v9.9.9"), git("remote", "add", "origin", ".");
  const r = Bun.spawnSync(["bash", "-e", "-c", script], { cwd: dir, env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, TAG: "v9.9.9", VERSION: "9.9.9", GITHUB_OUTPUT: join(dir, "out"), ...env }, stdout: "pipe", stderr: "pipe" });
  const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "");
  return { code: r.exitCode, said: r.stdout.toString() + r.stderr.toString(), log: read("log").trim().split("\n"), release: read("release.json") && JSON.parse(read("release.json")), out: read("out") };
}
const publish = step("publish", "a draft gets every file, and only then is it public");

test("no release is public with a file missing", () => {
  const { code, log } = run(publish);
  expect([code, log]).toEqual([0, ["create draft 0", "upload draft 4", "edit public 4"]]);
});

test("where the upload fails the release stays a draft, and the job is red", () => {
  const { code, release } = run(publish, { UPLOAD_FAILS: "1" });
  expect(code).not.toBe(0);
  expect(release).toEqual({ isDraft: true, assets: [] });
});

test("a draft that was left behind is taken up again, with all of its files or some; one that is public is not touched", () => {
  const resume = step("prepare", "a release whose tag exists but was never published resumes from that tag");
  for (const assets of [[], [{ name: "hs-a" }]]) {
    expect(run(resume, {}, { isDraft: true, assets }).out).toBe("resume=true\n");
    expect(run(publish, {}, { isDraft: true, assets }).log).toEqual(["upload draft 4", "edit public 4"]);
  }
  const whole = run(resume, {}, { isDraft: false, assets: [{ name: "hs-a" }] });
  expect([whole.code, whole.out]).toEqual([1, ""]);
  expect(whole.said).toContain("already released with 1 files");
});
