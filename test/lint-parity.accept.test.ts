// NS-619 acceptance (second agent): the front door's lint --json is the TypeScript hs's, byte for byte with its exit
// code, or a hand-over: never a different answer. Reproduced 2026-12-16 at 769ca03: hsr omitted epic-uncovered and
// pin-test-name. Each shape below triggers one lint rule that lives outside the register table itself.
// Reproduced also: mission lint (hsr omits lintMissions). NS-619 fixed them: plain tests now.
// Needs a built hsr at least as new as crates/ (as test/front-provider-scale.accept.test.ts); skipped without one.
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOME = join(import.meta.dir, "..");
const HSR = join(HOME, "target/release/hsr");
const HS = join(HOME, "bin/hs");
const MARK = "NS619_HANDED_OVER";

function newest(dir: string): number {
  if (!existsSync(dir)) return 0;
  return Math.max(0, ...readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? newest(join(dir, e.name)) : statSync(join(dir, e.name)).mtimeMs)));
}
const built = existsSync(HSR) && statSync(HSR).mtimeMs >= newest(join(HOME, "crates"));

const env = { ...process.env, HAYSTACK_TELEMETRY: "off", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const REGISTER = "| id | what | kind | state | pri |\n| --- | --- | --- | --- | --- |\n| X-1 | a defect | defect | open | P1 |\n| X-2 | a feature | feature | open | P2 |\n";

function repo(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-lintparity-")));
  for (const [p, s] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), s);
  }
  for (const args of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "fixture"]]) Bun.spawnSync(["git", ...args], { cwd: root, env });
  return root;
}

function compare(root: string) {
  const stub = join(root, "..", `${root.split("/").pop()}-fallback.sh`);
  writeFileSync(stub, `#!/bin/sh\necho ${MARK} >&2\nexec "${process.execPath}" "${HS}" "$@"\n`);
  chmodSync(stub, 0o755);
  const n = Bun.spawnSync([HSR, "lint", "--json"], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...env, HS_FALLBACK: stub } });
  const t = Bun.spawnSync([process.execPath, HS, "lint", "--json"], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env });
  return { handedOver: n.stderr.toString().includes(MARK), native: { code: n.exitCode, out: n.stdout.toString() }, ts: { code: t.exitCode, out: t.stdout.toString() } };
}

const SHAPES: Record<string, Record<string, string>> = {
  "an epic that leaves an item uncovered (epic-uncovered)": {
    ".haystack": '[register]\nsources = ["register.md"]\n[epic.defects]\nwhere = "kind = defect"\n',
    "register.md": REGISTER,
  },
  "a pin naming a test its file does not declare (pin-test-name)": {
    ".haystack": '[register]\nsources = ["register.md"]\n[atlas]\nsource = "atlas.md"\n',
    "register.md": REGISTER,
    "atlas.md": "# Atlas\n\n## Core\n- `core` Core\n  - pin: adds → src/add.test.ts › adds two numbers\n",
    "src/add.test.ts": 'import { test } from "bun:test";\ntest("adds", () => {});\n',
  },
  "a pin naming a test by its own name inside describe, and one by a part of it (NS-1115)": {
    ".haystack": '[register]\nsources = ["register.md"]\n[atlas]\nsource = "atlas.md"\n',
    "register.md": REGISTER,
    "atlas.md": "# Atlas\n\n## Core\n- `core` Core\n  - pin: adds → src/add.test.ts › two numbers\n  - pin: part → src/add.test.ts › numbers\n",
    "src/add.test.ts": 'import { describe, test } from "bun:test";\ndescribe("adds", () => {\n  test("two numbers", () => {});\n});\n',
  },
  "a mission register with a malformed row (mission lint)": {
    ".haystack": '[register]\nsources = ["register.md"]\n[missions]\nregister = "docs/missions.md"\ndir = "docs"\n',
    "register.md": REGISTER,
    "docs/missions.md": "| id | name | state | started | target | brief |\n| --- | --- | --- | --- | --- | --- |\n| bogus | Not An Animal | someday | 2026-12-10 | 2026-12-24 | docs/brief.md |\n",
    "docs/brief.md": '---\ngoal: "fixture"\n---\n',
  },
};

describe.skipIf(!built)("the front door's lint is hs's lint or a hand-over (NS-619)", () => {
  for (const [name, files] of Object.entries(SHAPES)) {
    test(name, () => {
      const r = compare(repo(files));
      if (r.handedOver) return;
      expect(r.native.out).toBe(r.ts.out);
      expect(r.native.code).toBe(r.ts.code);
    }, 30_000);
  }
});

// NS-1030: this went to the TypeScript hs for any repository with a provider, and only CI's timing of the front door said so.
test.skipIf(!built)("a provider's proof under the wrong group: the front door says the same itself, and hands nothing over", () => {
  const proof = (test: string, k: number) => ({ id: `P-${k}`, capability: k % 2 ? "bell" : "lamp", claim: `claim ${k}`, holds: true, proofs: [{ file: "a.test.ts", test }] });
  const names = ["a lamp is lit", "a lamp a lamp is lit", "is lit", "a bell › rings", "a gong rings twice", "nothing like it", "a lamp in a hall is dimmed", "in a hall is dimmed", "a gong is lit",
    // A name with %s is every test made from it (NS-1040).
    "a %s drum is hit", "a %s bell rings", "in a %s is dimmed"];
  const manifest = { schema: 1, items: [], pins: names.map(proof), capabilities: ["lamp", "bell"].map((id) => ({ id, title: id })) };
  const root = repo({
    ".haystack": '[register]\nsources = ["register.md"]\n[atlas]\nsource = "provider:own"\n[provider.own]\ncommand = "bun provider.ts"\ninputs = ["provider.ts"]\n',
    "register.md": REGISTER,
    "provider.ts": `const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();\nconsole.log(JSON.stringify({ revision, ...${JSON.stringify(manifest)} }));\n`,
    "a.test.ts": 'import { describe, test } from "bun:test";\ndescribe("a lamp", () => {\n  test("is lit", () => {});\n  describe("in a hall", () => { test("is dimmed", () => {}); });\n});\ndescribe("a bell", () => {\n  test("rings", () => {});\n  test("rings twice", () => {});\n  test("is lit", () => {});\n});\ndescribe.each(["red"])("a %s drum", () => { test("is hit", () => {}); });\n',
  });
  const v = Bun.spawnSync([process.execPath, HS, "verify"], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env });
  expect({ code: v.exitCode, said: v.exitCode ? v.stdout.toString() : "" }).toEqual({ code: 0, said: "" });
  const r = compare(root);
  expect(r.handedOver).toBe(false);
  expect(r.native.out).toBe(r.ts.out);
  const said = (JSON.parse(r.ts.out) as { warnings: { rule: string; message: string }[] }).warnings.filter((w) => w.rule === "pin-test-name").map((w) => w.message);
  expect(said.map((m) => /P-\d+/.exec(m)![0])).toEqual(["P-4", "P-8", "P-10", "P-1"]);
  expect(said).toContain('pin P-4: a.test.ts has no test "a gong rings twice"; it has "a bell rings twice"');
}, 60_000);
