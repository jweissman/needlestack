// NS-561: [land.merge], what to do with two changes to one file, by its path.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { land } from "./land.ts";

const who = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
Object.assign(process.env, who);
function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}
type Files = Record<string, string>;
/** A trunk with `base`, and one branch for each of `sides`, all from it; landed together. */
async function landed(merge: Record<string, string>, base: Files, sides: Files[], strategy = "rebase-ff") {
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
    put(files, `side ${i}`);
    return `side${i}`;
  });
  sh(root, "checkout", "-q", "main");
  const config: HaystackConfig = { support: { test: { command: "true", shell: true, permissions: ["repository:read"] } }, gate: { land: { requires: ["repo:test"] } }, land: { merge, strategy } };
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
