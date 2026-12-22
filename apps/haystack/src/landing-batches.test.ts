// NS-380: which waiting changes could land together. Temp git repositories, no network.
import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { group, renderBatches, suggestBatches } from "./landing-batches.ts";
import { enqueue } from "./landing-queue.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}
const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};

const LINES = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
const REGISTER = (one: string, two: string) => `| id | what | state | capability |\n|---|---|---|---|\n| T-1 | one | ${one} | roads |\n| T-2 | two | ${two} | rivers |\n`;

/** main, and a branch per named change to its files. */
function repo(branches: Record<string, Record<string, string>>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-batches-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["register.md"]\n');
  writeFileSync(join(root, "register.md"), REGISTER("open", "open"));
  writeFileSync(join(root, "shared.txt"), `${LINES.join("\n")}\n`);
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  for (const [name, files] of Object.entries(branches)) {
    sh(root, "checkout", "--quiet", "-b", name, "main");
    for (const [f, text] of Object.entries(files)) writeFileSync(join(root, f), text);
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", name === "top" ? "T-1: top" : name === "low" ? "T-2: low" : name);
  }
  sh(root, "checkout", "--quiet", "main");
  return root;
}
const withLine = (n: number, text: string) => `${LINES.map((l, i) => (i === n - 1 ? text : l)).join("\n")}\n`;

test("changes git can merge go together, two that clash go apart, and the register's rows never clash (NS-380)", async () => {
  const root = repo({
    top: { "shared.txt": withLine(1, "TOP"), "register.md": REGISTER("closed", "open") },
    low: { "shared.txt": withLine(20, "LOW"), "register.md": REGISTER("open", "closed") },
    rival: { "shared.txt": withLine(1, "RIVAL") },
    alone: { "new.txt": "x" },
  });
  const config = await readHaystackConfig(root);
  await enqueue(root, ["top", "low", "rival", "alone"], { apply: true });
  const b = await suggestBatches(root, config);
  expect([b.from, b.batches.map((x) => x.changes)]).toEqual(["queue", [["top", "low", "alone"], ["rival"]]]);
  expect(b.batches[0]).toMatchObject({ capabilities: ["rivers", "roads"], shared: ["register.md", "shared.txt"], command: "hs land top low alone --dry-run" });
  expect(b.apart).toEqual([{ a: "top", b: "rival", files: ["shared.txt"] }]);
  expect(b.rebase).toEqual([]);
  // Trunk moves over one of them: that one is to be rebased, and is in no batch. Nothing here moved a branch or left a file.
  writeFileSync(join(root, "shared.txt"), withLine(20, "TRUNK"));
  sh(root, "commit", "--quiet", "-am", "trunk");
  const after = await suggestBatches(root, config);
  expect([after.rebase, after.batches.map((x) => x.changes)]).toEqual([[{ name: "low", files: ["shared.txt"] }], [["top", "alone"], ["rival"]]]);
  expect(renderBatches(after)).toContain("rebase first (clashes with main):\n  low: shared.txt");
  expect(sh(root, "status", "--porcelain")).toBe("");
});

test("a batch holds no more than [land] batch, and an empty queue says so", async () => {
  expect(group(["a", "b", "c", "d"], (x, y) => x === "a" && y === "b", 2)).toEqual([["a", "c"], ["b", "d"]]);
  const root = repo({});
  expect(renderBatches(await suggestBatches(root, await readHaystackConfig(root)))).toContain("nothing waits to land");
});
