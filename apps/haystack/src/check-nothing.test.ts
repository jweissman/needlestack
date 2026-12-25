// NS-929: hs check over no promise, no number, no boundary and no check task says that nothing was checked, and is no pass.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

function repo(more = "", files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "hs-empty-"));
  roots.push(root);
  const all = { ".haystack": `[register]\nsources = ["r.md"]\n${more}`, "r.md": "| id | what | state | pri |\n|---|---|---|---|\n| T-1 | a thing | open | P2 |\n", ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  return (...args: string[]) => {
    const p = Bun.spawnSync([process.execPath, BIN, ...args], { cwd: root, env: { ...process.env, CI: "", HAYSTACK_TELEMETRY: "off" } });
    return { code: p.exitCode, out: p.stdout.toString(), all: p.stdout.toString() + p.stderr.toString() };
  };
}

test("with nothing to check, hs check says so, names what would give it something, and does not pass", () => {
  const hs = repo('[support.test]\ncommand = "false"\n');
  for (const args of [["check"], ["check", "--changed"], ["check", "--within", "60"]]) {
    const r = hs(...args);
    expect(r.code).toBe(1);
    expect(r.out).toContain("was checked, so nothing passed");
    expect(r.out).toContain("a pin in the feature map");
  }
  const said = JSON.parse(hs("check", "--json").out);
  expect([said.holds, said.hs.verdict, said.nothing.length]).toEqual([false, "unknown", 3]);
});

test("a check task, a number with its baseline or a pin in .haystack is something to check", () => {
  for (const [more, files] of [
    ['[support.check]\ncommand = "true"\npermissions = ["repository:read"]\n', {}],
    ['[ratchet.n]\ncommand = "echo 1"\nbaseline = "n.json"\n', { "n.json": '{"value": 1}' }],
    ['[pin.p]\ncommand = "true"\n', {}],
  ] as [string, Record<string, string>][]) {
    const r = repo(more, files)("check");
    expect(r.all).not.toContain("nothing passed");
    expect(r.code).toBe(0);
  }
  // A number that has nothing to be held against yet is not one.
  expect(repo('[ratchet.n]\ncommand = "echo 1"\nbaseline = "n.json"\n')("check").code).toBe(1);
});

test("a change that reaches no promise, where there are promises, is no fault", () => {
  const hs = repo('[atlas]\nsource = "atlas.md"\n', {
    "atlas.md": "## I. Room\n\n- `lamp` Lamp\n  - pin: it lights → a.test.ts › it lights\n",
    "a.test.ts": 'import { expect, test } from "bun:test";\ntest("it lights", () => expect(1).toBe(1));\n',
  });
  expect(hs("check").code).toBe(0);
  expect(hs("check", "--changed").all).not.toContain("nothing passed");
});
