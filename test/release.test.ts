// NS-358: a release is one run. The script moves every pin and writes the notes; it refuses what cannot be released.
import { afterAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bump, ids, newer, notes, PINNED, record } from "../scripts/release.ts";

const REPO = new URL("..", import.meta.url).pathname;
const { version } = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { version: string };
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=t@example.invalid", "-c", "user.name=t", ...a], { cwd, stdout: "pipe", stderr: "pipe" });

function copy(): string {
  const root = mkdtempSync(join(tmpdir(), "hs-release-"));
  made.push(root);
  for (const f of [...PINNED, "CHANGELOG.md"]) {
    mkdirSync(join(root, f, ".."), { recursive: true });
    cpSync(join(REPO, f), join(root, f));
  }
  return root;
}

test("versions only move forward, and IDs are read from subjects, ranges included", () => {
  expect(newer("0.2.2", "0.2.1")).toBe(true);
  expect(newer("0.10.0", "0.9.9")).toBe(true);
  expect(newer("0.2.1", "0.2.1")).toBe(false);
  expect(newer("0.2.0", "0.2.1")).toBe(false);
  expect(newer("v0.3.0", "0.2.1")).toBe(false);
  expect(ids("NS-353..NS-357: adoption (issue #5)")).toEqual(["NS-353", "NS-354", "NS-355", "NS-356", "NS-357"]);
  expect(ids("NS-351, NS-352: check")).toEqual(["NS-351", "NS-352"]);
});

test("every file that names the version to install is pinned, and a bump moves every pin and nothing else", () => {
  // A new place that names the release must join PINNED, or the next release would leave it behind.
  const grep = Bun.spawnSync(["git", "grep", "-lE", `needlestack(#|/)v${version.replace(/\./g, "\\.")}|HS_VERSION:-v${version.replace(/\./g, "\\.")}`], { cwd: REPO, stdout: "pipe" });
  const naming = grep.stdout.toString().trim().split("\n").filter((f) => f && f !== "CHANGELOG.md");
  expect(naming.filter((f) => !PINNED.includes(f))).toEqual([]);

  const root = copy();
  const changed = bump(root, version, "9.9.9");
  expect(changed.sort()).toEqual([...PINNED].sort());
  for (const f of PINNED) {
    const text = readFileSync(join(root, f), "utf8");
    expect(text).not.toContain(`needlestack#v${version}`);
    expect(text).not.toContain(`hs ${version} (`);
  }
  expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version).toBe("9.9.9");
  expect(readFileSync(join(root, "install.sh"), "utf8")).toContain("HS_VERSION:-v9.9.9}");
  // History is not a pin: the changelog keeps the releases it names.
  expect(readFileSync(join(root, "CHANGELOG.md"), "utf8")).toContain(`## v${version}`);
});

test("the notes say what closed and what landed since the last release, and the changelog keeps its history", () => {
  const root = copy();
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "the last release's work");
  git(root, "tag", `v${version}`);
  writeFileSync(join(root, "a.txt"), "a");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "NS-1..NS-2: two things (issue #9)");
  const text = notes(root, { version: "9.9.9", since: `v${version}`, summary: "A summary.", date: "2026-12-09", closed: new Map([["NS-1", "the first thing"], ["NS-2", "the second"]]) });
  expect(text).toStartWith("## v9.9.9 (2026-12-09)\n\nA summary.\n");
  expect(text).toContain("needlestack/v9.9.9/install.sh");
  expect(text).toContain("- NS-1: the first thing\n- NS-2: the second");
  expect(text).toMatch(/- \w{7} NS-1\.\.NS-2: two things \(issue #9\)/);
  expect(text).not.toContain("the last release's work");
  record(root, text);
  const log = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  expect(log).toStartWith("# Changelog\n");
  expect(log.indexOf("## v9.9.9")).toBeLessThan(log.indexOf(`## v${version}`));
  expect(log.match(/^# Changelog/gm)).toHaveLength(1);
});

test("a summary that already lists the items (hs release --apply) is not followed by the same list again", () => {
  const root = copy();
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "NS-1: a thing");
  const summary = "### Fixes\n\n- NS-1: the first thing";
  const text = notes(root, { version: "9.9.9", summary, closed: new Map([["NS-1", "the first thing"]]) });
  expect(text).toContain(summary);
  expect(text).not.toContain("Closed in the register:");
  expect(text.match(/NS-1: the first thing/g)).toHaveLength(1);
});

test("prepare refuses a version that is not newer, or a tag that exists, and changes nothing", () => {
  const root = copy();
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "x");
  git(root, "tag", "v9.9.9");
  const run = (v: string) => Bun.spawnSync([process.execPath, join(REPO, "scripts/release.ts"), "prepare", v, "--root", root], { stdout: "pipe", stderr: "pipe" });
  const old = run(version);
  expect(old.exitCode).toBe(1);
  expect(old.stderr.toString()).toContain("is not a version newer than");
  const taken = run("9.9.9");
  expect(taken.exitCode).toBe(1);
  expect(taken.stderr.toString()).toContain("already exists");
  expect(git(root, "status", "--porcelain").stdout.toString()).toBe("");
});

test("the release this checkout names has its notes in the changelog", () => {
  expect(readFileSync(join(REPO, "CHANGELOG.md"), "utf8")).toContain(`## v${version}`);
});

test("release.yml names the tag it built: v + the version asked for, or the pushed tag (the v0.2.20.2.2 bug)", () => {
  const wf = Bun.YAML.parse(readFileSync(join(REPO, ".github/workflows/release.yml"), "utf8")) as { jobs: { prepare: { steps: { id?: string; run?: string }[] } } };
  const step = wf.jobs.prepare.steps.find((s) => s.id === "tag")!.run!;
  const root = mkdtempSync(join(tmpdir(), "hs-release-tag-"));
  made.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "commit", "-q", "--allow-empty", "-m", "x");
  git(root, "tag", "v1.2.3");
  const out = join(root, "out");
  const run = (env: Record<string, string>) => {
    writeFileSync(out, "");
    const r = Bun.spawnSync(["bash", "-ec", step], { cwd: root, env: { PATH: process.env.PATH!, GITHUB_OUTPUT: out, ...env }, stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: readFileSync(out, "utf8").trim() };
  };
  expect(run({ VERSION: "1.2.3", GITHUB_REF_NAME: "main" })).toEqual({ code: 0, out: "tag=v1.2.3" });
  expect(run({ VERSION: "", GITHUB_REF_NAME: "v1.2.3" })).toEqual({ code: 0, out: "tag=v1.2.3" });
  // A tag that does not exist stops prepare, before any build tries to check it out.
  expect(run({ VERSION: "9.9.9", GITHUB_REF_NAME: "main" }).code).not.toBe(0);
});

test("release.yml runs the release gate before it moves pins, tags or pushes: [gate.release] is enforced, not only declared", () => {
  const wf = Bun.YAML.parse(readFileSync(join(REPO, ".github/workflows/release.yml"), "utf8")) as { jobs: { prepare: { steps: { name?: string; run?: string }[] } } };
  const steps = wf.jobs.prepare.steps;
  const gate = steps.findIndex((s) => s.run?.trim() === "bun bin/hs gate release");
  const prepare = steps.findIndex((s) => s.run?.includes("scripts/release.ts prepare"));
  expect(gate).toBeGreaterThan(-1);
  expect(gate).toBeLessThan(prepare);
});

test("NS-533: notes take the grouped account in place of the flat closed list", () => {
  const root = mkdtempSync(join(tmpdir(), "notes-grouped-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  const text = notes(root, { version: "9.9.9", grouped: "### Fixes\n\n- NS-1: the first thing", closed: new Map([["NS-1", "the first thing"]]) });
  expect(text).toContain("### Fixes\n\n- NS-1: the first thing");
  expect(text).not.toContain("Closed in the register:");
});
