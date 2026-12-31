// NS-1130: a kind that is a repository's own is proposed by hs init, and where it is not known it is one fault that says how to name it.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalize, parseRegister } from "./register-parse.ts";

const table = (kinds: string[]) => `# Backlog\n\n| id | title | kind | status |\n|---|---|---|---|\n${kinds.map((k, i) => `| SH-${i + 1} | Thing ${i + 1} | ${k} | open |\n`).join("")}`;
const faults = (kinds: string[], config = {}) => normalize(parseRegister(table(kinds), "B.md"), config).faults;
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("a kind nobody named is one fault however many items use it, with the line that names it; a slip of a known one is asked about", () => {
  const [one, ...more] = faults(["chore", "defect", "chore", "chore", "chore"]);
  expect(more).toEqual([]);
  expect(one).toStartWith('B.md:5: 4 items have unknown kind "chore", e.g. SH-1, SH-3, SH-4 (a kind of your own? say so in .haystack, under [register]: kinds = ["initiative", "defect",');
  const line = /kinds = (\[.*?\])/.exec(one!)![1]!;
  expect(faults(["chore", "defect"], { kinds: JSON.parse(line) })).toEqual([]);
  expect(faults(["chore"], { kinds: ["defect"] })[0]).toContain('make the line that is there kinds = ["defect", "chore"]');
  expect(faults(["defcet"])[0]).toBe('B.md:5: SH-1 has unknown kind "defcet" (did you mean "defect"?)');
});

test("hs init names the kinds a table has beside those hs knows, so that the first check holds", () => {
  const root = mkdtempSync(join(tmpdir(), "hs-kinds-"));
  dirs.push(root);
  const run = (...argv: string[]) => {
    const r = Bun.spawnSync(argv, { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, NO_COLOR: "1", HAYSTACK_TELEMETRY: "off", HAYSTACK_STAYS: "0" } });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  const hs = (...a: string[]) => run("bun", join(import.meta.dir, "../../../bin/hs"), ...a);
  run("git", "init", "-q", "-b", "main");
  writeFileSync(join(root, "BACKLOG.md"), table(["chore", "Bug", "feature"]));
  hs("init", "--apply");
  expect(readFileSync(join(root, ".haystack"), "utf8")).toContain('"debt", "chore", "bug"]   # those hs knows, and yours: chore, bug');
  expect(hs("verify").out).not.toContain("unknown kind");
}, 30_000);
