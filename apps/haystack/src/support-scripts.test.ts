// NS-328: the repository's own scripts are support tasks: found in script/ (tracked, executable, '# hs:' line),
// beaten by [support.NAME], never granted to agents, short for `hs NAME` unless a built-in has the name.

import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catalog } from "./capabilities.ts";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { discoverScripts, withScripts } from "./support-scripts.ts";

const BIN = join(import.meta.dir, "../../../bin/haystack");
const hs = (root: string, ...args: string[]) => {
  const p = Bun.spawnSync(["bun", BIN, "--root", root, ...args], { cwd: root, env: { ...process.env, HAYSTACK_TELEMETRY: "" } });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
};
const git = (root: string, ...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root, stderr: "pipe" });

async function repo(files: Record<string, string | [string, boolean]>, config = "") {
  const root = await mkdtemp(join(tmpdir(), "hs-scripts-"));
  git(root, "init", "-q");
  git(root, "config", "user.email", "t@example.com");
  git(root, "config", "user.name", "t");
  await Bun.write(join(root, ".haystack"), `[register]\nsources = ["docs/register.md"]\n${config}`);
  for (const [path, v] of Object.entries(files)) {
    const [text, exec] = typeof v === "string" ? [v, true] : v;
    await mkdir(join(root, path, ".."), { recursive: true });
    await Bun.write(join(root, path), text);
    if (exec) await chmod(join(root, path), 0o755);
  }
  git(root, "add", "-A");
  git(root, "commit", "-qm", "seed");
  return root;
}
const done = (root: string) => rm(root, { recursive: true, force: true });

const greet = '#!/bin/sh\n# hs: say hello to the arguments\nfor a in "$@"; do echo "hi:$a"; done\n';

test("discovery: tracked executables with a '# hs:' line near the top, described and marked as from script/", async () => {
  const root = await repo({
    "script/greet": greet,
    "script/notes.sh": ["#!/bin/sh\n# hs: not executable\n", false],
    "script/bare": "#!/bin/sh\necho no description\n",
    "script/late": "#!/bin/sh\n\n\n\n\n\n# hs: too far down\n",
    "script/sub/deep": "#!/bin/sh\n# hs: nested, not a direct child\n",
  });
  try {
    const found = discoverScripts(root, "script");
    expect(Object.keys(found.tasks)).toEqual(["greet"]);
    expect(found.tasks.greet!.description).toBe("say hello to the arguments");
    expect(found.undescribed.sort()).toEqual(["script/bare", "script/late"]);
    const list = hs(root, "support", "list");
    expect(list.out).toContain("greet\tsay hello to the arguments  (from script/greet)");
    expect(hs(root, "repo", "tasks").out).toContain("(from script/greet)");
    expect(JSON.parse(hs(root, "repo", "tasks", "--json").out).tasks).toEqual([{ name: "greet", description: "say hello to the arguments", script: "script/greet" }]);
  } finally {
    await done(root);
  }
});

test("an untracked executable is not discovered", async () => {
  const root = await repo({ "README.md": ["x", false] });
  try {
    await mkdir(join(root, "script"));
    await Bun.write(join(root, "script/loose"), "#!/bin/sh\n# hs: untracked\n");
    await chmod(join(root, "script/loose"), 0o755);
    expect(discoverScripts(root, "script").tasks).toEqual({});
  } finally {
    await done(root);
  }
});

test("[support] dir changes the directory, and is not a task", async () => {
  const root = await repo({ "tools/go": "#!/bin/sh\n# hs: from tools\n", "script/greet": greet }, '[support]\ndir = "tools"\n');
  try {
    const config = withScripts(root, await readHaystackConfig(root));
    expect(Object.keys(config.support ?? {})).toEqual(["go"]);
    expect(hs(root, "support", "list").out).toContain("go\tfrom tools  (from tools/go)");
  } finally {
    await done(root);
  }
});

test("a discovered script has permissions unknown, so no grant reaches it", async () => {
  const root = await repo({ "script/greet": greet });
  try {
    const cap = catalog(withScripts(root, await readHaystackConfig(root))).find((c) => c.name === "repo:greet")!;
    expect(cap.permissions).toEqual(["unknown"]);
    expect(cap.basis?.kind).toBe("unknown");
    expect(cap.source).toBe("script/greet (discovered)");
  } finally {
    await done(root);
  }
});

test("hs NAME and hs support NAME run it, the words after the name are data", async () => {
  const root = await repo({ "script/greet": greet });
  try {
    for (const argv of [["greet", "a b", "$(echo pwned)"], ["support", "greet", "a b", "$(echo pwned)"]]) {
      const r = hs(root, ...argv);
      expect(r.code).toBe(0);
      expect(r.out).toContain("hi:a b");
      expect(r.out).toContain("hi:$(echo pwned)");
      expect(r.out).not.toContain("hi:pwned");
    }
  } finally {
    await done(root);
  }
});

test("[support.NAME] wins over a script of the same name", async () => {
  const root = await repo({ "script/greet": greet }, '[support.greet]\ndescription = "declared"\ncommand = "echo declared-wins"\npermissions = ["repository:read"]\n');
  try {
    const r = hs(root, "greet");
    expect(r.out).toContain("declared-wins");
    expect(r.out).not.toContain("hi:");
    expect(hs(root, "support", "list").out).toContain("greet\tdeclared\n");
  } finally {
    await done(root);
  }
});

test("lint warns on a built-in collision naming both, and once on scripts without '# hs:'", async () => {
  const root = await repo({ "script/lint": "#!/bin/sh\n# hs: my own lint\necho mine\n", "script/a": "#!/bin/sh\n", "script/b": "#!/bin/sh\n" }, '[support.stats]\ncommand = "echo s"\npermissions = ["repository:read"]\n');
  try {
    const r = JSON.parse(hs(root, "lint", "--json").out);
    const warnings: { rule: string; message: string }[] = r.warnings;
    const collisions = warnings.filter((w) => w.rule === "support-name-collision");
    expect(collisions.map((w) => w.message).join("\n")).toMatch(/script script\/lint .*built-in command lint/s);
    expect(collisions.some((w) => w.message.includes("support task stats") && w.message.includes("built-in command stats"))).toBe(true);
    const undescribed = warnings.filter((w) => w.rule === "support-script-undescribed");
    expect(undescribed).toHaveLength(1);
    expect(undescribed[0]!.message).toContain("script/a, script/b");
    // the built-in still wins: hs lint is the linter, hs support lint runs the script
    expect(hs(root, "support", "lint").out).toContain("mine");
  } finally {
    await done(root);
  }
});

// NS-328: a warning is for a name nothing in the configuration accounts for.
test("lint: a task named for [land] support is no collision; a script some task runs is not undescribed", async () => {
  const cfg = '[land]\nsupport = "land"\n[support.land]\ncommand = "script/land"\npermissions = ["unknown"]\n[support.stats]\ncommand = "echo s"\npermissions = ["unknown"]\n[support.shipit]\ncommand = "bash script/ship.sh \\"$@\\""\npermissions = ["unknown"]\n';
  const root = await repo({ "script/land": "#!/bin/sh\necho l\n", "script/ship.sh": "#!/bin/sh\necho s\n", "script/orphan": "#!/bin/sh\n" }, cfg);
  try {
    const warnings: { rule: string; message: string }[] = JSON.parse(hs(root, "lint", "--json").out).warnings;
    const collisions = warnings.filter((w) => w.rule === "support-name-collision");
    expect(collisions).toHaveLength(1); // stats shadows the built-in; land is named by [land] support
    expect(collisions[0]!.message).toContain("support task stats");
    const undescribed = warnings.filter((w) => w.rule === "support-script-undescribed");
    expect(undescribed).toHaveLength(1);
    expect(undescribed[0]!.message).toContain("script/orphan");
    expect(undescribed[0]!.message).not.toContain("script/land");
    expect(undescribed[0]!.message).not.toContain("ship.sh");
  } finally {
    await done(root);
  }
});

test("hs init proposes NAME-script for a built-in's name, and land only with [land] support", async () => {
  const root = await repo({ "package.json": JSON.stringify({ scripts: { test: "bun test", lint: "eslint .", release: "./r.sh", land: "./l.sh" } }), "bun.lock": "" });
  try {
    const out = hs(root, "init", "--all-support").out;
    expect(out).toContain("[support.lint-script]");
    expect(out).toContain('package.json script \\"lint\\": eslint .');
    expect(out).toContain("[support.release-script]");
    expect(out).toContain("[support.land-script]");
    expect(out).toContain("[support.test]");
    expect(out).not.toMatch(/\[support\.(lint|release|land)\]/);
    expect(out).not.toContain("support = ");
  } finally {
    await done(root);
  }
});
