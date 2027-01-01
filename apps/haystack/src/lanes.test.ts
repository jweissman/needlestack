import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adoptLane, laneBranch, listLanes, newLane, readLanes, removeLane, repoBytes } from "./lanes.ts";

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

function repo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-lanes-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, "a.txt"), "one\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "one");
  return root;
}

function commit(cwd: string, file: string) {
  writeFileSync(join(cwd, file), `${file}\n`);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", file);
}

describe("hs lane", () => {
  test("a small repository gets an isolated clone with no remote, on branch lane/<id>", async () => {
    const root = repo();
    const lane = await newLane(root, "NS-77");
    expect(lane.kind).toBe("clone");
    expect(lane.branch).toBe("lane/ns-77");
    expect(sh(lane.path, "rev-parse", "--abbrev-ref", "HEAD")).toBe("lane/ns-77");
    expect(sh(lane.path, "remote")).toBe("");
    expect(sh(root, "rev-parse", laneBranch("NS-77"))).toBe(lane.base);
    expect(sh(root, "status", "--porcelain")).toBe("");

    commit(lane.path, "b.txt");
    commit(root, "c.txt");
    const [view] = await listLanes(root);
    expect(view).toMatchObject({ id: "NS-77", claimed: true, ahead: 1, behind: 1 });
  });

  for (const [kind, cloneUnderMb] of [["clone", 10], ["worktree", 0]] as const)
    test(`a lane made from a branch counts the commits the branch has and the trunk lacks (NS-985, ${kind})`, async () => {
      const root = repo();
      const cut = sh(root, "rev-parse", "main");
      sh(root, "checkout", "--quiet", "-b", "topic");
      commit(root, "t.txt");
      sh(root, "checkout", "--quiet", "main");
      commit(root, "m.txt");
      const lane = await newLane(root, "second", { from: "topic", cloneUnderMb });
      expect(lane).toMatchObject({ kind, base: cut });
      expect(sh(lane.path, "rev-parse", "HEAD")).toBe(sh(root, "rev-parse", "topic"));
      const seen = async () => (await listLanes(root)).map((l) => [l.id, l.ahead, l.behind]);
      expect(await seen()).toEqual([["second", 1, 1]]);
      expect((await listLanes(root, { claimedAhead: true }))[0]!.ahead).toBe(1);
      commit(lane.path, "own.txt");
      expect(await seen()).toEqual([["second", 2, 1]]);
      // From a commit the trunk has, it starts even.
      await newLane(root, "third", { from: "main~1", cloneUnderMb });
      expect((await listLanes(root)).find((l) => l.id === "third")).toMatchObject({ base: cut, ahead: 0, behind: 1 });
      // A branch that shares nothing with the trunk is counted from itself.
      sh(root, "checkout", "--quiet", "--orphan", "alone");
      sh(root, "commit", "--quiet", "-m", "alone");
      sh(root, "checkout", "--quiet", "-f", "main");
      expect((await newLane(root, "fourth", { from: "alone", cloneUnderMb })).base).toBe(sh(root, "rev-parse", "alone"));
    });

  test("above the threshold the lane is a git worktree", async () => {
    const root = repo();
    expect(repoBytes(root)).toBeGreaterThan(0);
    const lane = await newLane(root, "NS-78", { cloneUnderMb: 0 });
    expect(lane.kind).toBe("worktree");
    expect(sh(root, "worktree", "list")).toContain(lane.path);
    await removeLane(root, "NS-78", { deleteBranch: true });
    expect(existsSync(lane.path)).toBe(false);
    expect(sh(root, "branch", "--list", "lane/ns-78")).toBe("");
    expect(await readLanes(root)).toEqual([]);
  });

  test("existing worktrees are listed unclaimed, adopted as lanes, and only released on rm", async () => {
    const root = repo();
    const path = join(root, "..", `${root.split("/").at(-1)}-wt`);
    sh(root, "worktree", "add", "--quiet", "-b", "claude/fix", path);
    commit(path, "d.txt");

    const [seen] = await listLanes(root);
    expect(seen).toMatchObject({ id: "claude/fix", claimed: false, ahead: 1, behind: 0 });

    const lane = await adoptLane(root, path, { item: "NS-79" });
    expect(lane).toMatchObject({ id: "NS-79", kind: "adopted", branch: "claude/fix" });
    expect(await listLanes(root)).toHaveLength(1);
    await expect(adoptLane(root, path)).rejects.toThrow("already lane NS-79; --item I gives it an item");

    await removeLane(root, "NS-79", { deleteBranch: true });
    expect(existsSync(path)).toBe(true);
    expect(sh(root, "branch", "--list", "claude/fix")).toContain("claude/fix");
    await expect(adoptLane(root, root)).rejects.toThrow("not a worktree");
  });

  test("lanes made at the same moment are all on record (NS-1122)", async () => {
    const root = repo();
    const ids = ["a", "b", "c", "d"];
    const made = ids.map((id) => Bun.spawn([process.execPath, "-e", `import { newLane } from ${JSON.stringify(join(import.meta.dir, "lanes.ts"))}; await newLane(${JSON.stringify(root)}, ${JSON.stringify(id)}, { cloneUnderMb: 10 });`], { stdout: "ignore", stderr: "pipe" }));
    expect(await Promise.all(made.map(async (p) => ((await p.exited) ? await new Response(p.stderr).text() : "")))).toEqual(["", "", "", ""]);
    expect((await readLanes(root)).map((l) => l.id).sort()).toEqual(ids);
  }, 30_000);

  test("a lane that is there takes an item by adopt, keeps its name and kind, and a refusal names the lane there is (NS-1024)", async () => {
    const root = repo();
    const made = await newLane(root, "same-files");
    expect(await adoptLane(root, made.path, { item: "NS-7" })).toEqual({ ...made, item: "NS-7" });
    expect((await readLanes(root)).map((l) => [l.id, l.item, l.kind])).toEqual([["same-files", "NS-7", made.kind]]);
    await expect(adoptLane(root, made.path, { item: "NS-8", id: "other" })).rejects.toThrow(`${made.path} is already lane same-files, and a lane keeps its name`);
    // Another worktree may not take a name that is in use: the refusal says where that lane is.
    const path = join(root, "..", `${root.split("/").at(-1)}-second`);
    sh(root, "worktree", "add", "--quiet", "-b", "second", path);
    await expect(adoptLane(root, path, { id: "same-files" })).rejects.toThrow(`there is a lane same-files already, at ${made.path}`);
    expect((await readLanes(root)).map((l) => l.item)).toEqual(["NS-7"]);
  });

  test("a clone with uncommitted work is kept unless forced", async () => {
    const root = repo();
    const lane = await newLane(root, "NS-80");
    writeFileSync(join(lane.path, "wip.txt"), "wip\n");
    await expect(removeLane(root, "NS-80")).rejects.toThrow("uncommitted");
    await removeLane(root, "NS-80", { force: true });
    expect(existsSync(lane.path)).toBe(false);
    expect(sh(root, "branch", "--list", "lane/ns-80")).toContain("lane/ns-80");
  });

  test("removing a clone lane first brings its commits home to the lane branch", async () => {
    const root = repo();
    const lane = await newLane(root, "NS-81");
    commit(lane.path, "work.txt");
    const head = sh(lane.path, "rev-parse", "HEAD");
    await removeLane(root, "NS-81");
    expect(existsSync(lane.path)).toBe(false);
    expect(sh(root, "rev-parse", "lane/ns-81")).toBe(head);
  });
});

test("a lane lives where an agent may write: never under .git, never inside the working tree", async () => {
  const root = repo();
  const lane = await newLane(root, "NS-90");
  try {
    expect(lane.path).not.toContain("/.git/");
    expect(lane.path.startsWith(`${root}/`)).toBe(false);
    expect(existsSync(join(lane.path, "a.txt"))).toBe(true);
  } finally {
    await removeLane(root, "NS-90", { force: true, deleteBranch: true });
  }
});

test("a lane shares the repository's installed dependencies, and git does not see them", async () => {
  const root = repo();
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "ignore");
  mkdirSync(join(root, "node_modules", "dep"), { recursive: true });
  writeFileSync(join(root, "node_modules", "dep", "index.js"), "export {};\n");
  const lane = await newLane(root, "NS-178");
  expect(lstatSync(join(lane.path, "node_modules")).isSymbolicLink()).toBe(true);
  expect(existsSync(join(lane.path, "node_modules", "dep", "index.js"))).toBe(true);
  expect(sh(lane.path, "status", "--porcelain")).toBe("");
  await removeLane(root, "NS-178", { force: true });
  expect(existsSync(join(root, "node_modules", "dep", "index.js"))).toBe(true);
});

test("a lane recorded through a symlinked path is listed once, not again as an unclaimed worktree (NS-259)", async () => {
  const { symlinkSync } = await import("node:fs");
  const root = repo();
  const real = realpathSync(mkdtempSync(join(tmpdir(), "hs-lanes-real-")));
  const linked = join(realpathSync(mkdtempSync(join(tmpdir(), "hs-lanes-link-"))), "via");
  symlinkSync(real, linked);
  // macOS: a lane recorded under /var/folders is the worktree git lists under /private/var/folders.
  const lane = await newLane(root, "NS-259", { cloneUnderMb: 0, path: join(linked, "ns-259") });
  const listed = (await listLanes(root)).filter((l) => l.branch === "lane/ns-259");
  expect(listed.map((l) => [l.id, l.claimed])).toEqual([["NS-259", true]]);
  await removeLane(root, "NS-259", { deleteBranch: true, force: true });
  expect(existsSync(lane.path)).toBe(false);
});

test("a lane is not called help, for hs land help is a page and no landing", async () => {
  expect(newLane("/nowhere-that-is-read", "Help")).rejects.toThrow("a lane cannot be called help");
});
