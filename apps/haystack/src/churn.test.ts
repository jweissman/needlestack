import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { touched } from "./churn.ts";

const DAY = 86_400_000;
const git = (cwd: string, args: string[], daysAgo = 0) => {
  const at = new Date(Date.now() - daysAgo * DAY).toISOString();
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stderr: "pipe", env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString();
};
const commit = (cwd: string, files: string[], daysAgo = 0) => {
  for (const f of files) writeFileSync(join(cwd, f), `${f} ${Math.random()}\n`);
  git(cwd, ["add", "."]);
  git(cwd, ["commit", "--quiet", "--allow-empty", "-m", files.join(" ") || "nothing"], daysAgo);
};
/** What one plain git log says, as it was asked before anything was kept. */
const plain = (cwd: string, days: number) => git(cwd, ["log", `--since=${days}.days`, "--name-only", "--no-renames", "--format=%x00"]).split("\0").slice(1).map((c) => c.split("\n").filter(Boolean));

test("the files each commit touched are what git log says, however the commits came, and are listed once (NS-943)", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-churn-")));
  git(root, ["init", "--quiet", "-b", "main"]);
  commit(root, ["old.ts"], 40);
  commit(root, ["a.ts", "b.ts"], 20);
  commit(root, ["ä b.ts"], 3);
  const agrees = async (cwd: string, days: number, listed: number) => {
    const spy = spyOn(Bun, "spawn");
    const said = await touched(cwd, days);
    const names = spy.mock.calls.filter(([cmd]) => (cmd as unknown as string[]).includes("--name-only")).length;
    spy.mockRestore();
    expect(said).toEqual(plain(cwd, days));
    expect(names).toBe(listed);
  };
  await agrees(root, 30, 1);
  await agrees(root, 30, 0);
  await agrees(root, 10, 0); // a shorter window, as when days pass
  await agrees(root, 60, 1); // a longer one has a commit not seen
  commit(root, ["a.ts"]), commit(root, []);
  await agrees(root, 30, 1);
  const lane = join(realpathSync(mkdtempSync(join(tmpdir(), "hs-churn-lane-"))), "w");
  git(root, ["worktree", "add", "--quiet", "-b", "side", lane]);
  commit(lane, ["side.ts"], 1);
  git(root, ["rm", "--quiet", "b.ts"]), git(root, ["commit", "--quiet", "-m", "gone"]);
  await agrees(lane, 30, 1);
  await agrees(root, 30, 1);
  await agrees(lane, 30, 0); // the other's commits are kept beside its own
  git(lane, ["rebase", "--quiet", "main"]);
  await agrees(lane, 30, 1);
  git(root, ["merge", "--quiet", "--no-ff", "-m", "merged", "side"]);
  await agrees(root, 30, 1);
  const store = join(root, ".git/haystack/churn.json");
  const good = readFileSync(store, "utf8");
  for (const bad of ["{", "", good.replace('"version":1', '"version":2')]) {
    writeFileSync(store, bad);
    await agrees(root, 30, 1);
  }
});

test("where git cannot say, nothing is known", async () => {
  expect(await touched(realpathSync(mkdtempSync(join(tmpdir(), "hs-churn-none-"))), 30)).toBeUndefined();
});
