// NS-802: hs ci compares a provider's register with its reading at the base, or says it did not, and the comment fits GitHub.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const HS = join(import.meta.dir, "../../../bin/hs");
const PROVIDER = `const items = JSON.parse(await Bun.file("reg.json").text());
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
console.log(JSON.stringify({ schema: 1, revision, items, capabilities: [] }));
`;
const reg = (...list: [id: string, state: string][]) => JSON.stringify(list.map(([id, state]) => ({ id, what: `lamp ${id}`, state, kind: "defect", pri: "P1" })));

function repo(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "hs-ci-provider-"));
  made.push(root);
  const run = (cmd: string[]) => Bun.spawnSync(cmd, { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const git = (...a: string[]) => {
    const r = run(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
    if (r.exitCode) throw new Error(r.stderr.toString());
  };
  const commit = (subject: string, changed: Record<string, string>) => {
    for (const [path, text] of Object.entries(changed)) writeFileSync(join(root, path), text);
    git("add", "-A");
    git("commit", "-qm", subject);
  };
  const hs = (...a: string[]) => run([process.execPath, HS, ...a]).stdout.toString();
  git("init", "-q", "-b", "main");
  commit("Start", files);
  return { git, commit, hs };
}

const provided = () =>
  repo({
    ".haystack": '[register]\nsources = ["provider:own"]\n\n[provider.own]\ncommand = "bun provider.ts"\ninputs = ["reg.json", "provider.ts"]\n',
    "provider.ts": PROVIDER,
    "reg.json": reg(["X-1", "open"], ["X-2", "open"]),
  });
/** The branch closes X-1 and adds X-3, then the provider is read and both forms of the report are taken. */
function branch(r: ReturnType<typeof repo>) {
  r.git("checkout", "-qb", "work");
  r.commit("X-1: mend the lamp", { "reg.json": reg(["X-1", "closed"], ["X-2", "open"], ["X-3", "open"]) });
  r.hs("verify");
  return { md: r.hs("ci", "--base", "main"), json: JSON.parse(r.hs("ci", "--base", "main", "--json")) };
}
const listed = (md: string) => md.split("\n").filter((l) => l.startsWith("- **"));

function notCompared({ md, json }: ReturnType<typeof branch>) {
  expect(listed(md)).toEqual([expect.stringMatching(/^- \*\*X-1\*\* .*named in a commit/)]);
  expect(md).toMatch(/not compared/i);
  expect(md).toContain("hs facts refresh register");
  expect(json.items.map((i: { id: string; mentioned?: boolean }) => [i.id, i.mentioned])).toEqual([["X-1", true]]);
  expect(typeof json.uncompared).toBe("string");
}
function compared({ md, json }: ReturnType<typeof branch>) {
  expect(listed(md).sort()).toEqual(["- **X-1** open → closed: lamp X-1", "- **X-3** added as open: lamp X-3"]);
  expect(md).not.toMatch(/not compared/i);
  expect(json.items.map((i: { id: string }) => i.id).sort()).toEqual(["X-1", "X-3"]);
  expect(json).not.toHaveProperty("uncompared");
}

test("with no reading of the provider at the base the report says the register was not compared (NS-802)", () => {
  notCompared(branch(provided()));
}, 60_000);

test("after a refresh the report lists exactly the items the branch changed (NS-802)", () => {
  const r = provided();
  r.hs("facts", "refresh", "register");
  compared(branch(r));
}, 60_000);

test("a reading older than a change to the provider inputs is not taken for the base (NS-802)", () => {
  const r = provided();
  r.hs("facts", "refresh", "register");
  r.commit("Another lamp", { "reg.json": reg(["X-1", "open"], ["X-2", "open"], ["X-4", "open"]) });
  notCompared(branch(r));
}, 60_000);

test("an older reading holds for the base when no later commit touched the provider inputs (NS-802)", () => {
  const r = provided();
  r.hs("facts", "refresh", "register");
  r.commit("Read me", { "README.md": "of no concern to the register" });
  compared(branch(r));
}, 60_000);

test("a comment on thousands of changed items fits GitHub and says how many more there are (NS-802)", () => {
  const table = (n: number) => `| ID | What | Kind | State | Pri |\n| --- | --- | --- | --- | --- |\n${Array.from({ length: n + 1 }, (_, i) => `| X-${i + 1} | ${"a long title ".repeat(10)}${i + 1} | defect | open | P1 |`).join("\n")}\n`;
  const r = repo({ ".haystack": '[register]\nsources = ["register.md"]\n', "register.md": table(0) });
  r.git("checkout", "-qb", "work");
  r.commit("Add many", { "register.md": table(3000) });
  const md = r.hs("ci", "--base", "main");
  expect(md.trimEnd().length).toBeLessThanOrEqual(65_536);
  expect(listed(md).length).toBeGreaterThan(0);
  const more = /([\d,]+) more/.exec(md)?.[1]?.replaceAll(",", "");
  expect(Number(more)).toBe(3000 - listed(md).length);
  expect(JSON.parse(r.hs("ci", "--base", "main", "--json")).items).toHaveLength(3000);
}, 60_000);
