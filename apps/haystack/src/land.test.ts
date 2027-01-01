import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig, type HaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import { boundaryLoosening, type BoundaryConfig } from "./boundaries.ts";
import { configChange, landGate } from "./land-loosening.ts";
import { failureDigest, receiptText, renderLanding, type Landing } from "./landing-record.ts";
import { land } from "./land.ts";
import { ownSourceChanged } from "./land-judge.ts";
import { commonDir, newLane } from "./lanes.ts";
import { landingHistory, renderHistory } from "./landing-history.ts";
import { registerHistory, renderRegisterHistory } from "./register-history.ts";

// A landing is some 50 git commands, and a test here may make several: 20 s was too few on a loaded machine, with nothing hung.
setDefaultTimeout(60_000);

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

function commit(cwd: string, file: string, text = `${file}\n`) {
  writeFileSync(join(cwd, file), text);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", file);
}

// The landing gate here is one support task: the batch passes unless it contains bad.txt.
const CONFIG: HaystackConfig = {
  support: { test: { command: "test ! -f bad.txt", permissions: ["repository:read"] } },
  gate: { land: { requires: ["repo:test"] } },
};

function repo(config: HaystackConfig = CONFIG): RunContext {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-")));
  sh(root, "init", "--quiet", "-b", "main");
  commit(root, "a.txt", "one\n");
  return { root, config, runner: "test", revision: "test" };
}

describe("hs land", () => {
  test("NS-408: a main worktree with tracked changes is refused before anything is stacked or gated", async () => {
    const ctx = repo();
    const a = await newLane(ctx.root, "NS-1");
    commit(a.path, "b.txt");
    writeFileSync(join(ctx.root, "a.txt"), "dirty\n");
    writeFileSync(join(ctx.root, "untracked.txt"), "fine\n");
    const before = sh(ctx.root, "rev-parse", "main");
    await expect(land(ctx, ["NS-1"])).rejects.toThrow(/uncommitted changes to tracked files \(a\.txt\): commit or stash them/);
    expect(sh(ctx.root, "rev-parse", "main")).toBe(before);
    expect(sh(ctx.root, "worktree", "list")).not.toContain("integration");
    expect((await land(ctx, ["NS-1"], { dryRun: true })).status).toBe("dry-run");
    sh(ctx.root, "checkout", "--quiet", "--", "a.txt");
    expect((await land(ctx, ["NS-1"])).status).toBe("landed"); // untracked files do not block
  });

  test("a landing whose gate runs nothing of the repository's own says that no test ran (NS-1110)", async () => {
    const landed = async (requires: string[]) => {
      const ctx = repo({ ...CONFIG, gate: { land: { requires } } });
      commit((await newLane(ctx.root, "NS-1")).path, "b.txt");
      const l = await land(ctx, ["NS-1"]);
      expect(l.status).toBe("landed");
      return l;
    };
    const said = async (requires: string[]) => renderLanding(await landed(requires));
    expect(await said(["pins", "ratchets", "boundaries"])).toContain("warning: no test ran: the gate asks for pins, ratchets, boundaries, which read and run nothing of yours");
    expect(await said(["pins", "repo:test"])).not.toContain("no test ran");
    // As its receipt is read back, too, where what a requirement saw is kept once (NS-1107).
    const kept = JSON.parse(receiptText(await landed(["pins", "ratchets"]))) as Awaited<ReturnType<typeof land>>;
    expect(renderLanding(kept)).toContain("no test ran");
  });

  test.skipIf(!Bun.which("python3"))("a Python lane that breaks its test is the one to blame, though the broken file is as long and as old as the right one", async () => {
    const ctx = repo({ support: { test: { command: "python3 -m unittest discover -s tests", permissions: ["repository:read"] } }, gate: { land: { requires: ["repo:test"] } } });
    mkdirSync(join(ctx.root, "tests"));
    writeFileSync(join(ctx.root, "one.py"), "def one():\n    return 1\n");
    commit(ctx.root, "tests/test_one.py", "import unittest\nfrom one import one\n\nclass T(unittest.TestCase):\n    def test_one(self):\n        self.assertEqual(one(), 1)\n");
    commit((await newLane(ctx.root, "brk")).path, "one.py", "def one():\n    return 2\n");
    const l = await land(ctx, ["brk"]);
    expect([l.status, l.changes[0]!.status]).toEqual(["gate-failed", "culprit"]);
    expect(renderLanding(l)).not.toContain("fails on main itself");
  });

  test("NS-408: a fast-forward that fails after the gate passed is not a success and names the batch head", async () => {
    const ctx = repo();
    // The gate itself moves trunk, every time it runs: the batch head is no longer a descendant when the fast-forward runs, and so
    // is the regated one's (NS-604: gated again once, a second move is a stop).
    ctx.config = { ...CONFIG, support: { test: { command: `git -C ${ctx.root} commit --quiet --allow-empty -m moved`, permissions: ["repository:read"] } } };
    const a = await newLane(ctx.root, "NS-1");
    commit(a.path, "b.txt");
    const l = await land(ctx, ["NS-1"]);
    expect(l.status).toBe("ff-failed");
    expect(l.gate?.passed).toBe(true);
    expect(l.failure).toBeTruthy();
    expect(renderLanding(l)).toContain(`batch head ${l.head}`);
    expect(sh(ctx.root, "log", "--format=%s", "main")).toBe("moved\nmoved\na.txt");
    expect(sh(ctx.root, "rev-parse", `refs/haystack/${l.id}`)).toBe(l.head);
  });

  test("a clean batch of lanes is stacked, gated once and fast-forwarded onto trunk with a receipt", async () => {
    const ctx = repo();
    const a = await newLane(ctx.root, "NS-1");
    const b = await newLane(ctx.root, "NS-2", { cloneUnderMb: 0 });
    commit(a.path, "b.txt");
    commit(b.path, "c.txt");
    commit(ctx.root, "d.txt"); // trunk moved on: lanes are rebased, not merged

    const l = await land(ctx, ["NS-1", "NS-2"]);
    expect(l.status).toBe("landed");
    expect(l.gate?.passed).toBe(true);
    expect(l.gateRuns).toBe(1);
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "stacked"]);
    expect(renderLanding(l)).toContain("✓ landed on main");
    expect(renderLanding(l)).not.toContain("LEFT OUT");
    expect(sh(ctx.root, "log", "--format=%s", "main")).toBe("c.txt\nb.txt\nd.txt\na.txt");
    expect(sh(ctx.root, "rev-list", "--merges", "--count", "main")).toBe("0");
    expect(sh(ctx.root, "status", "--porcelain")).toBe("");
    expect(await Bun.file(l.receipt).json()).toMatchObject({ status: "landed", head: l.head });
    expect(sh(ctx.root, "worktree", "list")).not.toContain("integration");
  });

  test("NS-494: a lane that carries commits already stacked from an earlier lane lands; those commits are skipped by patch-id", async () => {
    const ctx = repo();
    const a = await newLane(ctx.root, "NS-1");
    const b = await newLane(ctx.root, "NS-2", { cloneUnderMb: 0 });
    commit(a.path, "x.txt");
    sh(b.path, "fetch", "--quiet", a.path, "HEAD");
    sh(b.path, "cherry-pick", "FETCH_HEAD"); // b was rebased onto a: it carries a's patch under another sha
    commit(b.path, "y.txt");
    const l = await land(ctx, ["NS-1", "NS-2"]);
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "stacked"]);
    expect(l.status).toBe("landed");
    expect(sh(ctx.root, "log", "--format=%s", "main")).toBe("y.txt\nx.txt\na.txt");
  });

  test("a failing gate is bisected to the culprit and the rest lands; a conflicting lane is set aside", async () => {
    const ctx = repo();
    for (const [branch, file, text] of [["good", "b.txt", "b\n"], ["clash", "a.txt", "two\n"], ["bad", "bad.txt", "x\n"], ["later", "c.txt", "c\n"]] as const) {
      sh(ctx.root, "checkout", "--quiet", "-b", branch, "main");
      commit(ctx.root, file, text);
    }
    sh(ctx.root, "checkout", "--quiet", "main");
    commit(ctx.root, "a.txt", "three\n");
    const before = sh(ctx.root, "rev-parse", "main");

    const dry = await land(ctx, ["good", "bad"], { dryRun: true });
    expect(dry.status).toBe("dry-run");
    expect(dry.changes.map((c) => c.status)).toEqual(["stacked", "culprit"]);
    expect(sh(ctx.root, "rev-parse", "main")).toBe(before);

    const l = await land(ctx, ["good", "clash", "bad", "later"]);
    expect(l.status).toBe("landed");
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "conflict", "culprit", "stacked"]);
    expect(l.changes[2]?.detail).toContain("fails gate land");
    expect(sh(ctx.root, "log", "--format=%s", "main")).toBe("c.txt\nb.txt\na.txt\na.txt");
    expect(await Bun.file(l.receipt).json()).toMatchObject({ status: "landed", head: l.head, gate: { passed: true } });
    expect(renderLanding(l)).toContain("culprit   bad");

    const alone = await land(ctx, ["bad"]);
    expect(alone.status).toBe("gate-failed");
    expect(alone.changes[0]?.status).toBe("culprit");
    expect(alone.gateRuns).toBe(2); // NS-601: trunk alone, then the batch is the one lane (judged first)
    expect(sh(ctx.root, "rev-parse", "main")).toBe(l.head);
  });

  test("NS-871: a lane that fails alone and has another built on it is told to land with that one, or lands with it", async () => {
    const ctx = repo({ ...CONFIG, support: { test: { command: "test ! -f bad.txt -a ! -f worse.txt -a ! -f ugly.txt", permissions: ["repository:read"] } } });
    const [low, top, other] = [await newLane(ctx.root, "low"), await newLane(ctx.root, "top"), await newLane(ctx.root, "other")];
    commit(low.path, "bad.txt");
    sh(top.path, "fetch", "--quiet", low.path, "HEAD");
    sh(top.path, "reset", "--hard", "--quiet", "FETCH_HEAD");
    sh(top.path, "rm", "--quiet", "bad.txt");
    commit(top.path, "worse.txt");
    commit(other.path, "ugly.txt");

    const both = await land(ctx, ["low", "top"], { dryRun: true });
    expect(both.changes.map((c) => c.status)).toEqual(["culprit", "culprit"]);
    expect(both.changes[0]?.detail).toContain("top is built on it and may fix it: land them as one with hs land top, once that lane passes");
    expect(both.changes[1]?.detail).not.toContain("built on it");

    sh(top.path, "rm", "--quiet", "worse.txt");
    commit(top.path, "good.txt");
    const l = await land(ctx, ["low", "other", "top"]);
    expect(l.status).toBe("landed");
    expect(l.changes.map((c) => [c.name, c.status])).toEqual([["low", "stacked"], ["other", "culprit"], ["top", "stacked"]]);
    expect(l.changes[0]?.detail).toBe("failed alone and passes with top, which is built on it");
    expect(sh(ctx.root, "ls-tree", "--name-only", "main").split("\n")).toEqual(["a.txt", "good.txt"]);
  });

  test("bisect finds every culprit in a batch and lands exactly the set it last gated", async () => {
    const ctx = repo({ ...CONFIG, support: { test: { command: "! ls | grep -q bad", permissions: ["repository:read"] } } });
    const names = ["ok1", "bad1", "ok2", "ok3", "bad2"];
    for (const n of names) {
      sh(ctx.root, "checkout", "--quiet", "-b", n, "main");
      commit(ctx.root, `${n}.txt`);
    }
    sh(ctx.root, "checkout", "--quiet", "main");

    const l = await land(ctx, names);
    expect(l.status).toBe("landed");
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "culprit", "stacked", "stacked", "culprit"]);
    expect(sh(ctx.root, "log", "--format=%s", "main")).toBe("ok3.txt\nok2.txt\nok1.txt\na.txt");
    expect(l.gateRuns).toBeGreaterThan(1);
  });

  test("NS-100: a culprit and a register-row clash in one batch: only the good lanes' rows and closures reach trunk, and the lane that only met the culprit is said to apply without it", async () => {
    const ctx = repo({ ...CONFIG, register: { sources: ["register.md"] } });
    const table = (one: string, two: string, three: string) => `| id | what | state |\n|---|---|---|\n| NS-1 | ${one} | open |\n| NS-2 | ${two} | open |\n| NS-3 | ${three} | open |\n`;
    commit(ctx.root, "register.md", table("one", "two", "three"));
    const [good, bad, met] = [await newLane(ctx.root, "NS-1"), await newLane(ctx.root, "NS-2", { cloneUnderMb: 0 }), await newLane(ctx.root, "NS-3")];
    commit(good.path, "register.md", table("one, said by good", "two", "three"));
    commit(bad.path, "register.md", table("one", "two, said by bad", "three"));
    commit(bad.path, "bad.txt");
    commit(met.path, "register.md", table("one", "two, said by met", "three"));
    const tip = sh(met.path, "rev-parse", "HEAD");

    const l = await land(ctx, ["NS-1", "NS-2", "NS-3"]);
    expect(l.status).toBe("landed");
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "culprit", "conflict"]);
    expect(l.changes[2]!.detail).toBe("does not apply on the batch with rebase-ff: register.md; it applies without NS-2, which failed the gate: land it again");
    expect(renderLanding(l)).toContain("LEFT OUT: NS-2, NS-3");
    expect(l.closed).toEqual(["NS-1"]);
    expect(sh(ctx.root, "show", "main:register.md")).toBe(table("one, said by good", "two", "three").trim().replace("| NS-1 | one, said by good | open |", "| NS-1 | one, said by good | closed |"));
    expect(sh(met.path, "rev-parse", "HEAD")).toBe(tip);
    // What was said is so: with the culprit out of the way it lands as it is.
    expect((await land(ctx, ["NS-3"])).status).toBe("landed");
    expect(sh(ctx.root, "show", "main:register.md")).toContain("| NS-3 | three | closed |");
    expect(sh(ctx.root, "show", "main:register.md")).toContain("| NS-2 | two, said by met | open |");
  }, 30_000);

  test("NS-419: a stacked commit's leading ids close their items; mid-sentence mentions, closed and unknown ids do not", async () => {
    const ctx = repo({ ...CONFIG, register: { sources: ["register.md"] } });
    const rows = [1, 2, 3, 4, 5, 6, 7].map((n) => `| NS-${n} | item ${n} | ${n === 6 ? "closed" : "open"} |`).join("\n");
    commit(ctx.root, "register.md", `| id | what | state |\n|---|---|---|\n${rows}\n`);
    const a = await newLane(ctx.root, "NS-1");
    commit(a.path, "b.txt");
    sh(a.path, "commit", "--quiet", "--allow-empty", "-m", "NS-2, NS-3 and NS-9: a list, one unknown");
    sh(a.path, "commit", "--quiet", "--allow-empty", "-m", "NS-4: first; NS-6: already closed");
    sh(a.path, "commit", "--quiet", "--allow-empty", "-m", "Fix a thing (blocks NS-5), found landing NS-7");
    const l = await land(ctx, ["NS-1"]);
    expect(l.closed).toEqual(["NS-1", "NS-4", "NS-2", "NS-3"]);
    expect(l.warnings).toEqual(["NS-9"]);
    const out = renderLanding(l);
    expect(out).toContain("closed: NS-1 NS-4 NS-2 NS-3");
    expect(out).toContain("warning: a commit subject leads with NS-9");
    expect(sh(ctx.root, "log", "-1", "--format=%s", "main")).toBe("Land NS-1 NS-4 NS-2 NS-3: close their register items");
    const register = sh(ctx.root, "show", "main:register.md");
    expect(register).toContain("| NS-5 | item 5 | open |");
    expect(register).toContain("| NS-7 | item 7 | open |");
  });

  test("NS-526: a lane's --item stays open when its commits name it only in passing; a lead (alone or in a list) closes it, and so does a lane whose commits never name it", async () => {
    const ctx = repo({ ...CONFIG, register: { sources: ["register.md"] } });
    commit(ctx.root, "register.md", "| id | what | state |\n|---|---|---|\n| NS-1 | one | open |\n| NS-2 | two | open |\n| NS-3 | three | open |\n| NS-4 | four | open |\n");
    const a = await newLane(ctx.root, "alpha", { item: "NS-1" });
    sh(a.path, "commit", "--quiet", "--allow-empty", "-m", "Toward NS-1: a slice");
    const b = await newLane(ctx.root, "beta", { item: "NS-2" });
    sh(b.path, "commit", "--quiet", "--allow-empty", "-m", "NS-3, NS-2: a batch");
    const c = await newLane(ctx.root, "gamma", { item: "NS-4" });
    sh(c.path, "commit", "--quiet", "--allow-empty", "-m", "the work, said plainly");
    const l = await land(ctx, ["alpha", "beta", "gamma"]);
    expect([...l.closed].sort()).toEqual(["NS-2", "NS-3", "NS-4"]);
    expect(renderLanding(l)).toContain("NS-1 stays open: its commits name it only in passing, none leads with it");
    expect(sh(ctx.root, "show", "main:register.md")).toContain("| NS-1 | one | open |");
  });

  test("the landing commit closes the landed lanes' register items, not the culprit's, and not on a dry run", async () => {
    const ctx = repo({ ...CONFIG, register: { sources: ["register.md"] } });
    commit(ctx.root, "register.md", "| id | what | state |\n|---|---|---|\n| NS-1 | one | open |\n| NS-2 | two | open |\n| NS-3 | three | active |\n");
    for (const [id, file] of [["NS-1", "b.txt"], ["NS-2", "bad.txt"], ["NS-3", "c.txt"]] as const) commit((await newLane(ctx.root, id)).path, file);

    const dry = await land(ctx, ["NS-1"], { dryRun: true });
    expect(dry.closed).toEqual([]);
    const l = await land(ctx, ["NS-1", "NS-2", "NS-3"]);
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "culprit", "stacked"]);
    expect(l.closed).toEqual(["NS-1", "NS-3"]);
    expect(renderLanding(l)).toContain("closed: NS-1 NS-3");
    expect(sh(ctx.root, "log", "-1", "--format=%s", "main")).toBe("Land NS-1 NS-3: close their register items");
    const register = sh(ctx.root, "show", "main:register.md");
    expect(register).toContain("| NS-1 | one | closed |");
    expect(register).toContain("| NS-2 | two | open |");
    expect(register).toContain("| NS-3 | three | closed |");
    expect(sh(ctx.root, "status", "--porcelain")).toBe("");
  });

  test("squash and merge strategies; an unknown name is refused", async () => {
    const ctx = repo();
    sh(ctx.root, "checkout", "--quiet", "-b", "x", "main");
    commit(ctx.root, "b.txt");
    commit(ctx.root, "c.txt");
    sh(ctx.root, "checkout", "--quiet", "-b", "y", "main");
    commit(ctx.root, "d.txt");
    sh(ctx.root, "checkout", "--quiet", "main");

    expect((await land(ctx, ["x"], { strategy: "squash" })).status).toBe("landed");
    expect(sh(ctx.root, "log", "-1", "--format=%s", "main")).toBe("Land x");
    expect(sh(ctx.root, "rev-list", "--count", "main")).toBe("2");
    expect((await land(ctx, ["y"], { strategy: "merge" })).status).toBe("landed");
    expect(sh(ctx.root, "rev-list", "--merges", "--count", "main")).toBe("1");
    await expect(land(ctx, ["nope"])).rejects.toThrow("neither a lane");
    await expect(land(ctx, ["y"], { strategy: "octopus" })).rejects.toThrow("unknown strategy");
  });

  test("the default landing gate is verify plus repo:test; offload appends its support task", () => {
    expect(landGate({ support: { test: { command: "bun test" } } }).gate.requires).toEqual(["lint", "pins", "ratchets", "boundaries", "repo:test"]);
    expect(landGate({ ...CONFIG, land: { offload: "ci" } }).gate.requires).toEqual(["repo:test", "repo:ci"]);
  });
});

// NS-388: a lane that changes .haystack is judged by the integration head's gate; what it loosens needs --accept-config.
const TOML = (requires: string[], extra = "") => `[support.test]
command = "test ! -f bad.txt"
permissions = ["repository:read"]

[support.strict]
command = "test ! -f nostrict.txt"
permissions = ["repository:read"]

[support.extra]
command = "test -f extra.txt"
permissions = ["repository:read"]
${extra}
[gate.land]
requires = [${requires.map((r) => `"${r}"`).join(", ")}]
`;

async function configRepo(): Promise<RunContext> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-cfg-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), TOML(["repo:test", "repo:strict"]));
  commit(root, "a.txt", "one\n");
  return { root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
}

describe("hs land, a lane that changes the gate (NS-388)", () => {
  test("a lane that removes a requirement is refused without --accept-config, shown with its diff, and lands with it, recorded in the receipt", async () => {
    const ctx = await configRepo();
    const lane = await newLane(ctx.root, "NS-9");
    writeFileSync(join(lane.path, ".haystack"), TOML(["repo:test"]));
    writeFileSync(join(lane.path, "nostrict.txt"), "trunk's strict requirement would fail this\n");
    sh(lane.path, "add", ".");
    sh(lane.path, "commit", "--quiet", "-m", "loosen");
    const before = sh(ctx.root, "rev-parse", "main");

    const refused = await land(ctx, ["NS-9"]);
    expect(refused.status).toBe("config-refused");
    expect(refused.config?.removed).toEqual(["repo:strict"]);
    expect(sh(ctx.root, "rev-parse", "main")).toBe(before);
    const text = renderLanding(refused);
    expect(text).toContain("removed by this batch: repo:strict");
    expect(text).toContain('-requires = ["repo:test", "repo:strict"]');
    expect(text).toContain("--accept-config");

    const l = await land(ctx, ["NS-9"], { acceptConfig: true, acceptReason: "strict is retired" });
    expect(l.status).toBe("landed");
    expect(l.gate?.requirements.map((r) => r.requirement)).toEqual(["repo:test"]); // trunk's removed requirement was not run
    const receipt = await Bun.file(l.receipt).json();
    expect(receipt.config.removed).toEqual(["repo:strict"]);
    expect(receipt.config.accepted.by).toBeTruthy();
    expect(receipt.config.accepted.at).toBeTruthy();
    expect(receipt.config.accepted.reason).toBe("strict is retired");
    expect(sh(ctx.root, "rev-parse", "main")).not.toBe(before);
  });

  test("a lane that adds a requirement lands without the flag, and the new requirement ran; a lane that leaves .haystack alone carries no config note", async () => {
    const ctx = await configRepo();
    const a = await newLane(ctx.root, "NS-1");
    writeFileSync(join(a.path, ".haystack"), TOML(["repo:test", "repo:strict", "repo:extra"]));
    writeFileSync(join(a.path, "extra.txt"), "x\n");
    sh(a.path, "add", ".");
    sh(a.path, "commit", "--quiet", "-m", "tighten");
    const l = await land(ctx, ["NS-1"]);
    expect(l.status).toBe("landed");
    expect(l.config?.added).toEqual(["repo:extra"]);
    expect(l.config?.loosened).toEqual([]);
    expect(l.gate?.requirements.map((r) => r.requirement)).toContain("repo:extra");

    const b = await newLane(ctx.root, "NS-2");
    commit(b.path, "c.txt");
    const m = await land({ ...ctx, config: await readHaystackConfig(ctx.root) }, ["NS-2"]);
    expect(m.status).toBe("landed");
    expect(m.config).toBeUndefined();
  });

  test("a changed definition loosens; a new entry in a table does not (configChange)", () => {
    const base: HaystackConfig = { support: { test: { command: "a", permissions: ["repository:read"] } }, gate: { land: { requires: ["repo:test", "ratchets"] } }, ratchet: { r1: { command: "x", baseline: "b.json" } } } as HaystackConfig;
    const tighter = { ...base, ratchet: { ...base.ratchet, r2: { command: "y", baseline: "c.json" } } } as HaystackConfig;
    expect(configChange(base, tighter).loosened).toEqual([]);
    const changed = { ...base, support: { test: { command: "true", permissions: ["repository:read"] } } } as HaystackConfig;
    expect(configChange(base, changed).changed).toEqual(["repo:test (test)"]);
    const dropped = { ...base, ratchet: {} } as HaystackConfig;
    expect(configChange(base, dropped).changed).toEqual(["ratchets (r1)"]);
  });
});

describe("boundary loosening is judged by what the gate enforces (NS-440)", () => {
  const base = { modules: { a: ["src/a/**"], b: ["src/b/**", "src/x.ts"] }, allow: { a: ["b"], b: [] }, ignore: ["**/*.test.ts"], baseline: "r/x.json", capabilities: { a: ["cap"] } } as Partial<BoundaryConfig>;
  const l = (over: Partial<BoundaryConfig>) => boundaryLoosening(base, { ...base, ...over });
  test("not loosening", () => {
    expect(l({ capabilities: { a: ["cap", "more"], b: ["x"] } })).toEqual([]);
    expect(l({ modules: { ...base.modules!, a: ["src/a/**", "src/y.ts"] } })).toEqual([]);
    expect(l({ allow: { a: [], b: [] } })).toEqual([]);
    expect(l({ ignore: [] })).toEqual([]);
    expect(l({ modules: { b: ["src/x.ts", "src/b/**"], a: ["src/a/**"] } })).toEqual([]);
  });
  test("loosening names what", () => {
    expect(l({ allow: { a: ["b"], b: ["a"] } })).toEqual(["allow b -> a added"]);
    expect(l({ allow: { a: ["b"] } })).toEqual(["allow list of b dropped"]);
    expect(l({ modules: { a: ["src/a/**"], b: ["src/b/**"] } })).toEqual(["module b lost src/x.ts"]);
    expect(l({ modules: { a: ["src/a/**"] } })).toEqual(["module b removed"]);
    expect(l({ ignore: ["**/*.test.ts", "legacy/**"] })).toEqual(["ignore legacy/** added"]);
    expect(l({ baseline: "r/y.json" })).toEqual(["baseline changed"]);
    expect(l({ types: false })).toEqual(["types turned off"]);
    expect(l({ files: ["src/a/1.ts"] })).toEqual(["files list narrows the scan"]);
    expect(l({ mode: "warn" } as never)).toEqual(["unknown key mode changed"]);
    expect(boundaryLoosening({ ...base, complete: true }, base)).toEqual(["complete turned off"]);
    expect(l({ complete: true })).toEqual([]);
    expect(boundaryLoosening(base, undefined)).toEqual(["boundary removed"]);
  });
  test("a path no file is at leaves a module without loosening; a file that is there, and a pattern, do not (NS-767)", async () => {
    const without = { ...base, modules: { a: ["src/a/**"], b: ["src/b/**"] } };
    expect(boundaryLoosening(base, without, () => false)).toEqual([]);
    expect(boundaryLoosening(base, without, (p) => p === "src/x.ts")).toEqual(["module b lost src/x.ts"]);
    expect(boundaryLoosening(base, { ...base, modules: { a: [], b: base.modules!.b! } }, () => false)).toEqual(["module a lost src/a/**"]);

    // A lane that deletes the file and its place in the list lands; one that drops the place of a file it keeps does not.
    const layers = (...b: string[]) => `[gate.land]\nrequires = ["boundaries"]\n[boundary.architecture]\nmodules = { a = ["src/a.ts"], b = ${JSON.stringify(b)} }\nallow = { a = ["b"], b = [] }\n`;
    const { root } = repo();
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, ".haystack"), layers("src/x.ts", "src/y.ts"));
    for (const f of ["a", "x", "y"]) writeFileSync(join(root, "src", `${f}.ts`), `export const ${f} = 1;\n`);
    commit(root, "a.txt", "one\n");
    const ctx: RunContext = { root, config: await readHaystackConfig(root), runner: "test", revision: "test" };
    const keeps = await newLane(root, "NS-1");
    writeFileSync(join(keeps.path, ".haystack"), layers("src/y.ts"));
    commit(keeps.path, "k.txt");
    const refused = await land(ctx, ["NS-1"]);
    expect(refused.status).toBe("config-refused");
    expect(refused.config?.loosened).toEqual(["boundaries (architecture: module b lost src/x.ts)"]);
    const drops = await newLane(root, "NS-2");
    writeFileSync(join(drops.path, ".haystack"), layers("src/y.ts"));
    rmSync(join(drops.path, "src/x.ts"));
    commit(drops.path, "d.txt");
    const l = await land(ctx, ["NS-2"], { allowReverts: "x.ts is retired" });
    expect(l.config?.loosened).toEqual([]);
    expect(l.status).toBe("landed");
  });
  test("a glob moved to a module that allows more loosens; to one that allows less does not", () => {
    expect(l({ modules: { a: ["src/a/**", "src/x.ts"], b: ["src/b/**"] } })).toEqual(["src/x.ts moved from b to a, which allows more"]);
    expect(l({ modules: { a: ["src/a/**"], b: ["src/b/**", "src/x.ts", "src/a/**"] } })).toEqual([]);
  });
  test("configChange: an informational map and added files do not need --accept-config; a new allow edge does", () => {
    const cfg = (b: Partial<BoundaryConfig>) => ({ gate: { land: { requires: ["boundary: architecture"] } }, boundary: { architecture: b } }) as unknown as HaystackConfig;
    expect(configChange(cfg(base), cfg({ ...base, capabilities: { a: ["z"] }, modules: { ...base.modules!, a: ["src/a/**", "n.ts"] } })).loosened).toEqual([]);
    expect(configChange(cfg(base), cfg({ ...base, allow: { a: ["b"], b: ["a"] } })).loosened).toEqual(["boundary: architecture (architecture: allow b -> a added)"]);
  });
});

describe("a failed repo:test names the failing test (NS-389)", () => {
  test("the landing's output and receipt keep the (fail) line and its error, though the last lines are bun's summary", async () => {
    const config: HaystackConfig = {
      support: { test: { command: "bun test ./t.test.ts", permissions: ["repository:read"] } },
      gate: { land: { requires: ["repo:test"] } },
    };
    const ctx = repo(config);
    const lane = await newLane(ctx.root, "NS-7");
    const passing = Array.from({ length: 30 }, (_, i) => `test("fine ${i}", () => {});`).join("\n");
    commit(lane.path, "t.test.ts", `import { test, expect } from "bun:test";\ntest("the flaky one", () => { expect(1 + 1).toBe(3); });\n${passing}\n`);
    const l = await land(ctx, ["NS-7"]);
    expect(l.status).toBe("gate-failed");
    const lines = (l.gate?.failures ?? []).join("\n");
    expect(lines).toContain("(fail) the flaky one");
    expect(lines).toContain("expect(");
    expect(JSON.stringify(await Bun.file(l.receipt).json())).toContain("the flaky one");
  });

  test("NS-464: the rendered landing leads with the (fail) line, and the culprit names it, not an empty line", async () => {
    const config: HaystackConfig = {
      support: { test: { command: "bun test ./t.test.ts", permissions: ["repository:read"] } },
      gate: { land: { requires: ["repo:test"] } },
    };
    const ctx = repo(config);
    commit(ctx.root, "t.test.ts", `import { test } from "bun:test";\ntest("trunk is fine", () => {});\n`); // NS-601: trunk must pass its own gate, or the batch is not to blame
    const lane = await newLane(ctx.root, "NS-8");
    const passing = Array.from({ length: 30 }, (_, i) => `test("fine ${i}", () => {});`).join("\n");
    commit(lane.path, "t.test.ts", `import { test, expect } from "bun:test";\ntest("the broken one", () => { expect(1 + 1).toBe(3); });\n${passing}\n`);
    const l = await land(ctx, ["NS-8"]);
    const out = renderLanding(l);
    expect(l.changes[0]!.detail).toContain("(fail) the broken one");
    expect(out).toMatch(/culprit .*\(fail\) the broken one/);
    const gateLines = out.split("\n").filter((x) => x.startsWith("  gate: "));
    expect(gateLines.slice(0, 2).join("\n")).toContain("(fail) the broken one");
    expect(gateLines.length).toBeLessThanOrEqual(8);
  });

  test("NS-464: failureDigest puts (fail) lines and their file header first, then a short tail", () => {
    const f = ["repo:test: ", "repo:test: a.test.ts:", "repo:test: error: boom", "repo:test: (fail) x > y", ...Array.from({ length: 10 }, (_, i) => `repo:test: tail ${i}`)];
    const d = failureDigest(f);
    expect(d.first).toBe("repo:test: (fail) x > y");
    expect(d.lines.slice(0, 2)).toEqual(["repo:test: a.test.ts:", "repo:test: (fail) x > y"]);
    expect(d.lines.slice(2)).toEqual(["repo:test: tail 7", "repo:test: tail 8", "repo:test: tail 9"]);
    expect(failureDigest(["a: "]).first).toBe("a: ");
  });

  test("NS-459: a failing batch that changes hs's own source and .haystack says the trunk's hs judged it, and prints the batch's command; nothing from the branch runs", async () => {
    const ctx = repo({ support: { test: { command: "test ! -f bad.txt", permissions: ["repository:read"] } }, gate: { land: { requires: ["repo:test"] } } });
    mkdirSync(join(ctx.root, "apps/haystack/src"), { recursive: true });
    commit(ctx.root, "apps/haystack/src/x.ts", "export {};\n");
    commit(ctx.root, ".haystack", '[gate.land]\nrequires = ["repo:test"]\n[support.test]\ncommand = "test ! -f bad.txt"\npermissions = ["repository:read"]\n');
    const lane = await newLane(ctx.root, "NS-9");
    writeFileSync(join(lane.path, "apps/haystack/src/x.ts"), "export const y = 1;\n");
    writeFileSync(join(lane.path, ".haystack"), '[gate.land]\nrequires = ["repo:test"]\n[support.test]\ncommand = "test ! -f bad.txt && true"\npermissions = ["repository:read"]\n');
    writeFileSync(join(lane.path, "bad.txt"), "x\n");
    sh(lane.path, "add", ".");
    sh(lane.path, "commit", "--quiet", "-m", "both");
    const l = await land(ctx, ["NS-9"], { ownSource: join(ctx.root, "apps/haystack"), acceptConfig: true });
    expect(l.status).toBe("gate-failed");
    expect(l.selfJudged?.command).toBe(`bun ${lane.path}/bin/hs land NS-9`);
    expect(renderLanding(l)).toContain("this batch changes hs itself");
    // Another repository's batch (hs's source is elsewhere) is not touched.
    const other = await land(ctx, ["NS-9"], { acceptConfig: true, ownSource: mkdtempSync(join(tmpdir(), "hs-elsewhere-")) });
    expect(other.selfJudged).toBeUndefined();
  });

  test("NS-459: ownSourceChanged only reports when the running source is inside the repository", () => {
    const ctx = repo();
    mkdirSync(join(ctx.root, "apps/haystack"), { recursive: true });
    commit(ctx.root, "apps/haystack/a.ts");
    const from = sh(ctx.root, "rev-parse", "HEAD~1");
    const head = sh(ctx.root, "rev-parse", "HEAD");
    expect(ownSourceChanged(ctx.root, from, head, join(ctx.root, "apps/haystack"))).toEqual(["apps/haystack/a.ts"]);
    expect(ownSourceChanged(ctx.root, from, head, mkdtempSync(join(tmpdir(), "hs-elsewhere-")))).toEqual([]);
    expect(ownSourceChanged(ctx.root, from, head, ctx.root)).toEqual([]);
  });

  // NS-397 / NS-422: the gate judges the candidate that is published, closures included; closures count only once trunk moved.
  const SENSITIVE: HaystackConfig = {
    support: { test: { command: `! grep -q "TK-1 | .* | closed" register.md`, permissions: ["repository:read"] } },
    gate: { land: { requires: ["repo:test"] } },
    register: { sources: ["register.md"], prefixes: ["TK"] },
  };
  const tkRepo = (config: HaystackConfig = SENSITIVE) => {
    const ctx = repo(config);
    commit(ctx.root, "register.md", "| id | what | state |\n|---|---|---|\n| TK-1 | one | open |\n");
    return ctx;
  };
  const subjectBranch = async (ctx: RunContext, lane: string, subject: string, file = "b.txt") => {
    const a = await newLane(ctx.root, lane);
    writeFileSync(join(a.path, file), "x\n");
    sh(a.path, "add", ".");
    sh(a.path, "commit", "--quiet", "-m", subject);
  };

  test("NS-397: a landing never publishes a head its own gate rejects, and the receipt's judged revision is the published head", async () => {
    const ctx = tkRepo();
    await subjectBranch(ctx, "TK-9", "TK-1: do the thing");
    const before = sh(ctx.root, "rev-parse", "main");
    const l = await land(ctx, ["TK-9"]);
    expect(l.status).toBe("gate-failed"); // the gate judged the closure, and it rejects it
    expect(sh(ctx.root, "rev-parse", "main")).toBe(before);
    expect(l.closed).toEqual([]);
    expect(l.judged).toBe(l.head);
  });

  test("NS-397: a gate that does not mind the closure passes, and the published head is the judged one with the closure in it", async () => {
    const ctx = tkRepo({ ...SENSITIVE, support: { test: { command: `grep -q "TK-1 | .* | closed" register.md`, permissions: ["repository:read"] } } });
    await subjectBranch(ctx, "TK-9", "TK-1: do the thing");
    const l = await land(ctx, ["TK-9"]);
    expect(l.status).toBe("landed");
    expect(l.judged).toBe(l.head);
    expect(sh(ctx.root, "rev-parse", "main")).toBe(l.head);
    expect(l.closed).toEqual(["TK-1"]);
    expect(l.proposed).toEqual(["TK-1"]);
    expect(sh(ctx.root, "show", "main:register.md")).toContain("| TK-1 | one | closed |");
  });

  test("NS-397: a bisect trial carries only its own closures", async () => {
    const ctx = tkRepo({ ...SENSITIVE, support: { test: { command: `test ! -f bad.txt && ! grep -q "TK-1 | .* | closed" register.md`, permissions: ["repository:read"] } } });
    commit(ctx.root, "register.md", "| id | what | state |\n|---|---|---|\n| TK-1 | one | open |\n| TK-2 | two | open |\n");
    await subjectBranch(ctx, "TK-2", "TK-2: fine", "c.txt");
    await subjectBranch(ctx, "TK-9", "TK-1: closes what the gate forbids", "d.txt");
    const l = await land(ctx, ["TK-2", "TK-9"]);
    expect(l.status).toBe("landed");
    expect(l.changes.map((c) => c.status)).toEqual(["stacked", "culprit"]);
    expect(l.closed).toEqual(["TK-2"]);
    expect(l.judged).toBe(l.head);
    expect(sh(ctx.root, "show", "main:register.md")).toContain("| TK-1 | one | open |");
  });

  test("NS-1160: a row filed while the gate runs is kept over the register that lands, and one that both changed stops the landing with the checkout as it was", async () => {
    const during = async (edit: string) => {
      const ctx = tkRepo();
      const file = join(ctx.root, "register.md");
      const script = join(mkdtempSync(join(tmpdir(), "hs-meanwhile-")), "edit.ts");
      writeFileSync(script, `const f = ${JSON.stringify(file)}; const t = await Bun.file(f).text(); await Bun.write(f, ${edit});`);
      ctx.config = { ...SENSITIVE, support: { test: { command: `${process.execPath} ${script}`, permissions: ["repository:read"] } } };
      await subjectBranch(ctx, "TK-9", "TK-1: do the thing");
      const said: string[] = [];
      const l = await land(ctx, ["TK-9"], { say: (x) => void said.push(x) });
      return { l, said, text: readFileSync(file, "utf8"), committed: sh(ctx.root, "show", "main:register.md"), refs: sh(ctx.root, "for-each-ref", "--format=%(refname)", "refs/haystack") };
    };
    const row = "| TK-77 | filed meanwhile | defect | open |";
    const added = await during(`t.trimEnd() + "\\n${row}\\n"`);
    expect(added.l.status).toBe("landed");
    expect(added.l.closed).toEqual(["TK-1"]);
    expect(added.text).toContain(row);
    expect(added.text).toMatch(/TK-1 .*closed/);
    expect(added.committed).not.toContain("TK-77");
    expect(added.said.join("\n")).toContain("register.md: what was filed while the gate ran is kept, and not committed");
    expect(added.refs).not.toContain("filed");

    const clash = await during(`t.replace(/^(\\| TK-1 .*)open/m, "$1held")`);
    expect(clash.l.status).toBe("ff-failed");
    expect(clash.l.failure).toContain("TK-1");
    expect(clash.text).toMatch(/TK-1 .*held/);
    expect(clash.text).not.toContain("<<<<<<<");
  });

  test("NS-422: an ff-failed landing proposes its closures and closes nothing, in the receipt and in both histories", async () => {
    const ctx = tkRepo();
    ctx.config = { ...SENSITIVE, support: { test: { command: `git -C ${ctx.root} commit --quiet --allow-empty -m moved`, permissions: ["repository:read"] } } };
    await subjectBranch(ctx, "TK-9", "TK-1: do the thing");
    const l = await land(ctx, ["TK-9"]);
    expect(l.status).toBe("ff-failed");
    expect(l.proposed).toEqual(["TK-1"]);
    expect(l.closed).toEqual([]);
    expect(renderLanding(l)).toContain("proposed (not closed; ff-failed): TK-1");
    expect(renderLanding(l)).not.toContain("closed: TK-1");
    const hist = renderHistory(await landingHistory(ctx.root, new Date(0)));
    expect(hist).toContain("proposed: TK-1");
    expect(hist).not.toContain("closed: TK-1");
    const rh = renderRegisterHistory((await registerHistory(ctx.root, { sources: ["register.md"] }, "TK-1"))!);
    expect(rh).toContain("proposed by (not closed) landing");
    expect(rh).not.toContain("closed by landing");
  });

  test("NS-422: an untracked file the candidate would write is refused before anything is published", async () => {
    const ctx = tkRepo({ ...SENSITIVE, support: { test: { command: "true", permissions: ["repository:read"] } } });
    await subjectBranch(ctx, "TK-9", "TK-1: do the thing");
    writeFileSync(join(ctx.root, "b.txt"), "in the way\n");
    const before = sh(ctx.root, "rev-parse", "main");
    await expect(land(ctx, ["TK-9"])).rejects.toThrow(/untracked files in the main worktree are in the way.*b\.txt/);
    expect(sh(ctx.root, "rev-parse", "main")).toBe(before);
    expect(sh(ctx.root, "show", "main:register.md")).toContain("| TK-1 | one | open |");
  });

  test("NS-422: an old receipt (not landed, closed: [X]) reads as an attempt", async () => {
    const ctx = tkRepo();
    const dir = join(commonDir(ctx.root), "haystack", "landings");
    mkdirSync(dir, { recursive: true });
    const old = { id: "land-old", at: new Date().toISOString(), trunk: "main", strategy: "rebase-ff", from: "a".repeat(40), head: "b".repeat(40), gateRuns: 1, status: "ff-failed", changes: [], closed: ["X-1"], receipt: "" };
    writeFileSync(join(dir, "land-old.json"), JSON.stringify(old));
    expect(renderHistory(await landingHistory(ctx.root, new Date(0)))).toContain("proposed: X-1");
    expect(renderHistory(await landingHistory(ctx.root, new Date(0)))).not.toContain("closed: X-1");
    const rh = renderRegisterHistory((await registerHistory(ctx.root, { sources: ["register.md"] }, "X-1"))!);
    expect(rh).toContain("proposed by (not closed) landing land-old");
  });
});

test("NS-1106: a refusal says each failed test's error under its name, not the suite's counts, and that it failed here before", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-why-")));
  sh(root, "init", "--quiet", "-b", "main");
  // What bun prints of one failed test, when the batch adds the file that breaks it.
  const said = (got: number) => `t.test.ts:\nerror: expect(received).toBe(expected)\n\nExpected: 1\nReceived: ${got}\n\n      at <anonymous> (/x/t.test.ts:3:1)\n(fail) it lights [1.00ms]\n\n 0 pass\n 1 fail\n 108756 expect() calls\nRan 1 test across 1 file. [1.00s]\n`;
  commit(root, "suite.sh", "[ -f bad.txt ] || exit 0\ncat bad.txt\nexit 1\n");
  const config: HaystackConfig = { support: { test: { command: "sh suite.sh", permissions: ["repository:read"] } }, gate: { land: { requires: ["repo:test"] } } };
  const ctx = { root, config, runner: "test", revision: "test" };
  const lane = await newLane(root, "NS-1");
  commit(lane.path, "bad.txt", said(2));
  const first = renderLanding(await land(ctx, ["NS-1"], { dryRun: true }));
  expect(first).toMatch(/gate: repo:test: \(fail\) it lights.*\n  gate:     error: expect\(received\)\.toBe\(expected\) · Expected: 1 · Received: 2 · at t\.test\.ts:3\n/);
  expect(first).not.toContain("expect() calls");
  expect(first).not.toContain(" 1 fail");
  expect(first).not.toContain("failed here before");
  commit(lane.path, "bad.txt", said(3));
  const again = renderLanding(await land(ctx, ["NS-1"], { dryRun: true }));
  expect(again).toMatch(/Received: 3 · at t\.test\.ts:3\n  gate:     failed here before: \d{4}-\d\d-\d\d \d\d:\d\d \(a dry run at [0-9a-f]{8}\): error: .*Received: 2/);
});

test("NS-1107: a receipt holds each of the gate's observations once, and not two spaces for every level", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-land-receipt-")));
  sh(root, "init", "--quiet", "-b", "main");
  commit(root, "a.txt", "one\n");
  const ctx = { root, config: CONFIG, runner: "test", revision: "test" };
  commit((await newLane(root, "NS-1")).path, "b.txt");
  const l = await land(ctx, ["NS-1"]);
  const text = readFileSync(l.receipt, "utf8");
  const kept = JSON.parse(text) as Landing;
  // What the requirement saw is in the envelope, which its verdict cites by id; the landing in hand is left whole.
  expect(kept.gate!.requirements.map((r) => [r.requirement, r.outcome, "observations" in r])).toEqual([["repo:test", "holds", false]]);
  expect(kept.gate!.evidence.observations).toEqual(l.gate!.evidence.observations);
  expect(kept.gate!.evidence.verdicts[0]!.evidence).toEqual(["repo:test"]);
  expect(l.gate!.requirements[0]!.observations!.map((o) => o.id)).toEqual(["repo:test"]);
  // One line for each thing that is read: a search of it finds a line, not the file.
  expect(text.split("\n").filter((x) => x.includes('"id":"repo:test"'))).toHaveLength(1);
  expect(text.length).toBeLessThan(JSON.stringify(l, null, 2).length * 0.75);
  expect((await landingHistory(root, new Date(0))).map((x) => x.id)).toEqual([l.id]);
});
