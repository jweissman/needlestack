// NS-810: a working copy that links the main checkout's node_modules must run its own workspace packages, not the main checkout's.
import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { RunContext } from "./run-context.ts";
import { land } from "./land.ts";
import { newLane, removeLane } from "./lanes.ts";
import { prepareWorktree } from "./worktree.ts";

for (const k of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${k}_NAME`] = "t";
  process.env[`GIT_${k}_EMAIL`] = "t@t";
}

function sh(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
}

function write(root: string, path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function commit(cwd: string, message: string) {
  sh(cwd, "add", ".");
  sh(cwd, "commit", "--quiet", "-m", message);
}

function link(root: string, path: string, target: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  symlinkSync(target, join(root, path));
}

const temp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `hs-own-${name}-`)));
const manifest = (name: string) => JSON.stringify({ name, type: "module", main: "index.ts" });

/** The source of both workspace packages and the bin, all saying which version of the checkout they are. */
function version(root: string, v: string) {
  write(root, "packages/kyr-lang/index.ts", `export const v = "${v}";\n`);
  write(root, "packages/lib/index.ts", `export const v = "${v}";\n`);
  write(root, "packages/kyr-lang/bin/tool.ts", `console.log("${v}");\n`);
}

/** An ordinary installed package, which says where it was loaded from. */
function dependency(root: string, name: string) {
  write(root, `node_modules/${name}/package.json`, manifest(name));
  write(root, `node_modules/${name}/index.ts`, "export const where = import.meta.dir;\n");
}

function bare(): string {
  const root = temp("repo");
  sh(root, "init", "--quiet", "-b", "main");
  write(root, ".gitignore", "node_modules\n");
  return root;
}

/** A workspace repository as npm and bun install it: relative links from node_modules to packages/. */
function workspace(v = "main"): string {
  const root = bare();
  write(root, "package.json", JSON.stringify({ name: "top", private: true, workspaces: ["packages/*"] }));
  write(root, "packages/kyr-lang/package.json", manifest("kyr-lang"));
  write(root, "packages/lib/package.json", manifest("@scope/lib"));
  version(root, v);
  write(
    root,
    "check.ts",
    `import { v as plain } from "kyr-lang";
import { v as scoped } from "@scope/lib";
import { where as dep } from "plain";
import { where as scopedDep } from "@scope/dep";
console.log(JSON.stringify({ plain, scoped, dep, scopedDep }));
`,
  );
  write(root, "gate.ts", `import { v } from "kyr-lang";\nprocess.exit(v === "broken" ? 1 : 0);\n`);
  commit(root, "Add the workspace packages");
  dependency(root, "plain");
  dependency(root, "@scope/dep");
  link(root, "node_modules/kyr-lang", "../packages/kyr-lang");
  link(root, "node_modules/@scope/lib", "../../packages/lib");
  link(root, "node_modules/.bin/tool", "../kyr-lang/bin/tool.ts");
  return root;
}

function run(cwd: string, file: string) {
  const r = Bun.spawnSync([process.execPath, "--no-install", file], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString() };
}

/** What code in a working copy gets: both imports, the bin, and whether the dependencies are the main checkout's. */
function seen(root: string, copy: string) {
  const r = run(copy, "check.ts");
  if (r.code !== 0) throw new Error(r.err);
  const { plain, scoped, dep, scopedDep } = JSON.parse(r.out);
  const shared = dep === join(root, "node_modules/plain") && scopedDep === join(root, "node_modules/@scope/dep");
  return { plain, scoped, bin: run(copy, "node_modules/.bin/tool").out, shared };
}

const own = (v: string) => ({ plain: v, scoped: v, bin: v, shared: true });

/** Every file and link under node_modules and packages, to show that nothing there was written or removed. */
function snapshot(root: string): string[] {
  const walk = (rel: string): string[] => {
    const path = join(root, rel);
    const st = lstatSync(path);
    if (st.isSymbolicLink()) return [`${rel} -> ${readlinkSync(path)}`];
    if (!st.isDirectory()) return [`${rel} = ${readFileSync(path, "utf8")}`];
    return [`${rel}/`, ...readdirSync(path).sort().flatMap((n) => walk(join(rel, n)))];
  };
  return ["node_modules", "packages"].filter((d) => existsSync(join(root, d))).flatMap(walk);
}

/** A worktree at the first commit, prepared with the main checkout's node_modules, while trunk has moved on. */
function prepared(root: string, move: () => void) {
  const at = sh(root, "rev-parse", "HEAD");
  move();
  const copy = join(temp("copy"), "w");
  sh(root, "worktree", "add", "--quiet", "--detach", copy, at);
  const before = snapshot(root);
  expect(prepareWorktree(root, copy, { link: ["node_modules"] }).ok).toBe(true);
  return { copy, before };
}

const moveOn = (root: string) => () => {
  version(root, "main");
  commit(root, "main");
};

const kinds = [
  ["clone", {}],
  ["worktree", { cloneUnderMb: 0 }],
] as const;

describe("a working copy runs its own workspace packages NS-810", () => {
  test("a prepared worktree runs its own plain, scoped and bin packages and shares the dependencies", () => {
    const root = workspace("old");
    const { copy, before } = prepared(root, moveOn(root));
    expect(seen(root, copy)).toEqual(own("old"));
    expect(snapshot(root)).toEqual(before);
    expect(sh(copy, "status", "--porcelain")).toBe("");
  });

  test("a tool's cache in the dependencies is each working copy's own, with or without workspace packages in them (NS-1019)", () => {
    for (const plain of [false, true]) {
      const root = plain ? realpathSync(mkdtempSync(join(tmpdir(), "hs-own-cache-"))) : workspace("old");
      if (plain) {
        sh(root, "init", "-q", "-b", "main");
        write(root, ".gitignore", "node_modules\n");
        write(root, "node_modules/dep/index.js", "1\n");
        sh(root, "add", "-A");
        sh(root, "commit", "-qm", "one");
      }
      write(root, "node_modules/.cache/tool/built", "of main");
      const copy = join(mkdtempSync(join(tmpdir(), "hs-own-copy-")), "wt");
      sh(root, "worktree", "add", "-q", "--detach", copy, "HEAD");
      expect(prepareWorktree(root, copy, { link: ["node_modules"] }).ok).toBe(true);
      expect(readdirSync(join(copy, "node_modules/.cache"))).toEqual([]);
      write(copy, "node_modules/.cache/tool/built", "of the copy");
      expect(readFileSync(join(root, "node_modules/.cache/tool/built"), "utf8")).toBe("of main");
      // The dependencies themselves are still the main checkout's.
      if (plain) expect(realpathSync(join(copy, "node_modules/dep"))).toBe(join(root, "node_modules/dep"));
    }
  });

  test("removing a prepared worktree leaves the main checkout intact", () => {
    const root = workspace("old");
    const { copy, before } = prepared(root, moveOn(root));
    sh(root, "worktree", "remove", "--force", copy);
    expect(snapshot(root)).toEqual(before);
  });

  test.each(kinds)("a new %s lane runs its own workspace packages", async (kind, opts) => {
    const root = workspace();
    const before = snapshot(root);
    const lane = await newLane(root, "NS-1", opts);
    expect(lane.kind).toBe(kind);
    expect(sh(lane.path, "status", "--porcelain")).toBe("");
    version(lane.path, "lane");
    expect(seen(root, lane.path)).toEqual(own("lane"));
    expect(snapshot(root)).toEqual(before);
  });

  test.each(kinds)("dropping a %s lane leaves the main checkout intact", async (_kind, opts) => {
    const root = workspace();
    const before = snapshot(root);
    await newLane(root, "NS-1", opts);
    await removeLane(root, "NS-1", { force: true, deleteBranch: true });
    expect(snapshot(root)).toEqual(before);
  });

  test("a package the worktree's commit does not have is not taken from the main checkout", () => {
    const root = workspace();
    const { copy } = prepared(root, () => {
      write(root, "packages/later/package.json", manifest("later"));
      write(root, "packages/later/index.ts", `export const v = "main";\n`);
      commit(root, "later");
      link(root, "node_modules/later", "../packages/later");
    });
    write(copy, "later.ts", `console.log((await import("later")).v);\n`);
    const r = run(copy, "later.ts");
    expect(r.out).toBe("");
    expect(r.code).not.toBe(0);
  });

  test("a package's own node_modules comes with it, and its links to other packages stay in the worktree", () => {
    const root = workspace("old");
    write(root, "packages/kyr-lang/node_modules/inner/package.json", manifest("inner"));
    write(root, "packages/kyr-lang/node_modules/inner/index.ts", `export const inner = "installed";\n`);
    link(root, "packages/kyr-lang/node_modules/@scope/lib", "../../../lib");
    const { copy } = prepared(root, moveOn(root));
    write(copy, "packages/kyr-lang/index.ts", `export { inner } from "inner";\nexport { v } from "@scope/lib";\n`);
    write(copy, "nested.ts", `import { inner, v } from "kyr-lang";\nconsole.log(inner, v);\n`);
    expect(run(copy, "nested.ts").out).toBe("installed old");
  });

  test("with no workspace package the worktree's node_modules is one link", async () => {
    const root = bare();
    write(root, "a.txt", "a\n");
    commit(root, "a");
    dependency(root, "plain");
    dependency(root, "@scope/dep");
    // Links that stay inside node_modules, as bins and isolated installs make them.
    dependency(root, ".store/iso");
    link(root, "node_modules/iso", ".store/iso");
    link(root, "node_modules/.bin/dep", "../plain/index.ts");
    const { copy } = prepared(root, () => {});
    expect(lstatSync(join(copy, "node_modules")).isSymbolicLink()).toBe(true);
    const lane = await newLane(root, "NS-1");
    expect(lstatSync(join(lane.path, "node_modules")).isSymbolicLink()).toBe(true);
  });
});

describe("the landing gate judges the branch's own workspace packages NS-810", () => {
  async function landing(trunk: string, branch: string) {
    const root = workspace(trunk);
    const ctx: RunContext = {
      root,
      runner: "test",
      revision: "test",
      config: {
        support: { test: { command: `"${process.execPath}" --no-install gate.ts`, permissions: ["repository:read"] } },
        gate: { land: { requires: ["repo:test"] } },
        land: { link: ["node_modules"] },
      },
    };
    const lane = await newLane(root, "NS-1");
    version(lane.path, branch);
    commit(lane.path, `Set the workspace packages to ${branch}`);
    const before = snapshot(root).filter((l) => l.startsWith("node_modules"));
    const l = await land(ctx, ["NS-1"]);
    expect(snapshot(root).filter((s) => s.startsWith("node_modules"))).toEqual(before);
    return l;
  }

  test("a branch that breaks a workspace package is refused", async () => {
    expect((await landing("ok", "broken")).status).toBe("gate-failed");
  });

  test("a branch that repairs a package broken on trunk lands", async () => {
    expect((await landing("broken", "ok")).status).toBe("landed");
  });
});
