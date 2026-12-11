// NS-493 acceptance (second agent): a batch with a member that does not stack is reported as partly landed, names the
// left-out lane and why, keeps that lane visible, and a clean batch still reads plainly "landed". Temp repos, no network.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readQueue } from "./landing-queue.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}
const sh = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};
const CLI = join(import.meta.dir, "..", "..", "..", "bin", "hs");
const hs = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["bun", CLI, "--root", cwd, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString(), all: r.stdout.toString() + r.stderr.toString() };
};

/** main with file shared.txt; each branch edits a file; `clash` edits the same file as `one` differently. */
function repo(clash: boolean) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-ns493-")));
  sh(root, "init", "--quiet", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n[gate.land]\nrequires = ["repo:ok"]\n[support.ok]\ncommand = "true"\n`);
  writeFileSync(join(root, "register.md"), "# Register\n");
  writeFileSync(join(root, "shared.txt"), "base\n");
  sh(root, "add", ".");
  sh(root, "commit", "--quiet", "-m", "base");
  const mk = (b: string, file: string, text: string) => {
    sh(root, "checkout", "--quiet", "-b", b, "main");
    writeFileSync(join(root, file), text);
    sh(root, "add", ".");
    sh(root, "commit", "--quiet", "-m", b);
  };
  mk("one", clash ? "shared.txt" : "one.txt", "from one\n");
  mk("two", clash ? "shared.txt" : "two.txt", clash ? "from two\n" : "two\n");
  sh(root, "checkout", "--quiet", "main");
  return root;
}

describe("NS-493 acceptance: partly landed batch", () => {
  test("one member conflicts: run output and queue reason say PARTLY landed, naming the left-out lane and why", () => {
    const root = repo(true);
    expect(hs(root, "landing", "enqueue", "one,two", "--batch", "--apply").code).toBe(0);
    const r = hs(root, "landing", "run", "--apply");
    expect(r.all).toContain("LEFT OUT");
    expect(r.all).toContain("two");
    expect(r.all).toContain("does not apply");
    expect(r.all.toLowerCase()).toContain("partly");
    const batch = readQueue(root).items.find((i) => i.refs.length === 2)!;
    expect(batch.state).toBe("landed");
    const text = `${batch.why ?? ""} ${batch.history.map((t) => t.reason ?? "").join(" ")}`;
    expect(text).toContain("LEFT OUT two");
    expect(text).toContain("does not apply");
    // the reason does not claim a plain landing of both
    expect(batch.why ?? "").not.toMatch(/^landed\b(?!.*LEFT OUT)/);
  }, 60_000);

  test("the landed lane is really on trunk and the left-out lane's change is not", () => {
    const root = repo(true);
    hs(root, "landing", "enqueue", "one,two", "--batch", "--apply");
    hs(root, "landing", "run", "--apply");
    expect(readFileSync(join(root, "shared.txt"), "utf8")).toBe("from one\n");
    // rebase-ff rewrites commits, so check by subject, not ancestry
    const subjects = sh(root, "log", "--format=%s", "main");
    expect(subjects).toContain("one");
    expect(subjects.split("\n")).not.toContain("two");
    // the lane's branch itself still exists
    expect(sh(root, "rev-parse", "--verify", "two")).toMatch(/^[0-9a-f]{40}$/);
  }, 60_000);

  test("the left-out lane is not lost: a queue entry names it, and hs landing / history show it", () => {
    const root = repo(true);
    hs(root, "landing", "enqueue", "one,two", "--batch", "--apply");
    hs(root, "landing", "run", "--apply");
    const items = readQueue(root).items;
    const twoEntry = items.filter((i) => i.refs.length === 1 && i.refs[0]!.name === "two");
    expect(twoEntry.length).toBe(1);
    expect(["queued", "failed", "held", "blocked"]).toContain(twoEntry[0]!.state);
    expect(twoEntry[0]!.state).not.toBe("landed");
    const list = hs(root, "landing");
    expect(list.all).toContain("two");
    const hist = hs(root, "landing", "history");
    expect(hist.all.toLowerCase()).toContain("left out");
    expect(hist.all).toContain("two");
  }, 60_000);

  test("all members stack: reads plainly landed, no LEFT OUT text anywhere", () => {
    const root = repo(false);
    hs(root, "landing", "enqueue", "one,two", "--batch", "--apply");
    const r = hs(root, "landing", "run", "--apply");
    expect(r.all).not.toContain("LEFT OUT");
    expect(r.all.toLowerCase()).not.toContain("partly");
    expect(r.all).toContain("landed");
    const items = readQueue(root).items;
    expect(items.length).toBe(1);
    expect(items[0]!.state).toBe("landed");
    const text = `${items[0]!.why ?? ""} ${items[0]!.history.map((t) => t.reason ?? "").join(" ")}`;
    expect(text).not.toContain("LEFT OUT");
    expect(existsSync(join(root, "one.txt")) && existsSync(join(root, "two.txt"))).toBe(true);
    expect(hs(root, "landing", "history").all).not.toContain("left out");
  }, 60_000);
});
