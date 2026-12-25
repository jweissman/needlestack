// NS-927, by a second hand: a setting of .haystack that names nothing is never green, and the honest case beside it is not turned red.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HS = join(process.env.HS_LANE ?? join(import.meta.dir, "../../.."), "bin/haystack");
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

function repo(config: string, files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "hs-named-"));
  made.push(root);
  const all = { "register.md": "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| X-1 | a lamp | defect | open | P2 |\n", "src/a.ts": "export const a = 1;\n", ".haystack": config, ...files };
  for (const [path, text] of Object.entries(all)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "one"]]) Bun.spawnSync(["git", ...a], { cwd: root });
  return (...args: string[]) => {
    const p = Bun.spawnSync(["bun", HS, "--root", root, ...args], { cwd: root, stdin: "ignore", env: { ...process.env, CI: "" } });
    return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
  };
}
const REGISTER = '[register]\nsources = ["register.md"]\n';
const js = /undefined is not|Object\.entries|TypeError|\bat .*\.ts:\d+/;

const wrong: [string, string, Record<string, string>, RegExp][] = [
  ["a register source that is not there", '[register]\nsources = ["register.md", "registre.md"]\n', {}, /registre\.md/],
  ["a ratchet with a baseline that is not there", `${REGISTER}[ratchet.todos]\ncommand = "echo 3"\ncompare = "nonincreasing"\nbaseline = "ratchets/todso.json"\n`, {}, /todso\.json|todos/],
  ["a ratchet with no baseline at all", `${REGISTER}[ratchet.todos]\ncommand = "echo 3"\ncompare = "nonincreasing"\n`, {}, /todos/],
  ["a boundary whose modules match no file", `${REGISTER}[boundary.layers]\nmodules = { ui = ["scr/ui/**"], store = ["scr/store/**"] }\nforbid = { ui = ["store"] }\n`, {}, /layers/],
];
for (const [what, config, files, named] of wrong)
  test(`${what} is named, and verify is not green`, () => {
    const { code, out } = repo(config, files)("verify");
    expect({ code, out }).toMatchObject({ code: 1 });
    expect(out).toMatch(named);
    expect(out).not.toMatch(js);
  });

const honest: [string, string, Record<string, string>][] = [
  ["a register alone", REGISTER, {}],
  ["a glob of sources, of which one matches", '[register]\nsources = ["*.md"]\n', {}],
  ["a ratchet at its baseline", `${REGISTER}[ratchet.todos]\ncommand = "echo 3"\ncompare = "nonincreasing"\nbaseline = "b.json"\n`, { "b.json": '{"value": 3}' }],
  ["a boundary that holds", `${REGISTER}[boundary.layers]\nmodules = { ui = ["src/ui/**"], store = ["src/store/**"] }\nforbid = { ui = ["store"] }\n`, { "src/ui/a.ts": "export {};\n", "src/store/b.ts": 'import "../ui/a.ts";\n' }],
  ["a boundary that names parts and judges none", `${REGISTER}[boundary.parts]\nfiles = []\nmodules = { all = ["src/**"] }\n`, {}],
];
for (const [what, config, files] of honest)
  test(`${what} stays green`, () => {
    const { code, out } = repo(config, files)("verify");
    expect({ code, out }).toMatchObject({ code: 0 });
  });

test("a repository just after hs init verifies", () => {
  const hs = repo("");
  rmSync(join(made.at(-1)!, ".haystack"));
  expect(hs("init", "--apply").code).toBe(0);
  expect(hs("verify")).toMatchObject({ code: 0 });
});

test("a command that exits with a fault while it counts is still read, as tsc and linters are, and verify says so", () => {
  const { code, out } = repo(`${REGISTER}[ratchet.todos]\ncommand = "echo 3; exit 7"\nshell = true\ncompare = "nonincreasing"\nbaseline = "b.json"\n`, { "b.json": '{"value": 3}' })("verify");
  expect({ code, out }).toMatchObject({ code: 0 });
  expect(out).toMatch(/todos.*exited 7/);
});
