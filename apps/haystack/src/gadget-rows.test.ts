// NS-973: every gadget is a table. A question of a measure or a boundary runs nothing, and says when what it tells was read.

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-gadgets-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
const git = (...a: string[]) => expect([a, Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root }).exitCode]).toEqual([a, 0]);
const hs = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), ...a], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const facts = (...a: string[]) => JSON.parse(hs("facts", ...a, "--json").out) as { rows: Record<string, unknown>[]; notes: string[] };

test("a measure is told as it was last read, and a boundary as the files are; neither starts anything", () => {
  put(".haystack", `[measure.size]\ncommand = "echo ran >> ran.txt; wc -l < size.txt"\nshell = true\nunit = "lines"\ndescription = "how long it is"
[measure.never]\ncommand = "echo ran >> ran.txt; echo 1"\nshell = true
[boundary.layers]\nmodules = { low = "src/low/**", high = "src/high/**" }\nallow = { high = ["low"], low = [] }
[boundary.whole]\nmodules = { all = "src/**" }\n`);
  put("size.txt", "a\nb\n");
  put("src/low/a.ts", "export const a = 1;\n");
  put("src/high/b.ts", 'import { a } from "../low/a.ts";\nexport const b = a;\n');
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "a");
  expect(facts("measure").rows.map((r) => [r.name, r.value])).toEqual([["size", null], ["never", null]]);
  expect(existsSync(join(root, "ran.txt"))).toBe(false);

  expect(hs("measure", "size").code).toBe(0);
  put("size.txt", "a\nb\nc\n");
  git("add", "size.txt");
  git("commit", "-qm", "b");
  // As it was read, at the commit it was read at: the file has a line more by now.
  const was = facts("measure", "--where", "value > 0");
  expect(was.rows).toEqual([{ name: "size", value: 2, unit: "lines", at: expect.stringMatching(/^\d{4}-/), revision: expect.any(String), previous: null, description: "how long it is" }]);
  expect(was.notes).toContain("1 measure was never read here: hs measure reads them");
  expect(hs("measure", "size").code).toBe(0);
  expect(facts("measure", "--where", "name = size", "--fields", "value,previous").rows).toEqual([{ value: 3, previous: 2 }]);

  const layers = () => facts("boundary", "--fields", "name,holds,crossed,fault").rows;
  expect(layers()).toEqual([{ name: "layers", holds: 1, crossed: 0, fault: null }, { name: "whole", holds: 1, crossed: 0, fault: null }]);
  put("src/low/a.ts", 'import "../high/b.ts";\nexport const a = 1;\n');
  expect(layers()[0]).toEqual({ name: "layers", holds: 0, crossed: 1, fault: expect.stringContaining("src/low/a.ts") });
  expect(hs("boundaries").code).toBe(1); // as hs boundaries judges it
  // And a step from each.
  expect(hs("facts", "boundary", "--where", "holds = 0 and import.from_path = src/low/a.ts", "--ids").out.trim()).toBe("layers");
}, 60_000);
