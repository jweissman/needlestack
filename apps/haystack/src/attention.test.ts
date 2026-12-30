import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { approvalsOf, attention, attentionFrame, ownersLine, ownersOf, type Attention, type Signals } from "./attention.ts";

import { draw } from "./frame.ts";

// NS-322: one feed of what needs a person, decided by rules from structured signals; never by a model.

const now = new Date("2026-12-07T12:00:00Z");
const drawn = (a: Attention) => draw(attentionFrame(a, "travel"));
const quiet: Signals = { verify: { status: "passed", revision: "abc1234", at: "2026-12-07T11:00:00Z", behind_head: false, detail: [] }, stopTheLine: [], decisions: [], constraints: [], now };

test("a quiet repository says nothing needs you, in so many words", () => {
  const a = attention(quiet);
  expect(a).toEqual({ needs: [], watching: [] });
  expect(drawn(a)).toBe("ATTENTION  travel · nothing needs you");
});

test("what needs a person: failing checks here, stop-the-line work, a failed provider, decisions, waiting work; the rest is watched", () => {
  const s: Signals = {
    verify: { status: "failed", outcome: "fails", revision: "abc1234", at: "2026-12-07T11:00:00Z", behind_head: false, detail: ["pin: travel/ferry does not hold", "ratchet: tests regressed"] },
    stopTheLine: [{ id: "X-9", what: "the build eats data" }],
    decisions: [{ id: "X-4", what: "choose a licence", holds: 3 }],
    constraints: [
      { check: "review", verdict: "warn", says: "2 lane(s) have waited over 2 days for a decision", next: "hs lane list" },
      { check: "intake", verdict: "warn", says: "130 open (budget 120)", next: "hs tidy" },
      { check: "initiatives", verdict: "ok", says: "3 active (limit 3)" },
    ],
    providers: "provider specs: the last attempt failed: provider specs exited 2; provider docs: accepted at 1111111, HEAD is 2222222 (stale)",
    now,
  };
  const a = attention(s);
  expect(a.needs.map((n) => n.says)).toEqual([
    "Checks fail at this revision: pin: travel/ferry does not hold (and 1 more)",
    "Stop the line: X-9 the build eats data",
    "provider specs: the last attempt failed: provider specs exited 2",
    "Decide X-4: choose a licence (holds 3 items back)",
    "2 lane(s) have waited over 2 days for a decision",
  ]);
  expect(a.watching.map((w) => w.says)).toEqual(["provider docs: accepted at 1111111, HEAD is 2222222 (stale)", "130 open (budget 120)"]);
  // The same signals give the same feed: nothing in it is a judgement call.
  expect(attention(s)).toEqual(a);
  const lines = drawn(a).split("\n");
  expect(lines[0]).toBe("ATTENTION  travel · 5 things need you");
  expect(lines[1]).toStartWith("  needs    Checks fail at this revision");
  expect(lines).toHaveLength(8); // five needs, two watched, and nothing for the parts with nothing in them
});

test("checks that could not run, or that are behind the newest change, are said as such", () => {
  expect(attention({ ...quiet, verify: { ...quiet.verify!, status: "failed", outcome: "unknown", detail: ["ratchet: tests could not be measured (killed by SIGTERM)"] } }).needs[0]!.says).toBe(
    "The checks could not run at this revision: ratchet: tests could not be measured (killed by SIGTERM)",
  );
  const behind = attention({ ...quiet, verify: { ...quiet.verify!, status: "failed", behind_head: true } });
  expect(behind.needs).toEqual([]);
  expect(behind.watching[0]!.says).toBe("The newest change is not checked yet (last check failed at abc1234, 1h ago)");
  expect(attention({ ...quiet, verify: undefined }).watching[0]!.says).toBe("Nothing has checked this repository yet");
});

// NS-432: what needs a decision, what is ready, what just landed, each with its reason and a command.
type Receipt = Parameters<typeof approvalsOf>[0][number];
const refused = (id: string, branch: string, tip: string, over: Partial<Receipt> = {}): Receipt => ({
  id, at: "2026-12-07T10:00:00Z", status: "config-refused", changes: [{ name: branch, branch, commits: 1, tip, status: "stacked" }],
  config: { diff: "", removed: [], changed: [], added: [], loosened: ["repo:test (test)"] }, ...over,
} as Receipt);

test("a landing refused until a person approves needs one, while its branch stands where it was judged", () => {
  const at = (tips: Record<string, string>) => (b: string) => tips[b];
  const one = refused("L-1", "lane/keys", "aaa");
  expect(approvalsOf([one], at({ "lane/keys": "aaa" }))).toEqual([{ ref: "lane/keys", landing: "L-1", at: one.at, status: "config-refused", what: ["repo:test (test)"] }]);
  expect(approvalsOf([one], at({ "lane/keys": "bbb" }))).toEqual([]); // it has moved on: what was refused is not what is there
  expect(approvalsOf([one], at({}))).toEqual([]); // deleted
  // Newest first: a later landing of the same branch settles it, and a dry run settles nothing.
  expect(approvalsOf([refused("L-2", "lane/keys", "aaa", { status: "landed" }), one], at({ "lane/keys": "aaa" }))).toEqual([]);
  expect(approvalsOf([refused("L-2", "lane/keys", "aaa", { status: "dry-run" }), one], at({ "lane/keys": "aaa" }))).toHaveLength(1);
  const a = attention({ ...quiet, approvals: approvalsOf([one], at({ "lane/keys": "aaa" })) });
  expect(a.needs).toEqual([{ says: "Approve or refuse lane/keys: it loosens the landing gate (repo:test (test)), refused 2h ago in L-1", next: "hs land lane/keys --dry-run" }]);
});

test("a person's items are named up to five, and the rest counted, never dropped", () => {
  const decisions = Array.from({ length: 8 }, (_, k) => ({ id: `X-${k}`, what: "choose", holds: 0 }));
  const { needs } = attention({ ...quiet, decisions });
  expect(needs).toHaveLength(6);
  expect(needs[5]).toEqual({ says: "3 more questions need a ruling", next: "hs decide" });
});

test("the heading agrees with what is under it: a check grown old is said once, where it is watched, and a step that is next is no nothing (NS-1029)", () => {
  const next = (rule: string, command: string) => ({ next: { rule, says: `do ${rule}`, command, because: [] }, trunk: { state: "green", line: "" }, lanes: [], queue: { counts: {}, faults: 0 } }) as unknown as NonNullable<Attention["briefing"]>;
  const page = (rule: string, command: string, watching: Attention["watching"] = []) => drawn({ needs: [], watching, briefing: next(rule, command) });
  const old = page("stale-gate", "hs verify", [{ says: "The newest change is not checked yet", next: "hs verify" }]);
  expect(old).toStartWith("ATTENTION  travel · nothing needs you");
  expect([old.includes("do stale-gate"), old.match(/hs verify/g)?.length]).toEqual([false, 1]);
  // One that nothing else speaks of is still the next step, and so is a red trunk.
  for (const [rule, command] of [["stale-gate", "hs gate land"], ["red-trunk", "hs landing resume Q-1"]] as const) {
    expect(page(rule, command)).toStartWith("ATTENTION  travel · one step is next");
    expect(page(rule, command)).toContain(`do ${rule}  → ${command}`);
  }
  expect(page("ranked-work", "hs show X-1")).toStartWith("ATTENTION  travel · nothing needs you"); // an offer, as what is ready is
});

test("a named owner, a category and no owner stay apart", () => {
  const owners = ownersOf([{ owner: "ana" }, { owner: "ana" }, { owner: "agent" }, { owner: "human" }, { owner: undefined }, { owner: "—" }, { owner: " " }]);
  expect(owners).toEqual({ named: { ana: 2 }, agent: 1, human: 1, unassigned: 3 });
  const a = attention({ ...quiet, owners, ready: [{ id: "X-1", what: "add fruit", reasons: ["P1", "in sprint S-2"] }, { id: "X-2", what: "count", owner: "ana", reasons: ["P2"] }],
    landed: [1, 2, 3, 4, 5].map((k) => ({ id: `L-${k}`, at: "2026-12-07T09:00:00Z", refs: [`lane${k}`], closed: k === 1 ? ["X-7"] : [] })) });
  const text = drawn(a);
  expect(text).toContain("  ready    X-1 add fruit (P1, in sprint S-2, no owner)\n");
  expect(text).toContain("(P2, owner ana)");
  expect(text).toContain("  landed   lane1 3h ago: closed X-7\n");
  expect(text).toContain("lane3 3h ago (and 2 earlier)");
  expect(text).toStartWith("ATTENTION  travel · nothing needs you");
  // Whose the work is is a word of its own (hs attention owners).
  expect(ownersLine(owners)).toBe("ana 2 · any agent 1 · any person 1 · no owner 3");
});

// NS-773: the feed looks at the repository once. A git wrapper early in PATH writes down every process hs starts.
test("attention asks git no question twice, however many parts want the answer", () => {
  const dir = mkdtempSync(join(tmpdir(), "hs-attention-git-"));
  try {
    const root = join(dir, "repo");
    const log = join(dir, "git.log");
    const env = { ...process.env, HAYSTACK_LANES: join(dir, "lanes"), HAYSTACK_TELEMETRY: "off" };
    const run = (cmd: string[], extra: Record<string, string> = {}) => {
      const r = Bun.spawnSync(cmd, { cwd: root, env: { ...env, ...extra }, stdout: "pipe", stderr: "pipe" });
      if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${r.stderr.toString()}`);
      return r.stdout.toString();
    };
    const git = (...args: string[]) => run(["git", ...args]);
    const hs = (args: string[], extra?: Record<string, string>) => run([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, ...args], extra);
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, ".haystack"), `[repository]\n[register]\nsources = ["docs/register.md"]\n`);
    writeFileSync(join(root, "docs/register.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| R-1 | a thing | feature | open | P1 |\n");
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@t");
    git("config", "user.name", "t");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    // A trunk with an upstream it is level with, a recorded lane and a worktree nobody claimed: each makes a part ask.
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("config", "remote.origin.url", ".");
    git("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
    git("config", "branch.main.remote", "origin");
    git("config", "branch.main.merge", "refs/heads/main");
    hs(["lane", "add", "R-1"]);
    git("worktree", "add", "-q", "-b", "stray", join(dir, "stray"));
    const real = Bun.which("git")!;
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "bin/git"), `#!/bin/sh\necho "$(pwd) $*" >> "${log}"\nexec "${real}" "$@"\n`);
    chmodSync(join(dir, "bin/git"), 0o755);
    hs(["attention"], { PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}` });
    const asked = readFileSync(log, "utf8").trim().split("\n");
    expect(asked.filter((q, k) => asked.indexOf(q) !== k)).toEqual([]);
    expect(asked.filter((q) => / status /.test(q))).toHaveLength(1);
    expect(asked.filter((q) => / worktree list /.test(q))).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
