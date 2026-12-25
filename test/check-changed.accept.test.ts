// Acceptance (second agent): hs check --changed never passes over a spec that is not proved. It used to skip whatever hs assess had not listed,
// so a spec that was due for a reason other than a changed file git names, or whose own name assess does not take for a test's, was left out in
// silence, or counted as proved while it failed. hs assess and hs repo at-stake must name the same specs. And the other way: a change that nothing
// recorded reads starts no spec.
//
// Everything here is asked of the hs command, on one small repository whose specs are recorded once (hs proofs run) and copied for each case.
// Judged by exit codes, --json fields and the names of specs, never by prose. No network.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const HS = join(import.meta.dir, "..", "bin/hs");
const LONG = 60_000;

const base: Record<string, string | undefined> = {
  ...process.env, HAYSTACK_OFFLINE: "1", HAYSTACK_TELEMETRY: "off", NO_COLOR: "1", LANG: "C", TZ: "UTC",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid",
};
// A CI run judges by its own base and trusts no earlier run: what is asked here is what a person's machine says.
for (const k of ["CI", "GITHUB_ACTIONS", "HAYSTACK_CI_BASE", "LC_ALL", "LAMP"]) delete base[k];

type Env = Record<string, string>;
const start = (cwd: string, argv: string[], env: Env = {}) => {
  const p = Bun.spawnSync(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...base, ...env } });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const git = (root: string, ...args: string[]) => {
  const r = start(root, ["git", ...args]);
  if (r.code) throw new Error(`git ${args.join(" ")}: ${r.err}`);
};
const hs = (root: string, args: string[], env?: Env) => start(root, [process.execPath, HS, ...args], env);
/** The command's --json answer with its exit code. */
const ask = (root: string, args: string[], env?: Env) => {
  const r = hs(root, [...args, "--json"], env);
  try {
    return { code: r.code, said: JSON.parse(r.out) };
  } catch {
    throw new Error(`hs ${args.join(" ")} --json gave no JSON (exit ${r.code}): ${r.out.slice(0, 300)}${r.err.slice(0, 300)}`);
  }
};
const put = (root: string, path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));

interface Check { code: number; run: number; failed: string[]; /** Every spec it says something is wrong with. */ named: string[] }
const check = (root: string, env?: Env): Check => {
  const { code, said } = ask(root, ["check", "--changed"], env);
  const broke = (said.parts as { broke: { file: string }[] }[]).flatMap((p) => p.broke.map((b) => b.file));
  return { code, run: said.specs.run, failed: [...said.specs.failed].sort(), named: [...new Set([...said.specs.failed, ...broke])].sort() };
};
/** What hs proofs says of each spec now, and when each last ran. */
const proofs = (root: string, env?: Env) => {
  const specs = ask(root, ["proofs"], env).said.specs as { spec: string; state: string; last?: { at: string } }[];
  return { state: Object.fromEntries(specs.map((s) => [s.spec, s.state])), ran: Object.fromEntries(specs.map((s) => [s.spec, s.last?.at])) };
};

const T = 'import { expect, test } from "bun:test";\n';
const LAMP = "src/lamp.test.ts";
/** The pinned specs, each with one test, "holds". All pass on the repository as it is committed. */
const SPECS: Record<string, string> = {
  // Reads nothing the cases change, but for its own module: it is the one that must be left alone.
  [LAMP]: `${T}import { lamp } from "./lamp";\ntest("holds", () => expect(lamp()).toBe("on"));\n`,
  "checks/tracked.test.ts": `${T}test("holds", () => expect(Bun.spawnSync(["git", "ls-files", "parts"]).stdout.toString()).toBe("parts/one.txt\\n"));\n`,
  "checks/untracked.test.ts": `${T}test("holds", () => expect(Bun.spawnSync(["git", "ls-files", "-o", "--exclude-standard", "drop"]).stdout.toString()).toBe(""));\n`,
  "checks/setting.test.ts": `${T}test("holds", () => expect(Bun.spawnSync(["git", "config", "--get", "house.colour"]).stdout.toString()).toBe("red\\n"));\n`,
  "checks/built.test.ts": `${T}import { readFileSync } from "node:fs";\ntest("holds", () => expect(readFileSync("built/list.txt", "utf8")).toBe("one\\n"));\n`,
  "checks/dotenv.test.ts": `${T}test("holds", () => expect(process.env.LAMP ?? "on").toBe("on"));\n`,
  "checks/locale.test.ts": `${T}test("holds", () => expect(process.env.LANG).toBe("C"));\n`,
  "checks/rival.test.ts": `${T}import { bell } from "../src/bell";\ntest("holds", () => expect(bell).toBe("rings"));\n`,
  // Names that bun runs when it is given them, and that say "test" only by their folder, or not at all.
  "src/__tests__/odd.ts": `${T}import { odd } from "../odd";\ntest("holds", () => expect(odd).toBe(1));\n`,
  "e2e/journey.ts": `${T}import { road } from "../src/road";\ntest("holds", () => expect(road).toBe(1));\n`,
};
const FILES: Record<string, string> = {
  ".haystack": '[register]\nsources = ["docs/register.md"]\n\n[atlas]\nsource = "docs/atlas.md"\n',
  ".gitignore": ".env\nbuilt/\n",
  "README.md": "# House\n",
  "docs/register.md": "# Register\n\n| id | what | kind | state | pri | capability |\n| --- | --- | --- | --- | --- | --- |\n| H-1 | a fault | defect | open | P2 | house |\n",
  "docs/atlas.md": `# Atlas\n\n## House\n\n- \`house\` The house\n${Object.keys(SPECS).map((s) => `  - pin: ${s} holds → ${s} › holds\n`).join("")}`,
  "parts/one.txt": "one\n",
  "src/lamp.ts": 'export const lamp = () => "on";\n',
  "src/bell.ts": 'export const bell = "rings";\n',
  "src/odd.ts": "export const odd = 1;\n",
  "src/road.ts": "export const road = 1;\n",
  ...SPECS,
};

/** A change after which `spec` fails, and is the only one that does. */
interface Way { name: string; spec: string; change: (root: string) => void; env?: Env; /** hs has other specs as due for it too, so more than one may run; still one alone fails. */ wide?: true; from?: (root: string) => void }
const WAYS: Way[] = [
  { name: "a new file changes only what git ls-files says", spec: "checks/tracked.test.ts", change: (r) => (put(r, "parts/two.txt", "two\n"), git(r, "add", "parts/two.txt")) },
  { name: "the import of a proof in a __tests__ folder changed", spec: "src/__tests__/odd.ts", change: (r) => put(r, "src/odd.ts", "export const odd = 2;\n") },
  { name: "the import of a proof whose name does not say test changed", spec: "e2e/journey.ts", change: (r) => put(r, "src/road.ts", "export const road = 2;\n") },
  { name: "a new file git does not track is one that git ls-files -o names", spec: "checks/untracked.test.ts", change: (r) => put(r, "drop/two.txt", "two\n") },
  { name: "an ignored .env appeared", spec: "checks/dotenv.test.ts", change: (r) => put(r, ".env", "LAMP=off\n"), wide: true },
  { name: "an ignored .env changed", spec: "checks/dotenv.test.ts", from: (r) => put(r, ".env", "LAMP=on\n"), change: (r) => put(r, ".env", "LAMP=off\n"), wide: true },
  { name: "an ignored file that the spec reads was made again, and differs", spec: "checks/built.test.ts", change: (r) => put(r, "built/list.txt", "one\ntwo\n") },
  { name: "a git setting that the spec asks for changed", spec: "checks/setting.test.ts", change: (r) => git(r, "config", "house.colour", "blue") },
  { name: "the language of the environment changed", spec: "checks/locale.test.ts", change: () => {}, env: { LANG: "en_GB.UTF-8" }, wide: true },
  { name: "a new file takes the place of an import", spec: "checks/rival.test.ts", change: (r) => put(r, "src/bell.tsx", 'export const bell = "is silent";\n'), wide: true },
];

let home = "";
let made = "";
let count = 0;
const copy = (from = made) => {
  const root = join(home, `case-${++count}`);
  cpSync(from, root, { recursive: true, verbatimSymlinks: true });
  return root;
};
const bare = () => join(home, "bare");
const prove = (root: string) => {
  const r = hs(root, ["proofs", "run", "all"]);
  if (r.code) throw new Error(`the specs do not pass before any change: ${r.out}${r.err}`);
};

beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "hs-check-changed-")));
  for (const [p, t] of Object.entries({ ...FILES, "built/list.txt": "one\n" })) put(bare(), p, t);
  git(bare(), "init", "-q", "-b", "main");
  git(bare(), "config", "house.colour", "red");
  git(bare(), "add", "-A");
  git(bare(), "commit", "-qm", "house");
  made = copy(bare());
  prove(made);
}, LONG);
afterAll(() => rmSync(home, { recursive: true, force: true }));

test("before any change every pinned spec is proved, and hs check --changed starts none", () => {
  const root = copy();
  expect(proofs(root).state).toEqual(Object.fromEntries(Object.keys(SPECS).map((s) => [s, "proved"])));
  expect(check(root)).toEqual({ code: 0, run: 0, failed: [], named: [] });
}, LONG);

for (const way of WAYS) {
  describe(`${way.name}`, () => {
    let root = "";
    beforeAll(() => {
      root = copy();
      if (way.from) way.from(root), prove(root);
      way.change(root);
      // The case is what it says: the spec fails, and hs proofs itself has it as due.
      if (!start(root, [process.execPath, "test", `./${way.spec}`], way.env).code) throw new Error(`${way.spec} passes, so this case asks nothing`);
      const { state } = proofs(root, way.env);
      if (state[way.spec] !== "must run") throw new Error(`${way.spec} is ${state[way.spec]}, so this case asks nothing`);
      if (!way.wide) expect(Object.keys(state).filter((s) => state[s] !== "proved")).toEqual([way.spec]);
    }, LONG);

    // First, before a run records the failure.
    test("hs assess and hs repo at-stake name the spec among what must run", () => {
      expect(ask(root, ["assess"], way.env).said.must_run).toContain(way.spec);
      expect(ask(root, ["repo", "at-stake"], way.env).said.must_run).toContain(way.spec);
    }, LONG);

    test("hs check --changed runs it, names it as failed and exits 1, and so again with nothing changed since", () => {
      const first = check(root, way.env);
      expect({ code: first.code, failed: first.failed }).toEqual({ code: 1, failed: [way.spec] });
      if (!way.wide) expect(first.run).toBe(1);
      const second = check(root, way.env);
      expect({ code: second.code, named: second.named }).toEqual({ code: 1, named: [way.spec] });
    }, LONG);
  });
}

test("a proof in a __tests__ folder that was never recorded is run by its imports, not taken for proved", () => {
  const root = copy(bare());
  put(root, "src/odd.ts", "export const odd = 2;\n");
  expect(ask(root, ["assess"]).said.must_run).toEqual(["src/__tests__/odd.ts"]);
  const r = check(root);
  expect({ code: r.code, run: r.run, failed: r.failed }).toEqual({ code: 1, run: 1, failed: ["src/__tests__/odd.ts"] });
}, LONG);

test("a pinned spec that the change deletes is no pass", () => {
  const root = copy();
  rmSync(join(root, LAMP));
  const r = check(root);
  expect({ code: r.code, named: r.named }).toEqual({ code: 1, named: [LAMP] });
}, LONG);

test("a failure that is put right is run again, passes, and is proved", () => {
  const root = copy();
  put(root, "src/odd.ts", "export const odd = 2;\n");
  put(root, "src/lamp.ts", 'export const lamp = () => "off";\n');
  expect(check(root)).toMatchObject({ code: 1, failed: ["src/__tests__/odd.ts", LAMP] });
  put(root, "src/odd.ts", 'export const odd = Number("1");\n');
  put(root, "src/lamp.ts", 'export const lamp = () => String("on");\n');
  expect(check(root)).toEqual({ code: 0, run: 2, failed: [], named: [] });
  expect(Object.values(proofs(root).state).every((s) => s === "proved")).toBe(true);
}, LONG);

test("a change that nothing recorded reads starts no spec, and passes", () => {
  const root = copy();
  const before = proofs(root).ran;
  put(root, "README.md", "# House\n\nIt has a lamp.\n");
  put(root, "docs/plan.md", "# Plan\n");
  expect(ask(root, ["assess"]).said.must_run).toEqual([]);
  expect(ask(root, ["repo", "at-stake"]).said.must_run).toEqual([]);
  expect(check(root)).toEqual({ code: 0, run: 0, failed: [], named: [] });
  const after = proofs(root);
  expect(after.ran).toEqual(before);
  expect(after.state[LAMP]).toBe("proved");
}, LONG);

test("a changed file whose spec still passes: that spec alone runs, it is proved after, and is not run again", () => {
  const root = copy();
  put(root, "src/lamp.ts", 'export const lamp = () => String("on");\n');
  expect(ask(root, ["assess"]).said.must_run).toEqual([LAMP]);
  expect(check(root)).toEqual({ code: 0, run: 1, failed: [], named: [] });
  expect(proofs(root).state[LAMP]).toBe("proved");
  expect(check(root)).toEqual({ code: 0, run: 0, failed: [], named: [] });
}, LONG);
