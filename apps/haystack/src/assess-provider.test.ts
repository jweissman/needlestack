// NS-804: hs assess says "proved" only of what was run on the files as they are, and follows a quoted path from any spec.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const HS = join(import.meta.dir, "../../../bin/hs");
const spec = (name: string) => `import { test } from "bun:test";\nimport "../src/${name}.ts";\ntest("it works", () => {});\n`;
const PROVIDER = `const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"]).stdout.toString().trim();
const pins = ["lamp", "bell"].map((n) => ({ id: n, capability: "room", claim: n + " works", holds: true, proofs: [{ file: "specs/" + n + ".test.ts", test: "it works" }] }));
console.log(JSON.stringify({ schema: 1, revision, pins, capabilities: [{ id: "room", title: "Room" }] }));
`;

function repo(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "hs-assess-provider-"));
  made.push(root);
  const run = (cmd: string[]) => Bun.spawnSync(cmd, { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const git = (...a: string[]) => {
    const r = run(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
    if (r.exitCode) throw new Error(r.stderr.toString());
    return r.stdout.toString().trim();
  };
  const put = (changed: Record<string, string>) => {
    for (const [path, text] of Object.entries(changed)) {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  };
  const commit = () => (git("add", "-A"), git("commit", "-qm", "change"), git("rev-parse", "HEAD"));
  const hs = (...a: string[]) => run([process.execPath, HS, ...a]).stdout.toString();
  const assess = () => JSON.parse(hs("assess", "--base", "main", "--json"));
  git("init", "-q", "-b", "main");
  put(files);
  commit();
  git("checkout", "-qb", "work");
  return { put, commit, hs, assess };
}

/** The provider lists src/lamp.ts among its inputs and not src/bell.ts. It has been verified once. */
function provided() {
  const r = repo({
    ".haystack": '[atlas]\nsource = "provider:own"\n\n[provider.own]\ncommand = "bun provider.ts"\ninputs = ["provider.ts", "src/lamp.ts"]\n',
    "provider.ts": PROVIDER,
    "src/lamp.ts": "export const lamp = 1;\n",
    "src/bell.ts": "export const bell = 1;\n",
    "specs/lamp.test.ts": spec("lamp"),
    "specs/bell.test.ts": spec("bell"),
  });
  r.hs("verify");
  return r;
}
const only = (a: { affected: { claim: string; state: string; says: string }[] }) => {
  expect(a.affected).toHaveLength(1);
  return a.affected[0]!;
};

test("an uncommitted edit to a file the provider does not list is never proved (NS-804)", () => {
  const r = provided();
  r.put({ "src/bell.ts": "export const bell = 2;\n" });
  for (const again of [false, true]) {
    if (again) r.hs("verify");
    const a = r.assess();
    expect(only(a)).toMatchObject({ claim: "bell works", state: "not run" });
    expect(only(a).says).toContain("own");
    expect(only(a).says).toContain("src/bell.ts");
    expect(a.next.join(" ")).not.toContain("hs verify");
  }
}, 60_000);

test("an uncommitted edit to a listed input is not run until hs verify (NS-804)", () => {
  const r = provided();
  r.put({ "src/lamp.ts": "export const lamp = 2;\n" });
  const before = r.assess();
  expect(only(before)).toMatchObject({ claim: "lamp works", state: "not run" });
  expect(before.next).toContain("hs verify");
  r.hs("verify");
  expect(only(r.assess()).state).toBe("proved");
}, 60_000);

for (const [name, kind] of [["lamp", "a listed"], ["bell", "an unlisted"]])
  test(`a committed and verified edit to ${kind} file is proved at that revision (NS-804)`, () => {
    const r = provided();
    r.put({ [`src/${name}.ts`]: `export const ${name} = 2;\n` });
    const sha = r.commit();
    r.hs("verify");
    const a = r.assess();
    expect(a.revision).toBe(sha.slice(0, a.revision.length));
    expect(only(a)).toMatchObject({ claim: `${name} works`, state: "proved" });
    expect(only(a).says).toContain("at this revision");
  }, 60_000);

const written = (n: number, body: string) => {
  const pins = Array.from({ length: n }, (_, i) => `  - pin: claim ${i} → specs/s${i}.test.ts › it works\n`).join("");
  const specs = Object.fromEntries(Array.from({ length: n }, (_, i) => [`specs/s${i}.test.ts`, body]));
  const r = repo({ ".haystack": '[atlas]\nsource = "atlas.md"\n', "atlas.md": `## I. Room\n\n- \`room\` Room\n${pins}`, "src/tool.ts": "export const tool = 1;\n", ...specs });
  r.put({ "src/tool.ts": "export const tool = 2;\n" });
  r.commit();
  return r;
};

test("a spec with only a bare import that quotes a changed file is affected (NS-804)", () => {
  const r = written(1, 'import { test } from "bun:test";\ntest("it works", () => void Bun.spawnSync(["bun", "src/tool.ts"]));\n');
  expect(only(r.assess()).claim).toBe("claim 0");
}, 60_000);

test("thirty promises with one reason say it once and fit on a screen (NS-804)", () => {
  const r = written(30, 'import { test } from "bun:test";\nimport "../src/tool.ts";\ntest("it works", () => {});\n');
  const text = r.hs("assess", "--base", "main");
  expect(text).toContain("Promises to prove again: 30, by 30 specs");
  expect(text.split("src/tool.ts changed")).toHaveLength(2);
  expect(text.trimEnd().split("\n").length).toBeLessThanOrEqual(30);
}, 60_000);

test("what a spec read when it last ran decides over what it imports, and hs ci gives the same number (NS-834)", () => {
  const pins = ["near", "far"].map((n) => `  - pin: ${n} holds → specs/${n}.test.ts › it works\n`).join("");
  const using = (name: string) => `import { expect, test } from "bun:test";\nimport { ${name} } from "../src/tool.ts";\ntest("it works", () => { expect(${name}()).toBe(1); });\n`;
  const r = repo({ ".haystack": '[atlas]\nsource = "atlas.md"\n', "atlas.md": `## I. Room\n\n- \`room\` Room\n${pins}`,
    "src/tool.ts": "export function near() {\n  return 1;\n}\nexport function far() {\n  return 1;\n}\n", "specs/near.test.ts": using("near"), "specs/far.test.ts": using("far") });
  const edit = (n: string) => r.put({ "src/tool.ts": `export function near() {\n  return ${n};\n}\nexport function far() {\n  return 1;\n}\n` });
  edit(`Number("1")`);
  // Nothing recorded: both import the file, so both may be reached, and the answer says it is a guess.
  expect(r.assess()).toMatchObject({ known: { recorded: 0, imported: 2 }, must_run: ["specs/far.test.ts", "specs/near.test.ts"] });
  expect(r.hs("assess", "--base", "main")).toContain("Judged by imports alone");
  edit("1");
  r.hs("proofs", "run", "specs/near.test.ts", "specs/far.test.ts");
  edit(`Number("1")`);
  const a = r.assess();
  expect(a).toMatchObject({ known: { recorded: 2, imported: 0 }, must_run: ["specs/near.test.ts"] });
  expect(a.affected.map((x: { claim: string; state: string }) => [x.claim, x.state])).toEqual([["near holds", "not run"], ["far holds", "proved"]]);
  expect(r.hs("assess", "--base", "main")).toContain("Promises to prove again: 1, by 1 spec · reached and still proved: 1");
  const ci = r.hs("ci", "--base", "main");
  expect(ci).toContain("**Reached:** 1 promise to prove again, by 1 spec");
  expect(ci).toMatch(/`hs assess --base [0-9a-f]{7,}` names them/); // the base it was asked for: without one that is another change (NS-850)
  expect(ci).not.toContain("nothing to judge");
}, 60_000);
