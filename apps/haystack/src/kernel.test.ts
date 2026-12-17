// NS-339: the kernel contract. Any implementation (this one, hsr) must pass these over the same repositories.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { synthetic } from "../../../scripts/scale.ts";

const root = synthetic(300, 3);
afterAll(() => rmSync(root, { recursive: true, force: true }));
const CLI = join(import.meta.dir, "cli.ts");

/** Sends requests to `hs kernel` over stdio; returns the responses in order. */
async function ask(...reqs: unknown[]): Promise<any[]> {
  const p = Bun.spawn([process.execPath, CLI, "--root", root, "kernel"], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
  p.stdin.write(reqs.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n");
  p.stdin.end();
  const out = await new Response(p.stdout).text();
  await p.exited;
  return out.trim().split("\n").map((l) => JSON.parse(l));
}

test("the wire: one answer per line, in order, ids echoed; errors are codes, never crashes (NS-339)", async () => {
  const [hello, unknown, bad, missing, notJson, badArgs] = await ask(
    { id: "a", op: "hello" },
    { id: 2, op: "nope" },
    { id: 3, op: "items", args: { limit: -1 } },
    { id: 4, op: "item", args: { id: "S-99999" } },
    "{not json",
    { id: 6, op: "items", args: [] },
  );
  expect(hello).toMatchObject({ id: "a", ok: true, result: { protocol: 1, ops: ["hello", "summary", "items", "item", "atlas", "pins", "providers", "verify", "config", "sprint", "notes", "readings", "mission"] } });
  expect(hello.snapshot).toMatch(/^[0-9a-f]{7}(\+dirty)?:[0-9a-f]{12}$/);
  expect(unknown).toMatchObject({ id: 2, ok: false, error: { code: "unknown_op" } });
  expect(bad).toMatchObject({ id: 3, ok: false, error: { code: "bad_request" } });
  expect(missing).toMatchObject({ id: 4, ok: false, error: { code: "not_found", message: "no item S-99999" } });
  expect(notJson).toMatchObject({ id: null, ok: false, error: { code: "bad_request" } });
  expect(badArgs).toMatchObject({ id: 6, ok: false, error: { code: "bad_request" } });
});

test("answers are bounded and items are sent once: filters, pages, ids everywhere else (NS-339)", async () => {
  const [summary, page, page2, big, item, atlas0, atlas1, inits] = await ask(
    { id: 1, op: "summary" },
    { id: 2, op: "items", args: { state: "open", limit: 10 } },
    { id: 3, op: "items", args: { state: "open", limit: 10, offset: 10 } },
    { id: 4, op: "items", args: { limit: 100000 } },
    { id: 5, op: "item", args: { id: "S-28" } },
    { id: 6, op: "atlas", args: { depth: 0 } },
    { id: 7, op: "atlas", args: { depth: 2 } },
    { id: 8, op: "items", args: { state: "open", kind: "initiative" } },
  );
  expect(summary.result.items).toBe(300);
  expect(page.result.items).toHaveLength(10);
  // items lists every row, initiatives too; summary counts work items.
  expect(page.result.total).toBe(summary.result.by_state.open + inits.result.total);
  expect(page2.result.items[0].id).not.toBe(page.result.items[0].id);
  expect(big.result.items).toHaveLength(300 + summary.result.initiatives); // capped at 500, here every row
  expect(item.result).toMatchObject({ id: "S-28", source: "docs/register.md", needs: ["S-15"] });
  expect(Object.keys(atlas0.result.nodes[0])).toEqual(["path", "title", "rollup", "children"]);
  expect(atlas0.result.totals.items).toBe(300);
  // Items appear in the atlas only as ids.
  const text = JSON.stringify(atlas1.result);
  expect(text).not.toContain('"what"');
  expect(atlas1.result.nodes[0].children[0].capabilities[0].items.every((x: unknown) => typeof x === "string")).toBe(true);
});

test("the kernel agrees with the porcelain: the same counts as hs stats and hs atlas (NS-339)", async () => {
  const hs = (...a: string[]) => JSON.parse(Bun.spawnSync([process.execPath, CLI, "--root", root, ...a], { cwd: root, stdout: "pipe", stderr: "ignore" }).stdout.toString());
  const [summary, atlas] = await ask({ id: 1, op: "summary" }, { id: 2, op: "atlas", args: { depth: 0 } });
  expect(summary.result.items).toBe(hs("stats", "--json").register.total);
  expect(atlas.result.totals).toEqual(hs("atlas", "--json").totals);
});

test("the snapshot stays warm until what it read changes; verify is pure and leaves no state (NS-339)", async () => {
  const reg = join(root, "docs/register.md");
  const before = readFileSync(reg, "utf8");
  rmSync(join(root, ".git", "haystack"), { recursive: true, force: true }); // porcelain run by earlier tests may keep a cache; the kernel must add none
  const p = Bun.spawn([process.execPath, CLI, "--root", root, "kernel"], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const reader = p.stdout.getReader();
  let buf = "";
  const next = async () => {
    while (!buf.includes("\n")) buf += new TextDecoder().decode((await reader.read()).value);
    const [line, ...rest] = buf.split("\n");
    buf = rest.join("\n");
    return JSON.parse(line!);
  };
  const send = (r: unknown) => p.stdin.write(`${JSON.stringify(r)}\n`);
  send({ id: 1, op: "summary" });
  const a = await next();
  send({ id: 2, op: "summary" });
  const b = await next();
  expect(b.snapshot).toBe(a.snapshot);
  writeFileSync(reg, before.replace("| S-1 |", "| S-1 |").trimEnd() + "\n| S-9001 | one more | requirement | open | P2 | c1 | I-1 |  | agent |\n");
  send({ id: 3, op: "summary" });
  const c = await next();
  expect(c.snapshot).not.toBe(a.snapshot);
  expect(c.result.items).toBe(a.result.items + 1);
  writeFileSync(reg, before);
  send({ id: 4, op: "verify" });
  const v = await next();
  expect(v.result.outcome).toBe("holds");
  expect(v.result.verdicts.map((x: { rule: string }) => x.rule)).toContain("pins");
  expect(v.result).not.toHaveProperty("observations");
  expect(existsSync(join(root, ".git", "haystack"))).toBe(false);
  p.stdin.end();
  await p.exited;
});

test("a warm kernel starts no process to answer: git is asked again only when HEAD, refs or the index move (NS-339)", async () => {
  const { mkdtempSync, chmodSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const bin = mkdtempSync(join(tmpdir(), "hs-kernel-git-"));
  const log = join(bin, "calls.log");
  const real = Bun.which("git")!;
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$*" >> "${log}"\nexec "${real}" "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").length : 0);
  const p = Bun.spawn([process.execPath, CLI, "--root", root, "kernel"], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  const reader = p.stdout.getReader();
  let buf = "";
  const ask = async (r: unknown) => {
    p.stdin.write(`${JSON.stringify(r)}\n`);
    while (!buf.includes("\n")) buf += new TextDecoder().decode((await reader.read()).value);
    const [line, ...rest] = buf.split("\n");
    buf = rest.join("\n");
    return JSON.parse(line!);
  };
  await ask({ id: 0, op: "summary" });
  const after = calls();
  for (let k = 1; k <= 20; k++) expect((await ask({ id: k, op: "item", args: { id: `S-${k}` } })).ok).toBe(true);
  await ask({ id: 21, op: "atlas", args: { depth: 0 } });
  expect(calls()).toBe(after);
  p.stdin.end();
  await p.exited;
  rmSync(bin, { recursive: true, force: true });
});

test("the kernel serves what the porcelain read beside it: settings, the sprint, notes, readings, nominations (NS-341)", async () => {
  writeFileSync(join(root, "docs/notes.md"), "# Notes\n\n- 2026-12-01T10:00:00Z ann: the board is slow\n- 2026-12-02T10:00:00Z bob: lint is noisy → S-3\n");
  const [sections, ratchets, missing, sprint, notes, all, readings, badKind] = await ask(
    { id: 1, op: "config" },
    { id: 2, op: "config", args: { section: "register" } },
    { id: 3, op: "config", args: { section: "nope" } },
    { id: 4, op: "sprint" },
    { id: 5, op: "notes" },
    { id: 6, op: "notes", args: { all: true } },
    { id: 7, op: "readings" },
    { id: 8, op: "readings", args: { kind: "gauge" } },
  );
  expect(sections.result.sections).toContain("register");
  expect(ratchets.result).toMatchObject({ section: "register" });
  expect(missing).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(sprint.result).toEqual({ sprint: null });
  expect(notes.result).toMatchObject({ total: 1, untriaged: 1, notes: [{ author: "ann", text: "the board is slow" }] });
  expect(all.result.total).toBe(2);
  expect(readings.result).toEqual({ latest: [] });
  expect(badKind).toMatchObject({ ok: false, error: { code: "bad_request" } });
});

test("a read never starts a provider: with no kept result, the kernel says so (NS-343)", async () => {
  const repo = synthetic(20, 1);
  try {
    const ran = join(repo, "provider-ran");
    writeFileSync(join(repo, ".haystack"), `${readFileSync(join(repo, ".haystack"), "utf8")}\n[provider.spy]\ncommand = "touch provider-ran && echo '{}'"\ninputs = ["docs/**"]\n`);
    const p = Bun.spawn([process.execPath, CLI, "--root", repo, "kernel"], { cwd: repo, stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { ...process.env, HAYSTACK_TELEMETRY: undefined } });
    p.stdin.write(['{"id":1,"op":"summary"}', '{"id":2,"op":"providers"}', '{"id":3,"op":"atlas","args":{"depth":0}}'].join("\n") + "\n");
    p.stdin.end();
    const [summary, providers] = (await new Response(p.stdout).text()).trim().split("\n").map((l) => JSON.parse(l));
    await p.exited;
    expect(existsSync(ran)).toBe(false);
    expect(summary.result.providers).toEqual([{ name: "spy", faults: 1 }]);
    expect(providers.result[0].faults).toEqual(["provider spy: no accepted result for current inputs"]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

// NS-643: a new file matching a source glob changes what a warm kernel answers.
const row = (id: string) => `| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| ${id} | one | feature | open | P2 |\n`;
async function warmSession(dir: string, steps: (() => void)[]): Promise<number[]> {
  const p = Bun.spawn([process.execPath, CLI, "--root", dir, "kernel"], { cwd: dir, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const reader = p.stdout.getReader();
  let buf = "";
  const total = async () => {
    p.stdin.write('{"op":"items"}\n');
    while (!buf.includes("\n")) buf += new TextDecoder().decode((await reader.read()).value);
    const [line, ...rest] = buf.split("\n");
    buf = rest.join("\n");
    return JSON.parse(line!).result.total as number;
  };
  const seen = [await total()];
  for (const step of steps) {
    step();
    seen.push(await total());
  }
  p.stdin.end();
  await p.exited;
  return seen;
}
const sh = (dir: string, ...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@e.test", ...a], { cwd: dir, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
function repo(sources: string) {
  const dir = mkdtempSync(join(tmpdir(), "ns643-"));
  sh(dir, "init", "-q");
  mkdirSync(join(dir, "rows"));
  writeFileSync(join(dir, ".haystack"), `[register]\nsources=[${sources}]\n`);
  writeFileSync(join(dir, "rows/a.md"), row("X-1"));
  sh(dir, "add", ".");
  sh(dir, "commit", "-qm", "f");
  return dir;
}

test("a warm kernel sees a file created, renamed or deleted under a source glob (NS-643)", async () => {
  const dir = repo('"rows/*.md"');
  try {
    const at = (f: string) => join(dir, "rows", f);
    expect(await warmSession(dir, [() => writeFileSync(at("b.md"), row("X-2")), () => renameSync(at("b.md"), at("c.md")), () => renameSync(at("c.md"), at("c.txt")), () => rmSync(at("a.md"))])).toEqual([1, 2, 2, 1, 0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a warm kernel sees a file appear in a directory that did not exist, and in a nested one (NS-643)", async () => {
  const dir = repo('"later/*.md", "rows/**/*.md"');
  try {
    expect(await warmSession(dir, [() => (mkdirSync(join(dir, "later")), writeFileSync(join(dir, "later/n.md"), row("X-3"))), () => (mkdirSync(join(dir, "rows/deep")), writeFileSync(join(dir, "rows/deep/m.md"), row("X-4")))])).toEqual([1, 2, 3]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a warm kernel in a linked worktree sees a new file there (NS-643)", async () => {
  const main = repo('"rows/*.md"');
  const dir = `${main}-wt`;
  try {
    sh(main, "worktree", "add", "-q", dir);
    expect(await warmSession(dir, [() => writeFileSync(join(dir, "rows/b.md"), row("X-2"))])).toEqual([1, 2]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(main, { recursive: true, force: true });
  }
});
