// NS-561: [land.merge], what to do with two changes to one file, by its path.
import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { citing, renderLanding } from "./landing-record.ts";
import { land } from "./land.ts";

// A landing is some 50 git commands, and a test here may make several: 20 s was too few on a loaded machine, with nothing hung.
setDefaultTimeout(60_000);

const who = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
Object.assign(process.env, who);
function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}
type Files = Record<string, string>;
/** A trunk with `base`, and one branch for each of `sides` (a commit, or several), all from it; landed together. */
async function landed(merge: Record<string, string>, base: Files, sides: (Files | Files[])[], strategy = "rebase-ff", gate = "true") {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-merge-")));
  const put = (files: Files, subject: string) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    sh(root, "add", "-A");
    sh(root, "commit", "-qm", subject);
  };
  sh(root, "init", "-q", "-b", "main");
  put(base, "base");
  const names = sides.map((files, i) => {
    sh(root, "checkout", "-q", "-b", `side${i}`, "main");
    for (const [n, commit] of [files].flat().entries()) put(commit, n ? `side ${i}, then ${n}` : `side ${i}`);
    return `side${i}`;
  });
  sh(root, "checkout", "-q", "main");
  const config: HaystackConfig = { support: { test: { command: gate, shell: true, permissions: ["repository:read"] } }, gate: { land: { requires: ["repo:test"] } }, land: { merge, strategy } };
  const l = await land({ root, config, runner: "test", revision: "test" }, names);
  return { root, l, at: (path: string) => sh(root, "show", `main:${path}`), clash: l.changes.filter((c) => c.status === "conflict").map((c) => [c.name, c.detail]) };
}

const BASE: Files = { "doc/a/x.feature": "one\n", "fixtures/t.json": "0\n", "gen.json": "0\n", "sum.txt": "1\n", "code.ts": "0\n" };
const RULES = { "doc/**/*.feature": "union", "fixtures/**": "lane", "gen.json": "trunk", "sum.txt": "cat %B >> %A" };
const side = (n: number): Files => ({ "doc/a/x.feature": `one\nadded by ${n}\n`, "fixtures/t.json": `${n}\n`, "gen.json": `${n}\n`, "sum.txt": `${n}${n}\n` });

for (const strategy of ["rebase-ff", "squash", "merge"])
  test(`files both sides changed are put together as [land.merge] says, with ${strategy}`, async () => {
    const { l, at, clash } = await landed(RULES, BASE, [side(1), side(2)], strategy);
    expect([l.status, clash]).toEqual(["landed", []]);
    expect(at("doc/a/x.feature")).toBe("one\nadded by 1\nadded by 2");
    expect(at("fixtures/t.json")).toBe("2");
    expect(at("gen.json")).toBe("1");
    expect(at("sum.txt")).toBe("11\n22");
  }, 30_000);

test("any other file still conflicts, and so does one whose command fails; each is named", async () => {
  const one = await landed(RULES, BASE, [{ ...side(1), "code.ts": "1\n" }, { ...side(2), "code.ts": "2\n" }]);
  expect(one.clash).toEqual([["side1", "does not apply on the batch with rebase-ff: code.ts"]]);
  expect(one.at("fixtures/t.json")).toBe("1"); // nothing of a lane that was left out
  const two = await landed({ ...RULES, "sum.txt": "false %A %B" }, BASE, [side(1), side(2)], "merge");
  expect(two.clash).toEqual([["side1", "does not apply on the batch with merge: sum.txt"]]);
}, 30_000);

test("a rule hs does not know stops the landing before anything is stacked", async () => {
  await expect(landed({ "gen.json": "theirs" }, BASE, [side(1)])).rejects.toThrow('[land.merge] "gen.json" = "theirs"');
});

// NS-681: a file a command writes is made again on the stacked batch.
for (const strategy of ["rebase-ff", "squash", "merge"])
  test(`a generated file never clashes, and is made once on the batch that lands, with ${strategy}`, async () => {
    const { root, l, at, clash } = await landed({ "gen.txt": "make: cat a.txt b.txt > gen.txt" }, { "a.txt": "a0\n", "b.txt": "b0\n", "gen.txt": "a0\nb0\n" }, [{ "a.txt": "a1\n", "gen.txt": "a1\nb0\n" }, { "b.txt": "b1\n", "gen.txt": "a0\nb1\n" }], strategy);
    expect([l.status, clash, at("gen.txt")]).toEqual(["landed", [], "a1\nb1"]);
    expect(sh(root, "log", "-1", "--format=%s", "main")).toBe("Make gen.txt again");
    expect(l.head).toBe(sh(root, "rev-parse", "main"));
  }, 30_000);

test("a command that writes a file already right leaves no commit, and one that fails or writes elsewhere stops the landing", async () => {
  const base = { "a.txt": "a0\n", "gen.txt": "a0\n" };
  const right = await landed({ "gen.txt": "make: cat a.txt > gen.txt" }, base, [{ "a.txt": "a1\n", "gen.txt": "a1\n" }]);
  expect([right.l.status, sh(right.root, "log", "-1", "--format=%s", "main")]).toEqual(["landed", "side 0"]);
  const fails = await landed({ "gen.txt": "make: echo no paper >&2; exit 3" }, base, [{ "a.txt": "a1\n" }]);
  expect([fails.l.status, fails.l.prepare?.problem, fails.at("a.txt")]).toEqual(["setup-failed", ["make: echo no paper >&2; exit 3 exited 3", "no paper"], "a0"]);
  const strays = await landed({ "gen.txt": "make: echo x > gen.txt; echo x > a.txt" }, base, [{ "a.txt": "a1\n" }]);
  expect(strays.l.prepare?.problem?.[0]).toContain("also changed a.txt, which its rule in [land.merge] does not name");
  // Written for the first time, and one command for two files runs once.
  const run = "make: cat a.txt > gen.txt; cat a.txt >> new.txt";
  const both = await landed({ "gen.txt": run, "/new.txt": run }, base, [{ "a.txt": "a1\n" }]);
  expect([both.l.status, both.at("gen.txt"), both.at("new.txt")]).toEqual(["landed", "a1", "a1"]);
}, 30_000);

test("a landing names the rows that cite a test file it changed, by its name or a stem of two words or more (NS-564)", async () => {
  const item = (id: string, what: string, state = "closed", said?: string) => ({ id, what, state, said });
  const items = [item("X-1", "the lamp (lamp-oil.test.ts)"), item("X-2", "oil runs out; see lamp-oil", "open"), item("X-3", "lamp-oil-price is dear"), item("X-4", "what is next"), item("X-5", "a", "closed", "closed: next.test.ts"), item("X-6", "lamp-oil again")];
  expect(citing(["test/lamp-oil.pin.test.ts", "src/next.test.ts", "src/next.ts"], items, ["X-6"])).toEqual([
    { spec: "test/lamp-oil.pin.test.ts", items: [{ id: "X-1", state: "closed" }, { id: "X-2", state: "open" }] },
    { spec: "src/next.test.ts", items: [{ id: "X-5", state: "closed" }] },
  ]);
  expect(citing(["lamp-oil.test.ts"], items)[0]!.items.map((i) => i.id)).toEqual(["X-1", "X-2", "X-6"]);
  const l = { status: "landed", changes: [], closed: [], from: "a", head: "b", again: citing(["lamp-oil.test.ts"], items) } as never;
  expect(renderLanding(l)).toContain("read again: X-1 X-2 (open) X-6 name lamp-oil.test.ts");
});

// NS-100: a lockfile both sides changed. Here a lockfile is every `dep-*` file's line, written by one command.
const LOCK = { "bun.lock": "make: cat dep-* > bun.lock" };
const LOCKED: Files = { "dep-0": "zero\n", "bun.lock": "zero\n" };
const adds = (dep: string): Files => ({ [`dep-${dep}`]: `${dep}\n`, "bun.lock": `zero\n${dep}\n` });

test("a lockfile both sides changed conflicts and is named when no rule says how to make it (NS-100)", async () => {
  const { l, at, clash, root } = await landed({}, LOCKED, [adds("1"), adds("2")]);
  expect([l.status, clash]).toEqual(["landed", [["side1", "does not apply on the batch with rebase-ff: bun.lock"]]]);
  expect(renderLanding(l)).toContain("LEFT OUT: side1");
  expect(at("bun.lock")).toBe("zero\n1");
  expect(sh(root, "log", "--format=%s", "side1", "-1")).toBe("side 1"); // the lane is as it was
}, 30_000);

test("with a make: rule a lockfile both sides changed is made again, without the lane the gate throws out (NS-100)", async () => {
  const { l, at, root } = await landed(LOCK, LOCKED, [adds("1"), { ...adds("2"), "bad.txt": "x\n" }, adds("3")], "rebase-ff", "test ! -f bad.txt");
  expect(l.status).toBe("landed");
  expect(l.changes.map((c) => c.status)).toEqual(["stacked", "culprit", "stacked"]);
  expect(at("bun.lock")).toBe("zero\n1\n3");
  expect(sh(root, "status", "--porcelain")).toBe("");
}, 30_000);

test("a commit that only rewrote a file the batch makes, or takes from trunk, is dropped, not a conflict (NS-100)", async () => {
  for (const rule of [LOCK, { "bun.lock": "trunk" }]) {
    const { l, at, clash } = await landed(rule, LOCKED, [adds("1"), [{ "dep-2": "2\n" }, { "bun.lock": "zero\n2\n" }, { "after.txt": "kept\n" }]]);
    expect([l.status, clash]).toEqual(["landed", []]);
    expect(at("after.txt")).toBe("kept");
    expect(at("bun.lock")).toBe("make: cat dep-* > bun.lock" === rule["bun.lock"] ? "zero\n1\n2" : "zero\n1");
  }
}, 30_000);
