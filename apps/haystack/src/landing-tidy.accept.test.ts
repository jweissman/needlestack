// NS-503 acceptance (second agent): with [land] tidy = true, tidy touches only lanes the landing took; a batch member
// that was left out keeps its worktree, branch and lane record and stays visible. Temp repos with a local bare remote.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newLane, readLanes } from "./lanes.ts";
import { readQueue } from "./landing-queue.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}
const git = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString(), all: r.stdout.toString() + r.stderr.toString() };
};
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)));
const hasBranch = (root: string, b: string) => Bun.spawnSync(["git", "rev-parse", "--verify", "--quiet", b], { cwd: root }).exitCode === 0;

/** main (tracking a local bare origin) holding shared.txt; lanes are made by the caller. */
function repo() {
  const root = tmp("hs-tidyacc-");
  const bare = tmp("hs-tidyacc-bare-");
  git(bare, "init", "--quiet", "--bare", "-b", "main");
  git(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n[land]\npublish = "push"\ntidy = true\n[support.ok]\ncommand = "true"\npermissions = ["repository:read"]\n[gate.land]\nrequires = ["repo:ok"]\n`);
  writeFileSync(join(root, "register.md"), "# Register\n");
  writeFileSync(join(root, "shared.txt"), "base\n");
  git(root, "add", ".");
  git(root, "commit", "--quiet", "-m", "base");
  git(root, "remote", "add", "origin", bare);
  git(root, "push", "--quiet", "-u", "origin", "main");
  const lane = async (id: string, file: string, text: string) => {
    const l = await newLane(root, id);
    writeFileSync(join(l.path, file), text);
    git(l.path, "add", ".");
    git(l.path, "commit", "--quiet", "-m", id);
    return l;
  };
  return { root, bare, lane };
}

describe("NS-503 acceptance: tidy leaves a left-out lane alone", () => {
  test("3-lane batch, middle conflicts: the others land and are tidied; the middle keeps worktree, branch, lane record, and shows in hs landing", async () => {
    const { root, bare, lane } = repo();
    const a = await lane("NS-A", "shared.txt", "from A\n");
    const b = await lane("NS-B", "shared.txt", "from B\n");
    const c = await lane("NS-C", "c.txt", "c\n");
    expect(hs(root, "landing", "enqueue", "NS-A,NS-B,NS-C", "--batch", "--apply").code).toBe(0);
    const r = hs(root, "landing", "run", "--apply");
    expect(r.all).toContain("LEFT OUT");
    expect(r.all).toContain("tidied lane NS-A");
    expect(r.all).toContain("tidied lane NS-C");
    expect(r.all).not.toContain("tidied lane NS-B");
    expect(existsSync(a.path)).toBe(false);
    expect(existsSync(c.path)).toBe(false);
    expect(hasBranch(root, a.branch)).toBe(false);
    expect(hasBranch(root, c.branch)).toBe(false);
    expect(existsSync(b.path)).toBe(true);
    expect(hasBranch(root, b.branch)).toBe(true);
    expect((await readLanes(root)).map((l) => l.id)).toEqual(["NS-B"]);
    expect(git(root, "log", "--format=%s", "main")).toContain("NS-C");
    expect(git(bare, "rev-parse", "main")).toBe(git(root, "rev-parse", "main"));
    const list = hs(root, "landing");
    expect(list.all).toContain("NS-B");
    expect(hs(root, "lane").all + hs(root, "lanes").all).toContain("NS-B");
  }, 90_000);

  test("the left-out lane, once rebased onto the new trunk, lands in a later run and is then tidied", async () => {
    const { root, bare, lane } = repo();
    await lane("NS-A", "shared.txt", "from A\n");
    const b = await lane("NS-B", "shared.txt", "from B\n");
    await lane("NS-C", "c.txt", "c\n");
    hs(root, "landing", "enqueue", "NS-A,NS-B,NS-C", "--batch", "--apply");
    hs(root, "landing", "run", "--apply");
    expect(existsSync(b.path)).toBe(true);
    // fix: rebase B onto the new trunk, resolving the clash in favour of B's line
    const trunk = git(root, "rev-parse", "main");
    git(b.path, "fetch", "--quiet", root, "main");
    const rb = Bun.spawnSync(["git", "rebase", trunk], { cwd: b.path, stdout: "pipe", stderr: "pipe" });
    expect(rb.exitCode).not.toBe(0);
    writeFileSync(join(b.path, "shared.txt"), "from A\nfrom B\n");
    git(b.path, "add", "shared.txt");
    Bun.spawnSync(["git", "rebase", "--continue"], { cwd: b.path, env: { ...process.env, GIT_EDITOR: "true" }, stdout: "pipe", stderr: "pipe" });
    expect(git(b.path, "merge-base", "--is-ancestor", trunk, "HEAD")).toBe("");
    const enq = hs(root, "landing", "enqueue", "NS-B", "--apply");
    expect(enq.code).toBe(0);
    const r = hs(root, "landing", "run", "--apply");
    expect(r.code).toBe(0);
    expect(r.all).toContain("tidied lane NS-B");
    expect(git(root, "show", "main:shared.txt")).toBe("from A\nfrom B");
    expect(existsSync(b.path)).toBe(false);
    expect(hasBranch(root, b.branch)).toBe(false);
    expect((await readLanes(root)).length).toBe(0);
    expect(git(bare, "rev-parse", "main")).toBe(git(root, "rev-parse", "main"));
    expect(readQueue(root).items.some((i) => i.state === "landed" && i.refs.length === 1 && i.refs[0]!.name === "NS-B")).toBe(true);
  }, 120_000);

  test("a batch where everything stacks tidies every lane", async () => {
    const { root, lane } = repo();
    const ls = [await lane("NS-A", "a.txt", "a\n"), await lane("NS-B", "b.txt", "b\n"), await lane("NS-C", "c.txt", "c\n")];
    expect(hs(root, "landing", "enqueue", "NS-A,NS-B,NS-C", "--batch", "--apply").code).toBe(0);
    const r = hs(root, "landing", "run", "--apply");
    expect(r.code).toBe(0);
    expect(r.all).not.toContain("LEFT OUT");
    for (const id of ["NS-A", "NS-B", "NS-C"]) expect(r.all).toContain(`tidied lane ${id}`);
    for (const l of ls) {
      expect(existsSync(l.path)).toBe(false);
      expect(hasBranch(root, l.branch)).toBe(false);
    }
    expect((await readLanes(root)).length).toBe(0);
    for (const f of ["a.txt", "b.txt", "c.txt"]) expect(existsSync(join(root, f))).toBe(true);
  }, 90_000);
});
