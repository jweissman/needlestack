import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../protocol/src/index.ts";
import { discover, propose, workflowRuns } from "./init.ts";

const CI = `name: ci
on: [push]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: bun install
      - name: checks
        run: |
          bun run lint
          # comment
          bun test
      - run: "bun run build"
`;

async function repo(files: Record<string, string>, body: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "hs-init-"));
  try {
    for (const [path, text] of Object.entries(files)) await Bun.write(join(root, path), text);
    await body(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("hs init", () => {
  test("workflow run steps, single-line and block", () => {
    expect(workflowRuns(CI)).toEqual(["bun install", "bun run lint", "bun test", "bun run build"]);
  });

  test("discovers scripts, tests, CI and register; proposes a .haystack that parses", async () => {
    await repo(
      {
        "package.json": JSON.stringify({ scripts: { test: "bun test", "test:e2e": "bun test e2e", lint: "eslint .", postinstall: "x" } }),
        "bun.lock": "",
        "src/a.test.ts": "",
        "node_modules/dep/b.test.ts": "",
        ".github/workflows/ci.yml": CI,
        "docs/register.md": "| id | what |\n|---|---|\n",
      },
      async (root) => {
        const d = await discover(root);
        expect(d).toMatchObject({ manager: "bun", testFiles: 1, register: "docs/register.md" });
        expect(d.ci).toEqual([{ file: ".github/workflows/ci.yml", runs: ["bun install", "bun run lint", "bun test", "bun run build"] }]);
        const text = propose(d);
        expect(text).toContain("#   bun run lint");
        await Bun.write(join(root, ".haystack"), text);
        const config = await readHaystackConfig(root);
        expect(config.register?.sources).toEqual(["docs/register.md"]);
        expect(Object.keys(config.support ?? {})).toEqual(["test", "test-e2e", "lint"]);
        expect(config.support?.["test-e2e"]?.command).toBe("bun run test:e2e");
      },
    );
  });

  test("test files without a test script become bun test; empty repo gets a hint", async () => {
    await repo({ "bun.lock": "", "x.test.ts": "" }, async (root) => {
      expect(propose(await discover(root))).toContain('[support.test]\ndescription = "Run the 1 test files with bun test"\ncommand = "bun test"');
    });
    await repo({}, async (root) => {
      expect(propose(await discover(root))).toContain("No package scripts or test files found");
    });
  });
});
