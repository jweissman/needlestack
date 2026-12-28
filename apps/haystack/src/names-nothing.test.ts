// NS-927: a setting of .haystack that names nothing is never green: hs verify and hs lint say so by name. Beside each fault, the honest case stays green.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const REGISTER = "| id | what | state | pri |\n|---|---|---|---|\n| T-1 | a thing | open | P2 |\n";
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

/** A repository with a register and one source file, and `more` of .haystack after the register's sources. */
function repo(more = "", sources = '"docs/register.md"', files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "hs-nothing-"));
  roots.push(root);
  for (const [path, text] of Object.entries({ ".haystack": `[register]\nsources = [${sources}]\n${more}`, "docs/register.md": REGISTER, "src/a.ts": "export const a = 1;\n", ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  const hs = (...args: string[]) => {
    const p = Bun.spawnSync([process.execPath, BIN, ...args], { cwd: root, env: { ...process.env, CI: "", HAYSTACK_TELEMETRY: "off" } });
    return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
  };
  return hs;
}

const ratchet = (command: string, baseline = 'baseline = "ratchets/n.json"\n') => `[ratchet.n]\ncommand = "${command}"\nshell = true\n${baseline}`;

test("a ratchet with no baseline setting fails verify and lint by name", () => {
  const hs = repo(ratchet("echo 7", ""));
  for (const cmd of ["verify", "lint"]) {
    const r = hs(cmd);
    expect(r.code).toBe(1);
    expect(r.out).toContain('set baseline = "ratchets/n.json"');
  }
});

test("a baseline yet to be made passes and is said; a command that failed gives no first reading", () => {
  const fresh = repo(ratchet("echo 7"));
  const said = fresh("verify");
  expect(said.code).toBe(0);
  expect(said.out).toContain("ratchet n has no baseline yet");
  expect(fresh("ratchets", "--update").out).toContain("n: none → 7");
  expect(fresh("verify").code).toBe(0);

  // As grep -c with nothing found: exit 1 is an answer.
  expect(repo(ratchet("echo 0; exit 1"))("verify").code).toBe(0);

  const broken = repo(ratchet("echo 7; exit 3"));
  const r = broken("verify");
  expect(r.code).toBe(1);
  expect(r.out).toContain("the command exited 3 and there is no baseline yet");
  expect(broken("ratchets", "--update").out).toContain("n: no first baseline written");
});

test("a ratchet read from a task holds to the same rule: one that broke gives no first reading, one that says 0 or 1 does (NS-975)", () => {
  const from = (exit: number) => repo(`[support.t]\ncommand = "echo n=5; exit ${exit}"\nshell = true\n[ratchet.n]\nfrom = "repo:t"\npattern = "n=([0-9]+)"\nbaseline = "ratchets/n.json"\n`);
  const broken = from(7)("ratchets", "--update");
  expect(broken.out).toContain("n: no first baseline written: repo:t exited 7 and there is no baseline yet");
  // As a test runner that counts its failures.
  expect(from(1)("ratchets", "--update").out).toContain("n: none → 5");
});

test("a source that is not there fails beside one that is, and when a register has nearly its name", () => {
  for (const [sources, says] of [
    ['"docs/register.md", "docs/nope.md"', "sources names docs/nope.md, which is not there"],
    ['"docs/registr.md"', "did you mean docs/register.md?"],
    ['"docs/register.md", "isues/*.md"', "sources names isues/*.md, which matches no file"],
  ]) {
    const hs = repo("", sources);
    for (const cmd of ["verify", "lint"]) {
      const r = hs(cmd);
      expect(r.code).toBe(1);
      expect(r.out).toContain(says!);
    }
  }
});

test("a repository with no register yet, a kind's own file not yet written and a pattern that matches are not faults", () => {
  const beginning = repo("", '"BACKLOG.md"')("verify");
  expect(beginning.code).toBe(0);
  expect(beginning.out).toContain("BACKLOG.md: no register here yet");
  expect(repo('[register.homes]\ndefect = "docs/bugs.md"\n', '"docs/register.md", "docs/bugs.md"')("verify").code).toBe(0);
  expect(repo("", '"docs/*.md"')("verify").code).toBe(0);
});

test("a boundary's module or files list that matches no file fails verify, lint and boundaries by name", () => {
  for (const [more, says] of [
    ['[boundary.arch]\nmodules = { core = "src/cor/**" }\n', "module core matches no file (src/cor/**)"],
    ['[boundary.arch]\nmodules = { core = "src/**" }\nfiles = ["sr/**/*.ts"]\n', "files matches no file (sr/**/*.ts)"],
  ]) {
    const hs = repo(more);
    for (const cmd of ["verify", "lint", "boundaries"]) {
      const r = hs(cmd);
      expect(r.out).toContain(says!);
      expect(r.code).toBe(1);
    }
  }
});

test("a boundary that names parts and judges nothing, and one whose modules are there, stay green", () => {
  const hs = repo('[boundary.parts]\nmodules = { later = "nowhere/**" }\nfiles = []\n[boundary.arch]\nmodules = { core = "src/**", one = ["src/a.ts"] }\n');
  for (const cmd of ["verify", "lint", "boundaries"]) expect(hs(cmd).code).toBe(0);
});

const committed = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "hs-gone-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
  git("init", "-q");
  const hs = (...args: string[]) => {
    const p = Bun.spawnSync([process.execPath, BIN, ...args], { cwd: root, env: { ...process.env, CI: "", HAYSTACK_TELEMETRY: "off" } });
    return { code: p.exitCode, all: p.stdout.toString() + p.stderr.toString() };
  };
  const commit = () => void [git("add", "-A"), git("commit", "-qm", "x")];
  return { root, hs, commit };
};
const held = (command: string, baseline: string) => `[register]\nsources = ["r.md"]\n[ratchet.todo]\ncommand = "${command}"\nbaseline = "${baseline}"\n`;
const REG = "| id | what | state | pri |\n|---|---|---|---|\n| T-1 | a thing | open | P2 |\n";

test("a committed ratchet whose baseline is not there is unknown by name, and --update makes it", () => {
  const { hs, commit } = committed({ ".haystack": held("echo 3", "ratchets/todso.json"), "r.md": REG, "ratchets/todos.json": '{"value":3}\n' });
  const before = hs("verify");
  expect([before.code, before.all.includes("has no baseline yet")]).toEqual([0, true]);
  commit();
  const after = hs("verify");
  expect(after.code).toBe(1);
  expect(after.all).toContain("ratchets/todso.json is committed in .haystack and the file is not there");
  expect(after.all).toContain("did you mean ratchets/todos.json?");
  expect(after.all).toContain("hs ratchets todo --update");
  const linted = hs("lint");
  expect([linted.code, linted.all.includes("ratchets/todso.json is committed")]).toEqual([0, true]);
  expect(hs("ratchets", "--update").all).toContain("todo: none → 3");
  expect(hs("verify").code).toBe(0);
});

test("a command that exits above 1 beside a baseline is judged, and said; one that exits 1 is not remarked on", () => {
  for (const [exit, said] of [[7, true], [1, false]] as const) {
    const { hs, commit } = committed({ ".haystack": held(`echo 3; exit ${exit}`, "b.json"), "r.md": REG, "b.json": '{"value":3}\n' });
    commit();
    for (const args of [["verify"], ["ratchets"]]) {
      const r = hs(...args);
      expect([r.code, r.all.includes(`ratchet todo: its command exited ${exit}; its 3 was taken as the reading`)]).toEqual([0, said]);
    }
  }
});
