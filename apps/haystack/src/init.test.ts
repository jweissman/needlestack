import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { choose, discover, justRecipes, makeTargets, propose, rakeTasks, wireTasks, wiring, workflowRuns, wrapperCommands } from "./init.ts";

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
      expect(propose(await discover(root))).toContain("No package scripts, make, just or rake targets, task scripts or test files found");
    });
  });

  test("a support wrapper's commands are its case arms, without help and the catch-all", () => {
    const script = `#!/usr/bin/env bash\ncase "$1" in\n  test|t) bun test ;;\n  land)\n    git rebase ;;\n  "ship") x ;;\n  help|*) echo usage ;;\nesac\ncase "$x" in\n  inner) ;;\nesac\n`;
    expect(wrapperCommands(script)).toEqual(["test", "land", "ship", "inner"]);
  });

  test("a register anywhere, in its own words; a wrapper first; land through it", async () => {
    await repo(
      {
        "doc/bugs.md": "## 1. Parser\n\n| ID | What | Status |\n|---|---|---|\n| K-1 | a | open (2026-11-01) |\n| K-2 | b | fixed |\n| K-3 | c | zapped |\n",
        "doc/notes.md": "| id | thing |\n|---|---|\n| 1 | not a register: no status |\n",
        "script/support": "case $1 in\n  test) ;;\n  land) ;;\nesac\n",
        "package.json": JSON.stringify({ scripts: { check: "script/support test" } }),
        "test/perf-baseline.json": "{}",
      },
      async (root) => {
        Bun.spawnSync(["chmod", "+x", join(root, "script/support")]);
        const d = await discover(root);
        expect(d.registers).toEqual(["doc/bugs.md"]);
        expect(d.wrapper).toEqual({ path: "script/support", commands: ["test", "land"] });
        const text = propose(d);
        expect(text).toContain('states = { closed = ["fixed"] }\n# These words are not known yet; add each under the state it means: "zapped"');
        expect(text).toContain('command = "script/support land \\"$@\\""\npermissions = ["repository:write"]');
        expect(text).toContain('[land]\nsupport = "land"');
        expect(text).not.toContain("[support.check]");
        await Bun.write(join(root, ".haystack"), text);
        const config = await readHaystackConfig(root);
        expect(config.register?.states).toEqual({ closed: ["fixed"] });
        expect(config.land?.support).toBe("land");
      },
    );
  });

  test("one authority first: current registers chosen with reasons; history and generated files listed, not read", async () => {
    const table = (prefix: string, n: number, state: string) =>
      `| id | what | status |\n|---|---|---|\n${Array.from({ length: n }, (_, k) => `| ${prefix}-${k} | thing ${k} | ${state} |`).join("\n")}\n`;
    await repo(
      {
        "doc/bugs.md": table("B", 4, "open (2026-12-03): acceptance: a test names it"),
        "doc/record/2024-bugs.md": table("R", 9, "fixed: long ago"),
        "doc/projection.md": `<!-- generated by script/project; do not edit -->\n${table("P", 5, "open")}`,
        "a/tasks.md": table("T", 1, "open"),
        "b/tasks.md": table("U", 2, "open"),
        "c/tasks.md": table("V", 3, "open"),
        "node_modules/x/bugs.md": table("N", 1, "open"),
      },
      async (root) => {
        const d = await discover(root);
        expect(d.registers).toEqual(["doc/bugs.md", "c/tasks.md", "b/tasks.md"]);
        expect(d.candidates!.map((c) => [c.file, c.kind, c.chosen])).toEqual([
          ["doc/bugs.md", "current", true], ["c/tasks.md", "current", true], ["b/tasks.md", "current", true],
          ["a/tasks.md", "current", false], ["doc/record/2024-bugs.md", "history", false], ["doc/projection.md", "generated", false],
        ]);
        // A narrative cell is one word, "open", not a new state per row.
        expect(d.states).toEqual([{ word: "open", state: "open", count: 9 }]);
        const text = propose(d);
        expect(text).toContain("# reading doc/bugs.md: named like a register (4 rows, 4 open)");
        expect(text).toContain("#   doc/record/2024-bugs.md: history: its path says archive or record (9 rows, 0 open)");
        expect(text).toContain("#   doc/projection.md: generated: it says not to edit it (5 rows, 5 open)");
        // The person may name the authority.
        // In a git repository, git's own list: ignored files are never read.
        await Bun.write(join(root, ".gitignore"), "c/\n");
        Bun.spawnSync(["git", "init", "-q"], { cwd: root });
        expect((await discover(root)).registers).toEqual(["doc/bugs.md", "b/tasks.md", "a/tasks.md"]);
        expect(propose(choose(d, ["doc/record/2024-bugs.md"]))).toContain('# reading doc/record/2024-bugs.md: named with --register\n[register]\nsources = ["doc/record/2024-bugs.md"]');
      },
    );
  });

  test("Kyrie's first minute: a retired register, a prose doc named like one, and a design doc are not proposed (PR #2, item 2)", async () => {
    const table = (prefix: string, n: number, state: string) =>
      `| id | what | status |\n|---|---|---|\n${Array.from({ length: n }, (_, k) => `| ${prefix}-${k} | thing ${k} | ${state} |`).join("\n")}\n`;
    await repo(
      {
        "doc/open-register.md": table("K", 3, "open"),
        "doc/bugs.md": `# Bugs\n\nThis file no longer holds live rows; they moved to the open register.\n\n${table("B", 6, "open")}`,
        "doc/registers.md": "# Registers\n\nHow our registers work.\n\n| id | meaning |\n|---|---|\n| K | a Kyrie item |\n",
        "docs/design/features-v2.md": "# Features\n\n## Planning\n\n- `plan.read`\n- `plan.write`\n",
      },
      async (root) => {
        const d = await discover(root);
        expect(d.registers).toEqual(["doc/open-register.md"]);
        const why = Object.fromEntries(d.candidates!.map((c) => [c.file, c.why]));
        expect(why["doc/bugs.md"]).toStartWith('history: it says "no longer holds live rows"');
        expect(why["doc/registers.md"]).toStartWith("named like a register, but no row has a state");
        expect(d.atlas).toBeUndefined();
      },
    );
  });

  test("a repository's other doors: make, just and rake targets, and a script per task", async () => {
    expect(makeTargets(".PHONY: test\nCC := cc\ntest: build\n\tgo test ./...\nbuild:\n%.o: %.c\nlint :\n")).toEqual(["test", "build", "lint"]);
    expect(justRecipes("set shell := [\"bash\"]\nalias t := test\ntest *args:\n  cargo test\n@fmt:\n  cargo fmt\nversion := \"1\"\n")).toEqual(["test", "fmt"]);
    expect(rakeTasks("task :test do\nend\ntask default: :test\ntask \"db:seed\" do\nend\n")).toEqual(["test", "default", "db:seed"]);
    await repo(
      { Makefile: "test:\n\tgo test ./...\nrelease:\n\t./release.sh\n", "script/bootstrap": "#!/bin/sh\n", "bin/setup": "#!/bin/sh\n", "bin/rails": "#!/bin/sh\n" },
      async (root) => {
        for (const f of ["script/bootstrap", "bin/setup", "bin/rails"]) Bun.spawnSync(["chmod", "+x", join(root, f)]);
        const text = propose(await discover(root));
        expect(text).toContain('[support.test]\ndescription = "Makefile target \\"test\\""\ncommand = "make test"\npermissions = ["repository:read"]');
        expect(text).toContain('[support.release]\ndescription = "Makefile target \\"release\\""\ncommand = "make release"\npermissions = ["repository:write"]');
        expect(text).toContain('[support.bootstrap]\ndescription = "the script/bootstrap script"\ncommand = "script/bootstrap"');
        expect(text).toContain('[support.setup]\ndescription = "the bin/setup script"');
        // bin/rails is a tool, not a task.
        expect(text).not.toContain("bin/rails");
        await Bun.write(join(root, ".haystack"), text);
        expect(Object.keys((await readHaystackConfig(root)).support ?? {})).toEqual(["test", "release", "setup", "bootstrap"]);
      },
    );
  });
});

test("a Makefile or justfile is wired like package.json: a haystack target, first in the check target, and make runs it first (NS-291)", async () => {
  const make = "VERSION := 1.2\ncheck: lint\n\tgo vet ./...\n\nlint:\n\tgolangci-lint run\n\ntest:\n\tgo test ./...\n";
  const wired = wireTasks(make, "make")!;
  expect(wired.next).toContain("check: haystack lint\n\tgo vet ./...");
  expect(wired.next).toContain("VERSION := 1.2"); // an assignment is not a target
  expect(wired.next.endsWith(".PHONY: haystack\nhaystack:\n\ths verify\n")).toBe(true);
  expect(wired.says).toEqual(["add a haystack target that runs hs verify", 'put haystack first in "check": make check runs hs verify first']);
  expect(wireTasks(wired.next, "make")).toBeUndefined(); // once
  // just: recipes with parameters, the file's own indent, and test when there is no check.
  const just = "build target='debug':\n  cargo build\n\ntest filter='':\n  cargo test {{filter}}\n";
  const j = wireTasks(just, "just")!;
  expect(j.next).toContain("test filter='': haystack\n  cargo test");
  expect(j.next.endsWith("haystack:\n  hs verify\n")).toBe(true);

  // End to end: init proposes it, and make check then runs hs verify before anything else.
  const root = await mkdtemp(join(tmpdir(), "hs-make-"));
  try {
    await Bun.write(join(root, "Makefile"), "check:\n\t@echo CHECK\n");
    const w = await wiring(root, await discover(root));
    expect(w.tasks?.path).toBe("Makefile");
    await Bun.write(join(root, w.tasks!.path), w.tasks!.next);
    await Bun.write(join(root, "bin", "hs"), "#!/bin/sh\necho HS \"$@\"\n");
    Bun.spawnSync(["chmod", "+x", join(root, "bin", "hs")]);
    const r = Bun.spawnSync(["make", "-s", "check"], { cwd: root, env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` } });
    expect(r.stdout.toString().trim().split("\n")).toEqual(["HS verify", "CHECK"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
