// NS-330: register history as changes per commit, cached under git's directory. The cache may only make it faster:
// every answer must equal reading git from scratch, after new commits, a rewritten history or new settings.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerVersions, transitions } from "./history.ts";
import { setPure } from "./state.ts";

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const git = (root: string, ...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
const table = (rows: [string, string][]) => `# Register\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n${rows.map(([id, state]) => `| ${id} | ${id} work | defect | ${state} | P2 |`).join("\n")}\n`;

function repo(): { root: string; commit: (rows: [string, string][], msg: string) => void } {
  const root = mkdtempSync(join(tmpdir(), "hs-history-"));
  roots.push(root);
  git(root, "init", "-q");
  return {
    root,
    commit: (rows, msg) => {
      writeFileSync(join(root, "register.md"), table(rows));
      git(root, "add", "-A");
      git(root, "commit", "-qm", msg);
    },
  };
}

const config = { sources: ["register.md"] };
/** The answer without any cache: what git says, read from scratch. */
const fromScratch = async (root: string) => {
  rmSync(join(root, ".git", "haystack", "history.json"), { force: true });
  const v = await registerVersions(root, config);
  rmSync(join(root, ".git", "haystack", "history.json"), { force: true });
  return v;
};
const summary = (vs: Awaited<ReturnType<typeof registerVersions>>) => ({ events: transitions(vs).events.map((e) => `${e.id}:${e.from ?? "new"}→${e.to}`), open: vs.map((v) => v.open) });

test("a cached history answers as git does: after new commits, an amended one, and changed settings (NS-330)", async () => {
  const { root, commit } = repo();
  commit([["A-1", "open"]], "one");
  commit([["A-1", "open"], ["A-2", "open"]], "two");
  const cold = await registerVersions(root, config);
  expect(existsSync(join(root, ".git", "haystack", "history.json"))).toBe(true);
  expect(summary(await registerVersions(root, config))).toEqual(summary(cold));
  expect(summary(cold)).toEqual({ events: ["A-1:new→open", "A-2:new→open"], open: [1, 2] });

  // A new commit: only it is read, and the answer is git's.
  commit([["A-1", "closed"], ["A-2", "open"], ["A-3", "open"]], "three");
  const warm = await registerVersions(root, config);
  expect(summary(warm)).toEqual(summary(await fromScratch(root)));
  expect(summary(warm).events).toContain("A-1:open→closed");

  // History rewritten under the cache: the amended commit replaces the cached one.
  await registerVersions(root, config);
  writeFileSync(join(root, "register.md"), table([["A-1", "open"], ["A-2", "closed"]]));
  git(root, "commit", "-qa", "--amend", "-m", "three, amended");
  const amended = await registerVersions(root, config);
  expect(summary(amended)).toEqual(summary(await fromScratch(root)));
  expect(summary(amended).events).not.toContain("A-1:open→closed");

  // Other register settings read the rows differently: the cache is not reused for them.
  commit([["A-1", "open"], ["A-2", "shelved"]], "four");
  expect(summary(await registerVersions(root, config)).open.at(-1)).toBe(2);
  const other = { ...config, states: { closed: ["shelved"] } };
  expect(summary(await registerVersions(root, other)).open.at(-1)).toBe(1);
});

test("the working tree is a version when its states differ, and a pure run keeps no cache (NS-330)", async () => {
  const { root, commit } = repo();
  commit([["B-1", "open"], ["B-2", "open"]], "one");
  expect((await registerVersions(root, config)).at(-1)!.sha).not.toBe("working");
  writeFileSync(join(root, "register.md"), table([["B-2", "open"], ["B-1", "closed"]]));
  const vs = await registerVersions(root, config);
  expect(vs.at(-1)).toMatchObject({ sha: "working", open: 1 });
  expect(summary(vs).events.at(-1)).toBe("B-1:open→closed");

  const pure = repo();
  pure.commit([["C-1", "open"]], "one");
  setPure(true);
  try {
    expect(summary(await registerVersions(pure.root, config)).events).toEqual(["C-1:new→open"]);
  } finally {
    setPure(false);
  }
  expect(existsSync(join(pure.root, ".git", "haystack", "history.json"))).toBe(false);
});
