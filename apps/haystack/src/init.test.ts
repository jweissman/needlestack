import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { choose, discover, justRecipes, makeTargets, propose, rakeTasks, supportPlan, wireTasks, wiring, workflowRuns, wrapperCommands } from "./init.ts";
import "./commands/index.ts"; // sets the built-in names init avoids (NS-328), the same whichever file runs first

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
        expect(Object.keys(config.support ?? {})).toEqual(["test", "lint-script"]); // lint is a built-in, so NAME-script (NS-328); test:e2e is found, not proposed (NS-373)
        expect(config.support?.["test-e2e"]).toBeUndefined();
      },
    );
  });

  test("NS-603: no lockfile, a bun script means bun; a lockfile or plain scripts keep their runner", async () => {
    await repo({ "package.json": JSON.stringify({ scripts: { test: "bun test" } }) }, async (root) => {
      const d = await discover(root);
      expect(d.manager).toBe("bun");
      expect(propose(d)).toContain('command = "bun run test"');
    });
    await repo({ "package.json": JSON.stringify({ scripts: { test: "jest" } }) }, async (root) => expect((await discover(root)).manager).toBe("npm"));
    await repo({ "package.json": JSON.stringify({ scripts: { test: "bun test" } }), "pnpm-lock.yaml": "" }, async (root) => expect((await discover(root)).manager).toBe("pnpm"));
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
        expect(text).toContain('command = "script/support land \\"$@\\""\nshell = true\npermissions = ["repository:write"]');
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
        const d = await discover(root);
        // Shortlisted by default: only test is a gate's; the rest are found, not proposed (NS-373).
        const short = propose(d);
        expect(short).toContain("[support.test]");
        expect(short).not.toContain("[support.release-script]");
        expect(short).toContain("# Also found, not proposed (3): release-script, setup, bootstrap");
        const text = propose(d, true); // --all-support keeps every door
        expect(text).toContain('[support.test]\ndescription = "Makefile target \\"test\\""\ncommand = "make test"\npermissions = ["repository:read"]');
        expect(text).toContain('[support.release-script]\ndescription = "Makefile target \\"release\\""\ncommand = "make release"\npermissions = ["repository:write"]');
        expect(text).toContain('[support.bootstrap]\ndescription = "the script/bootstrap script"\ncommand = "script/bootstrap"');
        expect(text).toContain('[support.setup]\ndescription = "the bin/setup script"');
        // bin/rails is a tool, not a task.
        expect(text).not.toContain("bin/rails");
        await Bun.write(join(root, ".haystack"), text);
        expect(Object.keys((await readHaystackConfig(root)).support ?? {})).toEqual(["test", "release-script", "setup", "bootstrap"]);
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
    const w = await wiring(root, await discover(root), { wireTest: true });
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

// NS-373: the issue #7 arm list and a crowded package.json: a gate's tasks and the landing procedure are proposed, with a why;
// the rest are found, not proposed, until --all-support.
test("init proposes a curated support shortlist and lists the rest as found, not proposed (NS-373)", async () => {
  const arms = ["worktree", "heavy", "gate", "stack", "queue", "queue-add", "rebase", "finish", "guard", "cache-seed", "health", "stats", "status", "red", "land"];
  const wrapper = `#!/usr/bin/env bash\ncase "$1" in\n${arms.map((a) => `  ${a}) echo ${a} ;;`).join("\n")}\nesac\n`;
  const scripts = { test: "bun test", "test:watch": "bun test --watch", "test:e2e": "bun test e2e", typecheck: "tsc --noEmit", lint: "eslint .", "lint:fix": "eslint . --fix", format: "prettier --write .", dev: "bun --hot x.ts", start: "bun x.ts", build: "bun build x.ts", postinstall: "x" };
  await repo({ "script/support": wrapper, "package.json": JSON.stringify({ scripts }), "bun.lock": "" }, async (root) => {
    Bun.spawnSync(["chmod", "+x", join(root, "script/support")]);
    const d = await discover(root);
    const { proposed, found } = supportPlan(d);
    expect(proposed.map((p) => p.name)).toEqual(["test", "typecheck", "lint-script", "land"]); // role order
    expect(proposed.every((p) => p.why.length > 0)).toBe(true);
    expect(proposed.find((p) => p.name === "land")!.why).toContain("landing procedure");
    expect(proposed.find((p) => p.name === "test")!.why).toContain("gate");
    // test, not test:watch or test:e2e; lint, not lint:fix; format, dev and start are never a gate's.
    for (const n of ["test-watch", "test-e2e", "lint-fix", "format", "dev", "start", "finish", "queue", "queue-add", "gate-script", "red", "build"]) expect(found.map((f) => f.name)).toContain(n);
    expect(proposed.length + found.length).toBe(arms.length + Object.keys(scripts).length - 1); // postinstall is a lifecycle hook

    const text = propose(d);
    expect(text).toContain("# why proposed: your landing procedure");
    expect(text).toContain("[land]\nsupport = \"land\"");
    expect(text).toMatch(/# Also found, not proposed \(\d+\): .*finish.*\n#   add one by hand/);
    expect(text).not.toContain("[support.finish]");
    await Bun.write(join(root, ".haystack"), text);
    expect(Object.keys((await readHaystackConfig(root)).support ?? {})).toEqual(["land", "test", "typecheck", "lint-script"]);

    // --all-support: today's behavior, every task, nothing held back.
    const all = propose(d, true);
    expect(supportPlan(d, true).found).toEqual([]);
    for (const n of ["finish", "queue-add", "test-watch", "dev", "build"]) expect(all).toContain(`[support.${n}]`);
    expect(all).not.toContain("not proposed");
    // Permissions stay conservative: nothing about a task's text changes with the shortlist.
    expect(all).toContain('[support.finish]\ndescription = "script/support finish"\ncommand = "script/support finish \\"$@\\""\nshell = true\npermissions = ["unknown"]');
  });
});

test("the shortlist takes one task per role, deterministically: a bare make test, the repository's own verify, and a synthesized bun test", async () => {
  await repo({ "package.json": JSON.stringify({ scripts: { "test:unit": "x", "test:ci": "y", "check:types": "tsc", verify: "z", ci: "w", merge: "m", clean: "rm -rf d" } }) }, async (root) => {
    const { proposed } = supportPlan(await discover(root));
    expect(proposed.map((p) => p.name)).toEqual(["test-ci", "check-types", "verify-script", "merge"]);
  });
  await repo({ "x.test.ts": "", "bun.lock": "" }, async (root) => {
    expect(supportPlan(await discover(root)).proposed.map((p) => p.name)).toEqual(["test"]);
  });
});

test("init does not propose a script name the repository already has; it says nothing when the script already runs hs verify (R2 provider)", async () => {
  const root = await mkdtemp(join(tmpdir(), "hs-wire-"));
  try {
    await Bun.write(join(root, "package.json"), JSON.stringify({ scripts: { haystack: "bun scripts/native-gate.ts", test: "bun test" } }));
    const w = await wiring(root, await discover(root));
    expect(w.packageJson?.says).toContain('add "hs:verify": "hs verify"');
    expect(w.packageJson?.says.join("\n")).not.toContain('add "haystack"');
    const next = JSON.parse(w.packageJson!.next);
    expect(next.scripts.haystack).toBe("bun scripts/native-gate.ts");
    expect(next.scripts["hs:verify"]).toBe("hs verify");

    await Bun.write(join(root, "package.json"), JSON.stringify({ scripts: { haystack: "hs verify", test: "bun test" } }));
    expect((await wiring(root, await discover(root))).packageJson).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("run a second time, init does not take its own script for a control plane of the repository's", async () => {
  await repo({ "package.json": JSON.stringify({ scripts: { test: "bun test", haystack: "hs verify" } }), "bun.lock": "", "x.test.ts": "" }, async (root) => {
    expect((await discover(root)).controlPlane).toBeUndefined();
  });
  // A script of that name which runs something of the repository's own still is one.
  await repo({ "package.json": JSON.stringify({ scripts: { haystack: "bun scripts/haystack.ts verify" } }), "scripts/haystack.ts": "" }, async (root) => {
    expect((await discover(root)).controlPlane).toBeDefined();
  });
});

/** `hs init` as a person types it, in a folder. */
const typed = (root: string, ...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, "init", ...args], { cwd: root });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const PY = 'import unittest\nimport shop\n\nclass T(unittest.TestCase):\n    def test_one(self):\n        self.assertEqual(shop.ONE, 1)\n';
const testCommand = async (root: string) => supportPlan(await discover(root)).tasks.find(([n]) => n === "test")?.[2];

test("Python tests with no other command: unittest, in the form that finds them, and it joins the landing gate (NS-1111)", async () => {
  const forms: [Record<string, string>, string, number][] = [
    [{ "tests/test_a.py": PY }, "python3 -m unittest discover -s tests", 1],
    [{ "tests/__init__.py": "", "tests/test_a.py": PY }, "python3 -m unittest discover", 1],
    [{ "test_a.py": PY }, "python3 -m unittest discover", 1],
    [{ "tests/a_test.py": PY }, 'python3 -m unittest discover -s tests -p "*_test.py"', 1],
    [{ "test_root.py": PY, "tests/unit/test_a.py": PY }, "python3 -m unittest discover && python3 -m unittest discover -s tests/unit", 2],
  ];
  for (const [files, command, suites] of forms)
    await repo({ "shop.py": "ONE = 1\n", ...files }, async (root) => {
      expect(await testCommand(root)).toBe(command);
      const text = propose(await discover(root));
      expect(text).toContain('[gate.land]\nrequires = ["lint", "pins", "ratchets", "boundaries", "repo:test"]');
      expect(text).toContain('permissions = ["repository:read"]');
      // It finds them, run from the root, with a module at the root imported.
      if (!Bun.which("python3")) return;
      const r = Bun.spawnSync(["sh", "-c", command], { cwd: root });
      expect([r.exitCode, r.stderr.toString().match(/^Ran 1 test/gm)?.length]).toEqual([0, suites]);
    });
});

test("pytest is proposed only where the repository says it uses it (NS-1111)", async () => {
  const plain = "def test_one():\n    assert True\n";
  const says: Record<string, string>[] = [
    { "pytest.ini": "[pytest]\n" },
    { "tests/conftest.py": "" },
    { "pyproject.toml": "[tool.pytest.ini_options]\n" },
    { "requirements-dev.txt": "pytest>=8\n" },
    { "tox.ini": "[testenv]\ndeps = pytest\n" },
    { "tests/test_b.py": "import pytest\n" },
  ];
  for (const s of says) await repo({ "tests/test_a.py": plain, ...s }, async (root) => expect(await testCommand(root)).toBe("python3 -m pytest"));
  // A command of the repository's own comes first.
  await repo({ "tests/test_a.py": PY, "package.json": JSON.stringify({ scripts: { test: "jest" } }) }, async (root) => expect(await testCommand(root)).toBe("npm test"));
});

test("test files that no known command runs are said, with what to write (NS-1111)", async () => {
  // Plain functions and nothing that says pytest: unittest would run none of them.
  for (const file of ["tests/test_a.py", "test/shop_test.rb", "shop_test.go"])
    await repo({ [file]: "def test_one():\n    assert True\n" }, async (root) => {
      expect(await testCommand(root)).toBeUndefined();
      const said = /^  tests +1 test file, and no command known that runs it: nothing will run it\. Write \[support\.test\] with command = "…" in \.haystack$/m;
      expect(typed(root).out).toMatch(said);
      expect(typed(root, "--apply").out).toContain("nothing will run it");
    });
}, 30_000);

test("a Makefile or justfile is changed only with --wire-test; without it the change is proposed (NS-1116)", async () => {
  for (const [name, text] of [["Makefile", "test:\n\t@echo T\n"], ["justfile", "test:\n  echo T\n"]] as const)
    await repo({ [name]: text }, async (root) => {
      const w = await wiring(root, await discover(root));
      expect(w.tasks).toBeUndefined();
      expect(w.proposed?.join("\n")).toContain(`${name}: add a haystack`);
      const r = typed(root, "--apply");
      expect(r.out).toContain("proposed, not written");
      expect(await Bun.file(join(root, name)).text()).toBe(text);
      expect((await wiring(root, await discover(root), { wireTest: true })).tasks?.path).toBe(name);
    });
}, 30_000);

test("the workflow runs on pushes to the trunk, by the repository's own name for it, and comments on pull requests only (NS-1117)", async () => {
  for (const trunk of ["main", "master"])
    await repo({}, async (root) => {
      Bun.spawnSync(["git", "init", "-q", "-b", trunk], { cwd: root });
      const yml = (await wiring(root, await discover(root))).workflow!.text;
      expect(yml).toContain(`on:\n  push:\n    branches: [${trunk}]\n  pull_request:\n`);
      expect(yml.match(/if: always\(\) && github\.event_name == 'pull_request'/g)).toHaveLength(2);
      expect(typed(root).out).toContain(`on each pull request and push to ${trunk}`);
    });
}, 30_000);

test("a list whose ids are in a column by another name is named as not read, and --register refuses it (NS-1119)", async () => {
  const table = "# Backlog\n\n| Key | Title | Status | Severity |\n|---|---|---|---|\n| PT-1 | a | open | high |\n";
  const words = 'docs/backlog.md: its table has a status and no ID column. Rename "Key" to ID and hs init reads it';
  await repo({ "docs/backlog.md": table, "docs/settings.md": table }, async (root) => {
    const out = typed(root).out;
    expect(out).toContain(`not read    ${words}`);
    expect(out).not.toContain("docs/settings.md"); // not named like a list
    expect(typed(root, "--apply").out).toContain(words);
  });
  await repo({ "docs/backlog.md": table }, async (root) => {
    const r = typed(root, "--apply", "--register", "docs/backlog.md");
    expect([r.code, r.err.trim()]).toEqual([2, `hs: ${words}`]);
    expect(await Bun.file(join(root, ".haystack")).exists()).toBe(false);
  });
}, 30_000);

test("init --register sets up the atlas as plain init does: where the list names no area (NS-1120)", async () => {
  await repo({ "docs/backlog.md": "| id | what | status |\n|---|---|---|\n| T-1 | a | open |\n" }, async (root) => {
    expect(typed(root, "--apply", "--register", "docs/backlog.md").code).toBe(0);
    expect((await readHaystackConfig(root)).atlas?.source).toBe("docs/atlas.md");
    expect(await Bun.file(join(root, "docs/atlas.md")).text()).toContain("## The product");
  });
  await repo({ "docs/backlog.md": "| id | what | status | area |\n|---|---|---|---|\n| T-1 | a | open | paint |\n" }, async (root) => {
    expect(typed(root, "--register", "docs/backlog.md").out).not.toContain("[atlas]");
  });
}, 30_000);
