// NS-619 acceptance (second agent): the front door's lint --json is the TypeScript hs's, byte for byte with its exit
// code, or a hand-over: never a different answer. Reproduced 2026-12-16 at 769ca03: hsr omitted epic-uncovered and
// pin-test-name. Each shape below triggers one lint rule that lives outside the register table itself.
// Reproduced also: mission lint (hsr omits lintMissions). All three are test.failing until NS-619 lands.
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
  "a mission register with a malformed row (mission lint)": {
    ".haystack": '[register]\nsources = ["register.md"]\n[missions]\nregister = "docs/missions.md"\ndir = "docs"\n',
    "register.md": REGISTER,
    "docs/missions.md": "| id | name | state | started | target | brief |\n| --- | --- | --- | --- | --- | --- |\n| bogus | Not An Animal | someday | 2026-12-10 | 2026-12-24 | docs/brief.md |\n",
    "docs/brief.md": '---\ngoal: "fixture"\n---\n',
  },
};

describe.skipIf(!built)("the front door's lint is hs's lint or a hand-over (NS-619)", () => {
  for (const [name, files] of Object.entries(SHAPES)) {
    test.failing(name, () => {
      const r = compare(repo(files));
      if (r.handedOver) return;
      expect(r.native.out).toBe(r.ts.out);
      expect(r.native.code).toBe(r.ts.code);
    }, 30_000);
  }
});
