// NS-928: a .haystack of the wrong shape is explained by hs lint, and hs verify fails by that explanation, with no words of the engine's.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

function repo(more: string, sources = '["r.md"]') {
  const root = mkdtempSync(join(tmpdir(), "hs-shape-"));
  roots.push(root);
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ${sources}\n${more}`);
  writeFileSync(join(root, "r.md"), "| id | what | state | pri |\n|---|---|---|---|\n| T-1 | a thing | open | P2 |\n");
  writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n");
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  return (...args: string[]) => {
    const p = Bun.spawnSync([process.execPath, BIN, ...args], { cwd: root, env: { ...process.env, CI: "", HAYSTACK_TELEMETRY: "off" } });
    return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
  };
}

const ENGINE = /is not a function|is undefined|undefined is not|requires that input|must be a string|TypeError|\n\s+at \S+ \(/;

test("verify and lint name what is wrong with the shape, and no engine error shows", () => {
  for (const [more, says, sources] of [
    ['[pin.p]\ncomand = "false"\n', "pin p has no command"],
    ['[ratchet.r]\ncommand = 3\nbaseline = "r.json"\n', "ratchet r has a command that is neither"],
    ['[support.s]\ncomand = "true"\n', "support s has no command"],
    ['[boundary.a]\nforbid = ["x"]\n', "boundary a: modules must name its parts"],
    ['[boundary.a]\nmodules = { core = "src/**" }\nignore = "x"\n', "boundary a: ignore must be a list"],
    ['[gate.verify]\nrequires = "lint"\n', "gate verify requires nothing"],
    ['[gate.verify]\nrequire = ["lint"]\n', "gate verify requires nothing"],
    ["", "sources must be a list", '"r.md"'],
  ]) {
    const hs = repo(more!, sources);
    for (const cmd of [["verify"], ["lint"], ["check"]]) {
      const r = hs(...cmd);
      expect(r.out).toContain(says!);
      expect(r.out).not.toMatch(ENGINE);
      expect(r.code).toBe(1);
    }
  }
});

test("the same tables written rightly are judged as before", () => {
  const hs = repo('[pin.p]\ncommand = ["true"]\n[boundary.a]\nmodules = { core = ["src/**"] }\nallow = { core = [] }\nignore = ["x"]\n[gate.g]\nrequires = ["lint"]\n');
  for (const cmd of [["verify"], ["lint"], ["gate", "g"]]) expect(hs(...cmd).code).toBe(0);
});

test("a measure without a command is said to have none, and a name that is nothing is no answer", () => {
  const hs = repo('[measure.m]\nunit = "x"\n');
  const all = hs("measure");
  expect(all.out).toContain("no command in .haystack [measure.m]");
  expect(all.out).not.toMatch(ENGINE);
  expect(hs("measure", "zzqx", "--trend")).toMatchObject({ code: 2, out: expect.stringContaining("no ratchet or measure zzqx") });
  expect(hs("measure", "m", "--trend")).toMatchObject({ code: 0, out: expect.stringContaining("no readings for m yet") });
  expect(hs("proofs", "zzqx")).toMatchObject({ code: 2, out: expect.stringContaining("no file zzqx here") });
  expect(hs("proofs", "src/a.ts").code).toBe(0);
}, 60_000);
