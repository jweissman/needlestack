// A failure under which files were edited says so, whichever way they were (NS-1023).
import { afterAll, expect, test } from "bun:test";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editedSince, editedWords } from "./edited.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-edited-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const write = (path: string, text: string) => (mkdirSync(join(root, path, ".."), { recursive: true }), writeFileSync(join(root, path), text));
const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root });
const hs = (...args: string[]) => {
  const r = Bun.spawnSync(["bun", join(import.meta.dir, "../../../bin/hs"), "--root", root, ...args], { stdout: "pipe", stderr: "pipe" });
  return { exit: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

for (const f of ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "old/e.ts", "still.ts"]) write(f, `// ${f}\n`);
write(".gitignore", "out/\n");
write(".haystack", '[support.red]\ncommand = "echo edited >> src/a.ts; echo one broke; exit 1"\n\n[support.quiet]\ncommand = "echo x > out/made; echo one broke; exit 1"\n\n[support.green]\ncommand = "echo edited >> src/a.ts"\n');
write("out/made", "");
git("init", "-q", "-b", "main");
git("add", "-A"), git("commit", "-qm", "one");
write("untracked-before.ts", "");
Bun.sleepSync(20);

test("edited, put back, moved in, new and gone are each seen; what was not touched and what git ignores are not", async () => {
  const began = Date.now();
  Bun.sleepSync(20);
  expect(await editedSince(root, began)).toEqual([]);
  write("src/a.ts", "// edited\n");
  write("src/b.ts", "// other\n"), git("checkout", "-q", "src/b.ts"); // put back: git calls it clean
  renameSync(join(root, "still.ts"), join(root, "moved.ts"));
  write("src/new.ts", "");
  rmSync(join(root, "old"), { recursive: true });
  write("out/log", "");
  expect(await editedSince(root, began)).toEqual(["moved.ts", "old/e.ts", "src/a.ts", "src/b.ts", "src/new.ts", "still.ts"]);
  git("checkout", "-q", "."), git("clean", "-qfd");
});

test("a file stamped up to a tick before the start is seen, as Linux may stamp one written after it; an older one is not (NS-1061)", async () => {
  write("src/d.ts", "// at the start\n");
  const at = lstatSync(join(root, "src/d.ts"));
  const stamped = Math.max(at.mtimeMs, at.ctimeMs);
  expect(await editedSince(root, stamped + 5)).toContain("src/d.ts");
  expect(await editedSince(root, stamped + 15)).not.toContain("src/d.ts");
  git("checkout", "-q", ".");
  Bun.sleepSync(20);
});

test("the first few are named, and the rest counted", () => {
  expect(editedWords([])).toEqual([]);
  expect(editedWords(["a", "b", "c"])[0]).toBe("changed while it ran: a, b, c");
  expect(editedWords(["a", "b", "c", "d", "e"])[0]).toBe("changed while it ran: a, b, c and 2 more");
});

test("a task that fails says what was edited under it, and keeps it; one that nothing was edited under, or that passed, says nothing", () => {
  Bun.sleepSync(20);
  const red = hs("support", "run", "red");
  expect([red.exit, red.out.match(/changed while it ran: (.*)/)?.[1]]).toEqual([1, "src/a.ts"]);
  expect(red.out).toContain("run it again with nothing edited meanwhile");
  const kept = hs("support", "red", "--last").out;
  expect(kept).toContain("changed while it ran: src/a.ts");
  Bun.sleepSync(20);
  const quiet = hs("support", "run", "quiet");
  expect([quiet.exit, quiet.out.includes("changed while")]).toEqual([1, false]);
  const green = hs("support", "run", "green");
  expect([green.exit, green.out.includes("changed while")]).toEqual([0, false]);
  expect(readFileSync(join(root, "src/a.ts"), "utf8")).toContain("edited");
}, 30_000);

test("hs check and a gate say it too", () => {
  const spec = (n: number) => `import { appendFileSync } from "node:fs";\nimport { expect, test } from "bun:test";\ntest("it lights", () => { appendFileSync("src/c.ts", "// edited\\n"); expect(1).toBe(${n}); });\n`;
  write("docs/atlas.md", "# A\n\n## I. House\n\n- `lamp` Lamp\n  - pin: the lamp lights → lamp.test.ts › it lights\n");
  write("lamp.test.ts", spec(2));
  write(".haystack", `[atlas]\nsource = "docs/atlas.md"\n\n${readFileSync(join(root, ".haystack"), "utf8")}\n[gate.land]\nrequires = ["repo:red"]\n`);
  git("add", "-A"), git("commit", "-qm", "lamp");
  Bun.sleepSync(20);
  const bad = hs("check", "lamp");
  expect([bad.exit, bad.out.match(/changed while it ran: (.*)/)?.[1]]).toEqual([1, "src/c.ts"]);
  expect(JSON.parse(hs("check", "lamp", "--json").out.replace(/^[^{]*/, "")).edited).toEqual(["src/c.ts"]);
  const gate = hs("gate", "land");
  expect([gate.exit, gate.out.match(/changed while it ran: (.*)/)?.[1]]).toEqual([1, "src/a.ts"]);
  write("lamp.test.ts", spec(1));
  expect(hs("check", "lamp").out).not.toContain("changed while");
}, 30_000);
