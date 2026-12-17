// NS-594: history built one commit at a time, and over a working-tree edit, is the history built cold. Whatever the
// cache keeps (the chain, the window, HEAD) may only save work; it may never change an answer.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerVersions } from "./history.ts";
import { localState } from "./state.ts";

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

type Row = [id: string, state: string, what?: string];
const table = (rows: Row[]) => `# Register\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n${rows.map(([id, state, what]) => `| ${id} | ${what ?? `${id} work`} | defect | ${state} | P2 |`).join("\n")}\n`;

function repo() {
  const root = mkdtempSync(join(tmpdir(), "hs-incr-"));
  roots.push(root);
  let tick = 0;
  const git = (...args: string[]) => {
    const at = new Date(Date.UTC(2026, 11, 1, 0, 0, tick++)).toISOString();
    return Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  };
  git("init", "-q", "-b", "main");
  return {
    root,
    git,
    write: (rows: Row[], file = "register.md") => writeFileSync(join(root, file), table(rows)),
    commit: (msg: string) => {
      git("add", "-A");
      git("commit", "-qm", msg);
    },
  };
}

/** The versions as a cold read would give them: no cache. The working version's clock is not an answer. */
async function cold(root: string, config: { sources: string[] }, limit: number) {
  const path = localState(root, "history.json");
  const kept = existsSync(path) ? await Bun.file(path).text() : undefined;
  if (kept) unlinkSync(path);
  const v = await registerVersions(root, config, limit);
  if (kept) writeFileSync(path, kept);
  return v.map((x) => (x.sha === "working" ? { ...x, at: "" } : x));
}
const incremental = async (root: string, config: { sources: string[] }, limit: number) => (await registerVersions(root, config, limit)).map((x) => (x.sha === "working" ? { ...x, at: "" } : x));
const same = async (root: string, config: { sources: string[] }, limit: number) => expect(await incremental(root, config, limit)).toEqual(await cold(root, config, limit));

test("one commit at a time, edits, a commit off the register and a full window give what a cold read gives", async () => {
  const { root, write, commit } = repo();
  const config = { sources: ["register.md"] };
  const limit = 6;
  const rows: Row[] = [["A-1", "open"], ["A-2", "open"]];
  write(rows);
  commit("start");
  await same(root, config, limit);
  for (let k = 0; k < 14; k++) {
    if (k % 4 === 3) {
      // A commit that leaves the register alone.
      writeFileSync(join(root, "other.txt"), `other ${k}`);
      commit(`other ${k}`);
    } else {
      if (k % 3 === 0) rows.push([`B-${k}`, "open"]);
      else if (k % 3 === 1) rows[0] = ["A-1", k % 2 ? "closed" : "open", `A-1 reworded ${k}`];
      else rows.splice(1, 1);
      write(rows);
      // An uncommitted edit first, then the commit that holds it.
      await same(root, config, limit);
      commit(`edit ${k}`);
    }
    await same(root, config, limit);
  }
  // The window filled and its oldest commits fell out.
  const versions = await incremental(root, config, limit);
  expect(versions.filter((v) => v.sha !== "working")).toHaveLength(limit);
  expect(versions[0]!.boundary).toBe(true);
  // An uncommitted edit on top of the last commit, then the same edit committed.
  write([...rows, ["Z-1", "open"]]);
  await same(root, config, limit);
  expect((await incremental(root, config, limit)).at(-1)).toMatchObject({ sha: "working", subject: "uncommitted changes" });
}, 60_000);

test("a history that is rewritten (amend, reset, rebase) is read again, not extended", async () => {
  const { root, git, write, commit } = repo();
  const config = { sources: ["register.md"] };
  write([["A-1", "open"]]);
  commit("one");
  write([["A-1", "open"], ["A-2", "open"]]);
  commit("two");
  write([["A-1", "closed"], ["A-2", "open"]]);
  commit("three");
  await same(root, config, 200);
  // Amend: HEAD is no descendant of the one cached.
  write([["A-1", "closed"], ["A-2", "closed"]]);
  git("add", "-A");
  git("commit", "-q", "--amend", "-m", "three, amended");
  await same(root, config, 200);
  // Reset back two commits, then a different line of work.
  git("reset", "-q", "--hard", "HEAD~2");
  write([["A-1", "open"], ["C-1", "open"]]);
  commit("another two");
  await same(root, config, 200);
  // A rebase of a branch onto a moved main.
  git("checkout", "-q", "-b", "topic");
  write([["A-1", "open"], ["C-1", "closed"]]);
  commit("topic work");
  await same(root, config, 200);
  git("checkout", "-q", "main");
  write([["A-1", "open"], ["C-1", "open"], ["M-1", "open"]]);
  commit("main moves");
  git("checkout", "-q", "topic");
  git("rebase", "-q", "main");
  await same(root, config, 200);
  // A merge commit: the range holds a merge, so the window is read whole.
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "merge topic", "topic");
  await same(root, config, 200);
  write([["A-1", "open"], ["C-1", "closed"], ["M-1", "closed"]]);
  commit("after merge");
  await same(root, config, 200);
}, 60_000);

test("when the register's sources change in config, the cached history is not reused", async () => {
  const { root, write, commit } = repo();
  write([["A-1", "open"]]);
  write([["X-1", "open"], ["X-2", "closed"]], "more.md");
  commit("both");
  write([["A-1", "closed"]]);
  commit("a closes");
  write([["X-1", "closed"], ["X-2", "closed"]], "more.md");
  commit("x closes");
  const one = { sources: ["register.md"] };
  const two = { sources: ["register.md", "more.md"] };
  const first = await incremental(root, one, 200);
  await same(root, one, 200);
  expect(await incremental(root, two, 200)).toEqual(await cold(root, two, 200));
  expect(await incremental(root, two, 200)).not.toEqual(first);
  // And back again.
  await same(root, one, 200);
  write([["A-1", "closed"], ["A-3", "open"]]);
  commit("a grows");
  await same(root, two, 200);
  await same(root, two, 200);
}, 60_000);

// NS-644: a distinct row is normalized once and reused wherever it recurs, so the rows must come out as if each
// version were read whole: a reverted row is back as it was, and of two rows with one id the later one stands.
test("a row that recurs across versions reads the same each time, and the later of two rows with one id wins", async () => {
  const r = repo();
  r.write([["NS-1", "open"], ["NS-2", "open"]]);
  r.commit("one");
  r.write([["NS-1", "closed"], ["NS-2", "open"]]);
  r.commit("two");
  r.write([["NS-1", "open"], ["NS-2", "open"], ["NS-2", "closed", "NS-2 again"]]);
  r.commit("three");
  const versions = await registerVersions(r.root, { sources: ["register.md"] }, 50);
  const stateAt = (k: number, id: string) => {
    const rows = new Map<string, string>();
    for (const v of versions.slice(0, k + 1)) {
      for (const g of v.gone) rows.delete(g);
      for (const c of v.changed) rows.set(c.id, `${c.state}:${c.what}`);
    }
    return rows.get(id);
  };
  expect([stateAt(0, "NS-1"), stateAt(1, "NS-1"), stateAt(2, "NS-1")]).toEqual(["open:NS-1 work", "closed:NS-1 work", "open:NS-1 work"]);
  expect(stateAt(2, "NS-2")).toBe("closed:NS-2 again");
  expect(versions[2]!.open).toBe(1);
});
