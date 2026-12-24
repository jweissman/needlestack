// NS-491: hs next is at most four steps, each a different intent, each a real hs command; it only reads.
import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { COMMANDS } from "./commands/index.ts";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;
let runs: string;

const write = (p: string, t: string) => {
  mkdirSync(dirname(join(root, p)), { recursive: true });
  writeFileSync(join(root, p), t);
};
const git = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, stdout: "pipe", stderr: "pipe" });
const hs = (...args: string[]) => {
  const p = Bun.spawnSync(["bun", CLI, ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1" } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const options = () => (JSON.parse(hs("next", "--json").out) as { schema: number; options: { intent: string; command: string; why: string }[] }).options;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-next-")));
  runs = join(mkdtempSync(join(tmpdir(), "hs-next-runs-")), "runs.log");
  write(".haystack", `[register]\nsources = ["docs/register.md"]\n\n[support.test]\ncommand = "echo ran >> ${runs}; echo '1 pass'"\n`);
  write("docs/register.md", "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| A-1 | one | feature | closed | P2 |\n");
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "fixture");
});

const receipt = (e: object) => {
  const dir = join(root, ".git", "haystack");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "receipts.ndjson"), `${JSON.stringify({ run: "r1", revision: "abc", runner: "local", finished_at: new Date().toISOString(), digest: {}, ...e })}\n`);
};

test("nothing pending prints one line", () => {
  const r = hs("next");
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("✓ nothing needs you: hs stats for where things stand");
  expect(options()).toEqual([]);
});

test("a failing pin receipt gives a fix naming that pin", () => {
  receipt({ capability: "pins", status: "failed", digest: { pins: [{ name: "price/a-dozen", holds: false }] } });
  const o = options();
  expect(o[0]).toMatchObject({ intent: "fix", command: "hs validate price" });
  expect(o[0]!.why).toContain("price/a-dozen");
  expect(hs("next").out).toMatch(/^ {2}fix {5}hs validate price {4}a claim no longer holds/);
});

test("a failing ratchet receipt gives a fix naming the ratchet", () => {
  receipt({ capability: "ratchets", status: "failed", digest: { ratchets: [{ name: "todos", status: "regressed", reading: 2, baseline: 1 }] } });
  expect(options()[0]).toMatchObject({ intent: "fix", command: "hs ratchets todos --run" });
});

test("a look at the ratchets that started no suite is no failure to fix (NS-836)", () => {
  receipt({ capability: "ratchets", status: "unknown", digest: { ratchets: [{ name: "tests", status: "error", stale: true, reading: 2, baseline: 2 }] } });
  expect(options().filter((o) => o.intent === "fix")).toEqual([]);
});

test("a lane with commits ahead gives a ship; a human-owned item gives a decide that points at hs decide", () => {
  const lane = join(tmpdir(), `hs-next-lane-${Date.now()}`);
  expect(hs("lane", "new", "x", "--path", lane).code).toBe(0);
  writeFileSync(join(lane, "f.txt"), "x");
  git(lane, "add", "-A");
  git(lane, "commit", "-qm", "work");
  write("docs/register.md", "| id | what | kind | state | pri | owner |\n|---|---|---|---|---|---|\n| A-1 | choose a name | feature | open | P2 | human |\n");
  const o = options();
  expect(o.find((x) => x.intent === "ship")?.command).toStartWith("hs land ");
  expect(o.find((x) => x.intent === "decide")).toMatchObject({ command: "hs decide" });
  expect(o.find((x) => x.intent === "decide")!.why).toContain("1 question needs a ruling: choose a name");
});

test("at most four options, distinct intents, every command is a registered hs command", () => {
  receipt({ capability: "pins", status: "failed", digest: { pins: [{ name: "a/b", holds: false }] } });
  write("docs/register.md", "| id | what | kind | state | pri | owner |\n|---|---|---|---|---|---|\n| A-1 | choose | feature | open | P2 | human |\n| A-2 | build | feature | open | P2 | |\n");
  write("docs/notes.md", "# Notes\n\n- 2026-12-01 joe: a raw note\n");
  const o = options();
  expect(o.length).toBeLessThanOrEqual(4);
  expect(new Set(o.map((x) => x.intent)).size).toBe(o.length);
  expect(o.length).toBeGreaterThanOrEqual(2);
  for (const x of o) {
    expect(x.command).toStartWith("hs ");
    expect(COMMANDS.find(x.command.split(" ")[1]!)).toBeDefined();
    expect(x.why.length).toBeGreaterThan(0);
  }
});

test("hs next runs no support task", () => {
  receipt({ capability: "pins", status: "failed", digest: { pins: [{ name: "a/b", holds: false }] } });
  hs("next");
  hs("next", "--json");
  expect(existsSync(runs) ? readFileSync(runs, "utf8") : "").toBe("");
});

test("held work is not offered as a decision", () => {
  write("docs/register.md", "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| A-1 | stuck | feature | held | P0 |\n");
  expect(options().find((x) => x.intent === "decide")).toBeUndefined();
});

test("a failing gate says which failure, where and how long ago; a later pass supersedes it (NS-519)", () => {
  const dir = join(root, ".git", "haystack");
  mkdirSync(dir, { recursive: true });
  const old = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const gate = { run: "g1", capability: "gate", status: "failed", revision: "178d4c4", runner: "local", finished_at: old, digest: { failures: ["register: no open P0: NS-397"] } };
  writeFileSync(join(dir, "receipts.ndjson"), `${JSON.stringify(gate)}\n`);
  expect(options()[0]).toMatchObject({ intent: "fix", command: "hs gate" });
  expect(options()[0]!.why).toBe("gate failed 2d ago at 178d4c4: register: no open P0: NS-397");
  const pass = { run: "v1", capability: "verify", status: "passed", revision: "abc", runner: "local", finished_at: new Date().toISOString(), digest: {} };
  writeFileSync(join(dir, "receipts.ndjson"), `${JSON.stringify(gate)}\n${JSON.stringify(pass)}\n`);
  expect(options().find((o) => o.intent === "fix")).toBeUndefined();
});

test("NS-589: a branch ahead of trunk gives hs land BRANCH --dry-run, and bare hs says so instead of 'nothing ready to start'", () => {
  git(root, "checkout", "-q", "-b", "feat-x");
  write("x.txt", "x");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "x");
  git(root, "checkout", "-q", "main");
  const o = options();
  expect(o).toHaveLength(1);
  expect(o[0]).toMatchObject({ intent: "ship", command: "hs land feat-x --dry-run" });
  expect(hs().out).toContain("  next     hs land feat-x --dry-run\n");
  expect(hs().out).not.toContain("nothing ready to start");
});

test("NS-602: two or more unowned branches offer the batch (capped at five names), one keeps its dry run", () => {
  for (const n of ["a", "b", "c", "d", "e", "f", "g"]) {
    git(root, "checkout", "-q", "-b", `feat-${n}`, "main");
    write(`${n}.txt`, n);
    git(root, "add", "-A");
    git(root, "commit", "-qm", n);
  }
  git(root, "checkout", "-q", "main");
  const o = options();
  expect(o).toHaveLength(1);
  expect(o[0]!.intent).toBe("ship");
  expect(o[0]!.command).toMatch(/^hs landing enqueue (feat-\w,){4}feat-\w --batch --apply$/);
  expect(o[0]!.why).toContain("7 branches are ahead of trunk (and 2 more not named here)");
  expect(o[0]!.why).toContain("hs landing run --apply");
  expect(hs().out).toContain("  next     7 branches ahead of trunk: hs next\n");
  for (const n of ["c", "d", "e", "f", "g"]) git(root, "branch", "-D", `feat-${n}`);
  expect(options()[0]!.command).toMatch(/^hs landing enqueue feat-\w,feat-\w --batch --apply$/);
});

test("NS-589: a failed landing entry is a fix that names resume and retire; a retired one is not", () => {
  git(root, "checkout", "-q", "-b", "feat-x");
  write("x.txt", "x");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "x");
  git(root, "checkout", "-q", "main");
  expect(hs("landing", "enqueue", "feat-x", "--apply").code).toBe(0);
  const id = (JSON.parse(hs("landing", "queue", "--json").out) as { items: { id: string }[] }).items[0]!.id;
  const file = join(root, ".git", "haystack", "landing-queue.ndjson");
  const t = (from: string, to: string, reason?: string) => `${JSON.stringify({ kind: "transition", id, at: new Date().toISOString(), by: "t", from, to, ...(reason ? { reason } : {}) })}\n`;
  writeFileSync(file, readFileSync(file, "utf8") + t("queued", "gating") + t("gating", "failed", "gate broke"));
  const o = options();
  expect(o[0]).toMatchObject({ intent: "fix", command: "hs landing queue" });
  expect(o[0]!.why).toContain(`hs landing resume ${id} --apply`);
  expect(o[0]!.why).toContain(`hs landing retire ${id}`);
  expect(o.length).toBeLessThanOrEqual(4);
  expect(new Set(o.map((x) => x.intent)).size).toBe(o.length);
  expect(hs().out).toContain(`resume or retire ${id}`);
  expect(hs("landing", "retire", id, "--reason", "dropped", "--apply").code).toBe(0);
  expect(options().some((x) => x.why.includes(id))).toBe(false);
});

test("a CI run on trunk that failed is a fix, though the task said green; a clean answer is not (NS-690)", () => {
  write(".haystack", `${readFileSync(join(root, ".haystack"), "utf8")}\n[support.trunk]\ncommand = "echo ran >> ${runs}"\n\n[land]\ntrunk_status = "trunk"\n`);
  const said = (result: string[], more: object = {}) => receipt({ capability: "repo:trunk", status: "passed", digest: { exit_code: 0, result }, ...more });
  said(["failed run: https://x.invalid/4 at 44444444, and a later run passed"]);
  expect(options()[0]).toMatchObject({ intent: "fix", command: "hs support trunk", why: expect.stringContaining("CI on trunk failed: https://x.invalid/4 at 44444444, and a later run passed") });
  said([], { status: "failed", digest: { exit_code: 1 } });
  expect(options()[0]!.why).toContain("CI on trunk is red");
  // NS-791: the trunk has moved since, so what was said of the older commit is a reason to ask, not its state.
  said([], { status: "failed", digest: { exit_code: 1 }, revision: git(root, "rev-parse", "HEAD").stdout.toString().trim() });
  expect(options()[0]!.why).toContain("CI on trunk is red");
  git(root, "commit", "-q", "--allow-empty", "-m", "another change");
  expect(options()[0]).toMatchObject({ intent: "fix", command: "hs support trunk", why: expect.stringMatching(/^CI on trunk was red 1 commit ago \(asked \d+s ago\): ask again$/) });
  said([]);
  expect(options().filter((o) => o.intent === "fix")).toEqual([]);
  // It reads the answer on record; it never asks.
  expect(existsSync(runs)).toBe(false);
});

test("an open P0 defect is the fix where there is no sprint; a P1 is only the next work, and a held or closed P0 is neither", () => {
  const rows = (...r: string[]) => write("docs/register.md", `| id | what | kind | state | pri |\n|---|---|---|---|---|\n${r.join("\n")}\n`);
  rows("| A-1 | a feature | feature | open | P1 |", "| D-1 | it hangs | defect | open | P0 |");
  const [fix, then] = options();
  expect(fix).toMatchObject({ intent: "fix", command: "hs register show D-1", why: "P0 defect, open: it hangs" });
  expect(then).toMatchObject({ intent: "learn", command: "hs register show A-1" }); // and it is not offered twice
  rows("| D-2 | it limps | defect | open | P1 |", "| D-3 | parked | defect | held | P0 |", "| D-4 | done | defect | closed | P0 |");
  expect(options().map((o) => [o.intent, o.command])).toEqual([["learn", "hs register show D-2"]]);
});
