// NS-1032: hs check --changed says which of its reds were there before the change, by what each spec that failed says it ran.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HS = join(import.meta.dir, "../../../bin/hs");
let root: string;
const put = (path: string, text: string) => writeFileSync(join(root, path), text);
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root });
const check = () => {
  const p = Bun.spawnSync(["bun", HS, "check", "--changed", "--json"], { cwd: root, stdout: "pipe", stderr: "pipe", env: { ...process.env, HAYSTACK_OFFLINE: "1" } });
  const j = JSON.parse(p.stdout.toString()) as { reds?: { spec: string; test: string; when: string; ran?: true }[] };
  return { code: p.exitCode, reds: Object.fromEntries((j.reds ?? []).map((r) => [`${r.spec} ${r.test}`, r.when])), ran: (j.reds ?? []).filter((r) => r.ran).map((r) => r.spec) };
};
const LIB = "export function lit(n: number) {\n  return n > 0;\n}\nexport function dim(n: number) {\n  return n / 2;\n}\n";
const spec = (body: string, from = 'import { dim, lit } from "./lib.ts";') => `import { expect, test } from "bun:test";\n${from}\n${body}\n`;
const FILES: Record<string, string> = {
  ".haystack": '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "a.md"\n',
  "r.md": "| id | what | kind | state | capability |\n|---|---|---|---|---|\n| A-1 | light | requirement | closed | lamp |\n",
  "a.md": "# A\n\n## I. House\n\n- `lamp` Lamp\n  - pin: it lights → lit.test.ts › lights\n  - pin: it dims → dim.test.ts › dims\n  - pin: it hums → lit.test.ts › hums\n  - pin: all is listed → list.test.ts › lists\n",
  "lib.ts": LIB,
  // Red as it is committed; so is the name `hums`, which no test has.
  "lit.test.ts": spec('test("lights", () => expect(lit(1)).toBe(false));\ntest("other", () => expect(typeof dim).toBe("function"));'),
  "dim.test.ts": spec('test("dims", () => expect(dim(4)).toBe(2));'),
  "list.test.ts": spec('test("lists", () => { expect(typeof lit).toBe("function"); expect([...new Bun.Glob("*.txt").scanSync({ cwd: import.meta.dir })]).toHaveLength(9); });'),
};
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-at-base-")));
  for (const [path, text] of Object.entries(FILES)) put(path, text);
  git("init", "-q", "-b", "main"), git("add", "-A"), git("commit", "-qm", "one");
});
beforeEach(() => (git("checkout", "-q", "."), git("clean", "-fdq")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a red that nothing changed has a part in was there before; one that the change made was not", () => {
  put("lib.ts", LIB.replace("n / 2", "n / 4")); // what dims, and nothing that lights
  expect(check()).toMatchObject({ code: 1, reds: { "lit.test.ts lights": "before", "lit.test.ts hums": "before", "dim.test.ts dims": "since", "list.test.ts lists": "before" } });
  // The change is judged from the base, committed or not.
  git("checkout", "-qb", "lane"), git("commit", "-qam", "two");
  expect(check().reds).toMatchObject({ "lit.test.ts lights": "before", "dim.test.ts dims": "since" });
  git("checkout", "-q", "main"), git("branch", "-qD", "lane");
}, 60_000);

test("a red of which no record says is run at the base: what failed there too is not the change's, what passed there is (NS-1169)", () => {
  put("lib.ts", LIB.replace("n > 0", "n >= 1"));
  put("new.txt", "x\n");
  // Both read what the change touches, and both were red without it.
  const was = check();
  expect(was.reds).toMatchObject({ "lit.test.ts lights": "before", "lit.test.ts hums": "before", "list.test.ts lists": "before" });
  expect(was.ran).toContain("lit.test.ts");
  expect(was.reds).not.toHaveProperty("dim.test.ts dims");
  put("lib.ts", LIB.replace("n / 2", "n / 4").replace("n > 0", "n >= 1"));
  const now = check();
  expect(now.reds).toMatchObject({ "dim.test.ts dims": "since", "lit.test.ts lights": "before" });
  // Nothing of it is left in the clone.
  expect(git("worktree", "list").stdout.toString().trim().split("\n")).toHaveLength(1);
}, 60_000);

test("a wrong name is not called old where the map changed, and a spec the change wrote is its own", () => {
  put("a.md", FILES["a.md"]! + "  - pin: it glows → glow.test.ts › glows\n");
  put("lib.ts", `${LIB}// a word\n`);
  put("glow.test.ts", spec('test("glows", () => expect(lit(0)).toBe(true));'));
  expect(check().reds).toMatchObject({ "lit.test.ts hums": "unknown", "glow.test.ts glows": "since" });
}, 60_000);
