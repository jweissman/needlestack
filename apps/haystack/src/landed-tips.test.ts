import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepLandedTip } from "./lane-state.ts";
import { unlandedBranches } from "./landing-queue.ts";

const root = mkdtempSync(join(tmpdir(), "hs-landed-tips-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { cwd: root }).stdout.toString().trim();
const commit = (file: string) => (writeFileSync(join(root, file), file), git("add", "-A"), git("commit", "-qm", file));

test("a branch whose lane landed and was removed is not offered again, until it has new work", async () => {
  git("init", "-q", "-b", "main");
  commit("a");
  git("checkout", "-qb", "lane/x");
  commit("b");
  expect(await unlandedBranches(root, "main")).toEqual([{ branch: "lane/x", ahead: 1 }]);
  await keepLandedTip(root, "lane/x", git("rev-parse", "lane/x"));
  expect(await unlandedBranches(root, "main")).toEqual([]);
  commit("c");
  expect(await unlandedBranches(root, "main")).toEqual([{ branch: "lane/x", ahead: 2 }]);
});
