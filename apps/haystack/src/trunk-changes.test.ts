// NS-726: the trunk's commits and their files are the same whether the warehouse or git says them.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { context } from "./commands/kit.ts";
import { recon } from "./recon.ts";
import { setPure } from "./state.ts";
import { trunkChanges } from "./trunk-changes.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-changes-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const git = (at: string, ...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root, stdin: "ignore", env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
const DAY = 86_400_000;

test("the warehouse and git name the same commits and files, newest first, inside the window; hotspots count them", async () => {
  const now = new Date();
  const ago = (days: number) => new Date(now.getTime() - days * DAY).toISOString();
  git(ago(9), "init", "-q", "-b", "main");
  const commit = (days: number, subject: string, ...files: string[]) => {
    for (const f of files) writeFileSync(join(root, f), `${subject}\n`);
    git(ago(days), "add", "-A");
    git(ago(days), "commit", "-qm", subject);
  };
  commit(9, "old", "a.ts");
  commit(3, "both", "a.ts", "b c.ts");
  git(ago(2), "checkout", "-q", "-b", "side");
  commit(2, "aside", "side.ts");
  git(ago(2), "checkout", "-q", "main");
  commit(1, "again", "a.ts");
  git(ago(1), "merge", "-q", "--no-ff", "-m", "merge side", "side");
  renameSync(join(root, "side.ts"), join(root, "moved.ts"));
  commit(0.5, "renamed");
  const ctx = await context(root);
  const kept = await trunkChanges(ctx, 5, now);
  setPure(true);
  const walked = await trunkChanges(ctx, 5, now).finally(() => setPure(false));
  const plain = (cs: typeof kept) => cs.map((c) => [c.subject, c.files.toSorted()]).sort();
  expect(plain(kept)).toEqual([["again", ["a.ts"]], ["aside", ["side.ts"]], ["both", ["a.ts", "b c.ts"]], ["renamed", ["moved.ts", "side.ts"]]]);
  expect(plain(walked)).toEqual(plain(kept));
  for (const said of [kept, walked]) expect(said[0]!.subject).toBe("renamed");
  expect((await recon(ctx, 5)).hotspots.map((h) => `${h.path} ${h.commits}`).sort()).toEqual(["a.ts 2", "b c.ts 1", "moved.ts 1"]);
});
