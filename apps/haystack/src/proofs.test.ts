import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { specResults } from "./pins.ts";
import { FILE, known, predictions, run, World } from "./proofs.ts";

let root = "";
const put = (path: string, text: string) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const T = 'import { expect, test } from "bun:test";\n';
/** A spec that works in a directory of its own, with a file in it, and a link that leads back into the repository. */
const inOwn = (code: string) =>
  `${T}import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; test("a", () => { const d = mkdtempSync(tmpdir() + "/own-"); writeFileSync(d + "/x", "x"); symlinkSync(import.meta.dir + "/data", d + "/link"); const run = (cmd: string[], env?: object) => Bun.spawnSync(cmd, { cwd: d, stdin: "ignore", env: { ...process.env, ...env } }); const sh = (line: string) => run(["sh", "-c", line]); ${code} });`;
const SPECS: Record<string, string> = {
  "module.test.ts": `${T}import { v } from "./src/lib"; test("a", () => expect(v).toBe(1));`,
  "dynamic.test.ts": `${T}test("a", async () => { const n = "dyn"; expect((await import(\`./src/\${n}.ts\`)).d).toBe(1); });`,
  "named.test.ts": `${T}import { readFileSync } from "node:fs"; test("a", () => expect(readFileSync("data/named.txt", "utf8")).toBe("x"));`,
  "required.test.ts": `${T}test("a", () => expect(require("fs").readFileSync("data/required.txt", "utf8")).toBe("x"));`,
  "promised.test.ts": `${T}import { readFile } from "fs/promises"; test("a", async () => expect(await readFile("data/promised.txt", "utf8")).toBe("x"));`,
  "bunfile.test.ts": `${T}import { file } from "bun"; test("a", async () => expect(await file("data/bunfile.txt").text()).toBe("x"));`,
  "absent.test.ts": `${T}import { existsSync } from "node:fs"; test("a", () => expect(existsSync("data/not-yet.txt")).toBe(false));`,
  "listed.test.ts": `${T}import { readdirSync } from "node:fs"; test("a", () => expect(readdirSync("listed").length).toBe(1));`,
  "globbed.test.ts": `${T}test("a", () => expect([...new Bun.Glob("**/*.md").scanSync("globbed")].length).toBe(1));`,
  "json.test.ts": `${T}import j from "./data/j.json"; test("a", () => expect(j.a).toBe(1));`,
  // A bun it starts is followed, and one that starts; the program sees nothing of it.
  "starts.test.ts": `${T}test("a", () => { const r = Bun.spawnSync(["bun", "tools/kid.ts", "x"]); expect(r.stdout.toString()).toBe("x x booted 0 none\\n"); });`,
  "file.test.ts": `${T}import { promisify } from "node:util"; import { execFile } from "node:child_process"; test("a", async () => expect((await promisify(execFile)("./run", [], { cwd: "bins" })).stdout).toBe("x"));`,
  "code.test.ts": `${T}test("a", async () => { const p = Bun.spawn({ cmd: ["bun", "-e", "import { c } from './code.ts'; process.exit(c)"], cwd: "tools" }); expect(await p.exited).toBe(3); });`,
  // As most code is written, with no extension: what quits as it loads, what it was brought by, and what was still to come.
  "plain.test.ts": `${T}test("a", () => expect(Bun.spawnSync(["bun", "tools/plain.ts"]).exitCode).toBe(4));`,
  "later.test.ts": `${T}test("a", () => expect(Bun.spawnSync(["bun", "tools/later.ts"]).stdout.toString()).toBe("x\\n"));`,
  "asks.test.ts": `${T}test("a", () => expect(Bun.spawnSync(["git", "ls-files", "-o", "asked"]).stdout.toString()).toBe("asked/one\\n"));`,
  "commits.test.ts": `${T}import { execFileSync } from "node:child_process"; import { mkdtempSync } from "node:fs"; test("a", () => { const d = mkdtempSync("${tmpdir()}/own-"); execFileSync("git", ["init", "-q", d]); execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a", "--allow-empty"], { cwd: d }); });`,
  // As a test's setup asks who commits, in this repository (NS-879); and what a spec does in one of its own reads nothing else.
  "settings-of.test.ts": `${T}test("a", () => { expect(Bun.spawnSync(["git", "config", "--get", "hs.who"]).stdout.toString()).toBe("one\\n"); Bun.spawnSync(["git", "-C", import.meta.dir, "rev-parse", "--path-format=absolute", "--git-common-dir"]); });`,
  // Whether anything is changed, not what: as an hs run from its source asks of itself.
  "changed.test.ts": `${T}test("a", () => { Bun.spawnSync(["git", "diff", "--quiet", "--no-ext-diff", "HEAD"]); });`,
  "own.test.ts": `${T}import { mkdtempSync } from "node:fs"; import { Database } from "bun:sqlite"; test("a", () => { const d = mkdtempSync("${tmpdir()}/own-"); const git = (...a: string[]) => expect([a, Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: d }).exitCode]).toEqual([a, 0]); git("init", "-q"); git("commit", "-qm", "a", "--allow-empty"); git("for-each-ref"); git("worktree", "add", "-q", d + "/w"); git("clone", "-q", d, d + "/c"); git("-c", "core.hooksPath=/dev/null", "count-objects"); new Database(d + "/x.db").close(); });`,
  "copies.test.ts": `${T}import { cpSync, mkdtempSync } from "node:fs"; test("a", () => { cpSync("copied", mkdtempSync("${tmpdir()}/own-"), { recursive: true }); });`,
  // Programs of the system's and shell lines of them, in a directory of the spec's own, read what it made there.
  "tools.test.ts": inOwn(`mkdirSync(d + "/src"); writeFileSync(d + "/src/a", "x"); const said = (line: string) => { const r = sh(line); return [r.exitCode, r.stdout.toString().trim()]; };
    for (const c of [["echo", "1"], ["true"], ["cat", "x"], ["test", "-f", "x"], ["touch", "made"], ["mkdir", "-p", "deps"]]) expect(run(c).exitCode).toBe(0);
    expect(said("echo run >> runs; echo ' 7 pass' >&2; cat runs; exit 3")).toEqual([3, "run"]);
    expect(said("mkdir deps2 && echo \\"a b\\" > deps2/m.txt; seq 1 3 | head -c 1 2>/dev/null")).toEqual([0, "1"]);
    expect(said("false || test -d src && cat src/a")).toEqual([0, "x"]);
    for (const c of [["git", "init", "-q"], ["git", "remote", "add", "origin", "https://127.0.0.1:1/x.git"], ["git", "remote", "-v"]]) expect(run(c).exitCode).toBe(0);`),
  // A bun in such a line is followed, like one started alone.
  "piped.test.ts": inOwn(`expect(sh("bun '" + import.meta.dir + "/tools/piped.ts' | cat").stdout.toString()).toBe("x");`),
  "boot.test.ts": `${T}test("a", () => expect((globalThis as any).booted).toBe("x"));`,
};
/** Shell lines that must stay refused, each one step past one that is followed. */
const LINES = [
  "cat $HOME/.none", "echo `true`", 'echo "$(cat x)"', "cat x*", "cat ~/.none", "cat < x", "cat ../x", "cat /etc/hosts", "cat link/named.txt", "cat -n x", "head -c 1 x", "grep x x", "wc x", "cp x y",
  "echo x > /tmp/../etc/none", "echo x > link/none", "echo x & cat x", "(true)", "A=1 true", "true\\ncat x", "test ! -f x", "eval true", "sed p x", "bun -e 1; bun -e 1", "bun -e 1 | cat made",
  "echo x > bunfig.toml && bun -e 1", "git status", "git init -q && git add -A",
];
/** Programs, with what the recorder says of each. */
const PROGRAMS: [code: string, why: string][] = [
  ['run(["cat", "link/named.txt"]);', "(cat link/named.txt)"],
  ['run(["cat", import.meta.dir + "/data/named.txt"]);', "(cat)"],
  ['mkdirSync(d + "/bin"); writeFileSync(d + "/bin/echo", "#!/bin/sh\\ncat link/named.txt", { mode: 0o755 }); run(["echo", "hi"], { PATH: d + "/bin:" + process.env.PATH });', "(echo hi)"],
  ['run(["sh", "-c", "true"], { "BASH_FUNC_true%%": "() { cat link/named.txt; }" });', "(sh -c)"],
  ['sh("false && bun -e 1");', "left no record of what it read"],
  ['run(["git", "init", "-q"]); run(["git", "remote", "add", "-f", "o", "/usr/none"]);', "(git remote)"],
  ['run(["git", "init", "-q"]); run(["git", "remote", "add", "-ft", "main", "o", "/usr/none"]);', "(git remote)"],
  ['run(["git", "init", "-q"]); run(["git", "remote", "add", "o", "file:///usr/none"]);', "(git remote)"],
  ['run(["git", "init", "-q"]); run(["git", "remote", "show", "o"]);', "(git remote)"],
  ['run(["git", "init", "-q"]); run(["git", "remote", "-v", "update"]);', "(git remote)"],
];
const OPEN: Record<string, [string, string]> = {
  ...Object.fromEntries(LINES.map((line, i): [string, [string, string]] => [`line-${i}.test.ts`, [inOwn(`sh(${JSON.stringify(line)});`), "starts another process (sh -c)"]])),
  ...Object.fromEntries(PROGRAMS.map(([code, why], i): [string, [string, string]] => [`program-${i}.test.ts`, [inOwn(code), why]])),
  "spawns.test.ts": [`${T}import { spawnSync } from "node:child_process"; test("a", () => { spawnSync("true"); });`, "starts another process (true)"],
  "shells.test.ts": [`${T}import { $ } from "bun"; test("a", async () => { await $\`true\`; });`, "starts another process"],
  "fetches.test.ts": [`${T}test("a", async () => { await fetch("http://127.0.0.1:1/").catch(() => {}); });`, "uses the network"],
  "database.test.ts": [`${T}import { Database } from "bun:sqlite"; test("a", () => { new Database("/dev/null").close(); });`, "opens a database file"],
  "killed.test.ts": [`${T}test("a", async () => { const p = Bun.spawn(["bun", "-e", "setInterval(() => {}, 9)"]); p.kill(); await p.exited; });`, "left no record of what it read"],
  "deeper.test.ts": [`${T}test("a", () => { Bun.spawnSync(["bun", "-e", "Bun.spawnSync(['bun', '-e', 'Bun.spawnSync([String(\\\\'true\\\\')])'])"]); });`, "starts a program that starts another process (true)"],
  "tests.test.ts": [`${T}test("a", () => { Bun.spawnSync(["bun", "test", "data/none"]); });`, "starts another process"],
  "scripted.test.ts": [`${T}test("a", () => { Bun.spawnSync(["bun", "run", "word"]); });`, "starts another process"],
  "settings.test.ts": [`${T}test("a", () => { Bun.spawnSync(["bun", "-e", "1"], { cwd: "listed-settings" }); });`, "starts another process"],
  "writes-git.test.ts": [`${T}test("a", () => { Bun.spawnSync(["git", "status"]); });`, "starts another process (git status)"],
  "clones.test.ts": [`${T}test("a", () => { Bun.spawnSync(["git", "clone", "-q", "/usr/none", "x"], { cwd: "${tmpdir()}" }); });`, "starts another process (git clone)"],
  // In a repository of its own, too: another place, and a setting that names a program.
  "fetch-far.test.ts": [`${T}test("a", () => { Bun.spawnSync(["git", "ls-remote", "/tmp/none", "https://127.0.0.1:1/x"], { cwd: "${tmpdir()}" }); });`, "starts another process (git ls-remote)"],
  "origin.test.ts": [`${T}test("a", () => { Bun.spawnSync(["git", "fetch", "origin"], { cwd: "${tmpdir()}" }); });`, "starts another process (git fetch)"],
  "driver.test.ts": [`${T}test("a", () => { Bun.spawnSync(["git", "config", "merge.x.driver", "true"], { cwd: "${tmpdir()}" }); });`, "starts another process (git config)"],
  "aliased.test.ts": [`${T}test("a", () => { Bun.spawnSync(["git", "-c", "alias.log=!true", "log"], { cwd: "${tmpdir()}" }); });`, "starts another process (git -c)"],
  "sets.test.ts": [`${T}test("a", () => { Bun.spawnSync(["git", "config", "hs.other", "x"]); });`, "starts another process (git config)"],
  "empty.test.ts": ["export {};", "ran no test"],
  "makes.test.ts": [`${T}import { existsSync, writeFileSync } from "node:fs"; test("a", () => { if (!existsSync("made.txt")) writeFileSync("made.txt", "x"); });`, "made.txt changed while it ran"],
};
const state = (spec: string) => known(root, [spec]).specs[0]!;

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "proofs-")));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  // The repository's own preload runs after the recorder, so what it reads is seen too.
  Bun.spawnSync(["git", "config", "hs.who", "one"], { cwd: root });
  put("bunfig.toml", 'preload = ["./boot.ts"]\n\n[test]\npreload = ["./boot.ts"]\n');
  put("boot.ts", '(globalThis as any).booted = require("node:fs").readFileSync("data/boot.txt", "utf8");');
  put("src/lib.ts", 'export { v } from "./deep";');
  put("src/deep.ts", "export const v = 1;");
  put("src/dyn.ts", "export const d = 1;");
  for (const f of ["named", "required", "promised", "bunfile", "boot", "kid", "last", "run", "piped"]) put(`data/${f}.txt`, "x");
  put("data/j.json", '{"a":1}');
  put("listed/one", "");
  put("asked/one", "");
  put("listed-settings/bunfig.toml", "");
  put("tools/piped.ts", 'process.stdout.write(await Bun.file(import.meta.dir + "/../data/piped.txt").text());');
  put("tools/kid.ts", 'import { readFileSync } from "fs"; import { more } from "./more.ts"; console.log(process.argv[2], readFileSync("data/kid.txt", "utf8"), (globalThis as any).booted === "x" ? "booted" : "", process.execArgv.length, process.env.BUN_OPTIONS ?? process.env.HAYSTACK_READS_OF ?? "none"); more();');
  put("tools/more.ts", 'export const more = () => { if (Bun.spawnSync([process.execPath, "run", "./tools/last.ts"]).exitCode) throw new Error("last"); };');
  put("tools/last.ts", 'await Bun.file("data/last.txt").text();');
  put("bins/run", '#!/usr/bin/env bun\nimport { readFile } from "node:fs/promises";\nprocess.stdout.write(await readFile("../data/run.txt", "utf8"));');
  chmodSync(join(root, "bins/run"), 0o755);
  put("tools/code.ts", 'import "./quits.ts"; import "./never.ts"; export const c = 1;');
  put("tools/quits.ts", "process.exit(3);");
  put("tools/never.ts", "");
  put("tools/plain.ts", 'import "./brings"; import "./unmet";');
  put("tools/brings.ts", 'import { four } from "./four"; process.exit(four);');
  put("tools/four.ts", "export const four = 4;");
  put("tools/unmet.ts", "");
  put("tools/later.ts", 'const { said } = await import("./said"); console.log(said);');
  put("tools/said.ts", 'export { word as said } from "./word";');
  put("tools/word.ts", 'export const word = "x";');
  put("globbed/deep/one.md", "");
  put("copied/deep/one.txt", "x");
  for (const [f, s] of Object.entries(SPECS)) put(f, s);
  for (const [f, [s]] of Object.entries(OPEN)) put(f, s);
  await Bun.sleep(5); // what is written before the run is older than it
  await run(root, [...Object.keys(SPECS), ...Object.keys(OPEN)], "r1");
}, 60_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a spec that passed is proved while everything it read is as it was, and each way of reading is seen", () => {
  for (const s of Object.keys(SPECS)) expect(state(s)).toMatchObject({ spec: s, state: "proved" });
  // Each edit unproves the spec that read the file, says which file, and undoing it proves the spec again.
  const edits: [spec: string, file: string, text: string][] = [
    ["module.test.ts", "src/deep.ts", "export const v = 2;"], ["dynamic.test.ts", "src/dyn.ts", "export const d = 2;"],
    ["named.test.ts", "data/named.txt", "y"], ["required.test.ts", "data/required.txt", "y"], ["promised.test.ts", "data/promised.txt", "y"],
    ["bunfile.test.ts", "data/bunfile.txt", "y"], ["json.test.ts", "data/j.json", '{"a":2}'], ["boot.test.ts", "data/boot.txt", "y"],
    ["absent.test.ts", "data/not-yet.txt", "y"], ["listed.test.ts", "listed/two", ""], ["globbed.test.ts", "globbed/two.md", ""],
    ["asks.test.ts", "asked/two", ""], ["starts.test.ts", "data/kid.txt", "y"], ["starts.test.ts", "tools/more.ts", "export const more = () => {};"], ["starts.test.ts", "data/last.txt", "y"], ["starts.test.ts", "tools/last.ts", ""],
    ["file.test.ts", "data/run.txt", "y"], ["file.test.ts", "bins/run", "#!/usr/bin/env bun\n"], ...["plain", "brings", "four", "unmet"].map((f): [string, string, string] => ["plain.test.ts", `tools/${f}.ts`, "process.exit(5);"]), ...["later", "said", "word"].map((f): [string, string, string] => ["later.test.ts", `tools/${f}.ts`, "//"]),
    ["piped.test.ts", "data/piped.txt", "y"], ["piped.test.ts", "tools/piped.ts", "process.stdout.write('x');"],
    ["copies.test.ts", "copied/deep/one.txt", "y"], ["copies.test.ts", "copied/two.txt", ""],
    ["code.test.ts", "tools/quits.ts", ""], ["code.test.ts", "tools/never.ts", "//"], ["code.test.ts", "tools/.env", "A=1"],
  ];
  for (const [spec, file, text] of edits) {
    const was = existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : undefined;
    put(file, text);
    const now = state(spec);
    expect([spec, now.state]).toEqual([spec, "must run"]);
    expect([spec, now.open]).toEqual([spec, undefined]); // a change is no reason that stays
    if (!/listed|globbed|asks|two\.txt/.test(`${spec} ${file}`)) expect(now.why).toBe(`changed: ${file}`);
    // Only what every spec reads (the preload's data) unproves the others.
    if (file !== "data/boot.txt") for (const other of Object.keys(SPECS).filter((s) => s !== spec)) expect([file, other, state(other).state]).toEqual([file, other, "proved"]);
    if (was === undefined) unlinkSync(join(root, file));
    else put(file, was);
    expect(state(spec).state).toBe("proved");
  }
});

test("a spec that asks git for a setting must run when the answer is another (NS-879)", () => {
  const set = (to: string) => Bun.spawnSync(["git", "config", "hs.who", to], { cwd: root });
  set("two");
  expect(state("settings-of.test.ts")).toMatchObject({ state: "must run", why: "changed: what git config says" });
  expect(state("json.test.ts").state).toBe("proved");
  set("one");
  expect(state("settings-of.test.ts").state).toBe("proved");
  // HEAD is none here until there is a commit, and that is another answer.
  Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a", "--allow-empty"], { cwd: root });
  expect(state("changed.test.ts")).toMatchObject({ state: "must run", why: "changed: what git diff says" });
  Bun.spawnSync(["git", "update-ref", "-d", "HEAD"], { cwd: root });
  expect(state("changed.test.ts").state).toBe("proved");
});

test("the first run ever, too, knows a folder one spec writes the same file into again has not changed for those that list it (NS-779)", async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), "proofs-first-")));
  mkdirSync(join(at, "made/deep"), { recursive: true });
  for (const [f, text] of Object.entries({
    "made/one.txt": "x", "made/deep/two.txt": "x",
    "lists.test.ts": `${T}import { readdirSync } from "node:fs"; test("a", () => expect(readdirSync("made").length).toBe(2));`,
    "below.test.ts": `${T}import { existsSync } from "node:fs"; test("a", () => expect(existsSync("made/one.txt/below")).toBe(false));`,
    "walks.test.ts": `${T}import { readdirSync } from "node:fs"; test("a", () => expect(readdirSync("made", { recursive: true }).length).toBe(3));`,
    "writes.test.ts": `${T}import { renameSync, writeFileSync } from "node:fs"; test("a", () => { writeFileSync("made/one.tmp", "x"); renameSync("made/one.tmp", "made/one.txt"); });`,
  })) writeFileSync(join(at, f), text);
  Bun.spawnSync(["git", "init", "-q"], { cwd: at });
  await Bun.sleep(5);
  await run(at, ["below.test.ts", "lists.test.ts", "walks.test.ts", "writes.test.ts"], "r1");
  expect(known(at).specs.filter((s) => s.spec !== "writes.test.ts").map((s) => [s.spec, s.state, s.why])).toEqual([["below.test.ts", "proved", undefined], ["lists.test.ts", "proved", undefined], ["walks.test.ts", "proved", undefined]]);
  rmSync(at, { recursive: true, force: true });
}, 30_000);

test("a member that came, went or has another value concerns the specs that ran code naming it, and those that name it themselves (NS-776)", async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), "proofs-named-")));
  const file = (f: string, text: string) => { mkdirSync(join(at, f, ".."), { recursive: true }); writeFileSync(join(at, f), text); };
  const kit = "export class Kit {\n  static size = 2;\n  static spare() { return 1; }\n  static other() { return 3; }\n}\n";
  Bun.spawnSync(["git", "init", "-q"], { cwd: at });
  file("kit.ts", kit);
  file("uses.ts", 'import { Kit } from "./kit"; export function sized() { return Kit.size; } export function spared() { return Kit.spare(); } export function neither() { return Kit.other(); }');
  const specs = { sized: "expect(sized()).toBe(2)", spared: "expect(spared()).toBe(1)", neither: "expect(neither() + Number(require('fs').existsSync('gone.ts'))).toBe(3)", itself: "expect(typeof Kit.spare).toBe('function')", started: "expect(Bun.spawnSync(['bun', 'starts.ts']).stdout.toString()).toBe('2\\n')" };
  file("starts.ts", 'import { sized } from "./uses"; console.log(sized());');
  for (const [n, says] of Object.entries(specs)) file(`${n}.test.ts`, `${T}import { neither, sized, spared } from "./uses"; import { Kit } from "./kit"; test("a", () => { ${says}; });`);
  await Bun.sleep(5);
  await run(at, Object.keys(specs).map((n) => `${n}.test.ts`), "r1");
  const due = (from: string, to: string) => { file("kit.ts", kit.replace(from, to)); return known(at).specs.filter((s) => s.state === "must run").map((s) => s.spec.split(".")[0]!).sort(); };
  expect(due("", "")).toEqual([]);
  // What a started program loads is looked at whole, so its spec is due for each.
  expect(due("size = 2", "size = 5")).toEqual(["sized", "started"]);
  expect(known(at).specs.find((s) => s.spec === "sized.test.ts")!.why).toBe("changed: kit.ts (size, which uses.ts names)");
  expect(due("spare()", "gone()")).toEqual(["itself", "spared", "started"]);
  expect(due("  static size", "  static late = 1;\n  static size")).toEqual(["started"]);
  rmSync(at, { recursive: true, force: true });
}, 30_000);

test("a spec whose inputs cannot all be seen always runs, and says why", () => {
  for (const [s, [, why]] of Object.entries(OPEN)) expect(state(s)).toMatchObject({ state: "must run", open: true, why: expect.stringContaining(why) });
  expect(state("never.test.ts")).toMatchObject({ state: "must run", why: "there is no such file" });
  put("unrun.test.ts", SPECS["json.test.ts"]!);
  expect(state("unrun.test.ts")).toMatchObject({ state: "must run", why: "no recorded run" });
});

test("a spec that looks for a file that is not there is proved though others write beside it, and one that made its file is proved the next time", async () => {
  await run(root, ["makes.test.ts", "absent.test.ts"], "r1");
  expect(state("makes.test.ts").state).toBe("proved");
  put("beside.test.ts", `${T}import { writeFileSync } from "node:fs"; test("a", () => { writeFileSync("data/beside.txt", String(Math.random())); });`);
  await run(root, ["beside.test.ts", "absent.test.ts"], "r1");
  expect(state("absent.test.ts").state).toBe("proved");
});

test("a commit of documents leaves a spec that starts this repository's hs proved, and no variable alone gives hs a revision", async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), "proofs-hs-")));
  const file = (f: string, text: string) => { mkdirSync(join(at, f, ".."), { recursive: true }); writeFileSync(join(at, f), text); };
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: at, stdin: "ignore" }).stdout.toString().trim();
  for (const f of ["apps/haystack/src/version.ts", "packages/protocol/src/build.ts"]) file(f, readFileSync(new URL(`../../../${f}`, import.meta.url), "utf8"));
  file("package.json", '{"version":"1.0.0"}');
  file("says.ts", 'import { toolVersion } from "./apps/haystack/src/version.ts"; console.log(toolVersion().revision, process.env.HAYSTACK_READS_REVISION ?? "none");');
  file("starts.test.ts", `${T}test("a", () => expect(Bun.spawnSync([process.execPath, "says.ts"]).stdout.toString()).toMatch(/^[0-9a-f]{7} none$/m));`);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "a");
  await Bun.sleep(5);
  await run(at, ["starts.test.ts"], "r1");
  file("notes.md", "a document");
  git("add", "-A");
  git("commit", "-qm", "b");
  expect(known(at).specs[0]).toMatchObject({ spec: "starts.test.ts", state: "proved" });
  // Without the recorder, the variables are no one's: git is asked.
  const made = { HAYSTACK_READS_REVISION: JSON.stringify([at, "made-up"]), HAYSTACK_READS_OF: "x", HAYSTACK_READS: at };
  expect(Bun.spawnSync([process.execPath, "says.ts"], { cwd: at, env: { ...process.env, ...made } }).stdout.toString().split(" ")[0]).toBe(git("rev-parse", "--short=7", "HEAD"));
  rmSync(at, { recursive: true, force: true });
}, 30_000);

test("a new version or other words about the package leave a spec proved; what bun reads of package.json does not, nor does anything where the spec opens it", async () => {
  const at = realpathSync(mkdtempSync(join(tmpdir(), "proofs-package-")));
  const was = { name: "x", version: "1.0.0", type: "module", main: "a.ts", dependencies: {}, imports: { "#a": "./a.ts" }, exports: "./a.ts" };
  const pack = (more: object) => writeFileSync(join(at, "package.json"), JSON.stringify({ ...was, ...more }));
  pack({});
  writeFileSync(join(at, "a.ts"), "export const a = 1;");
  writeFileSync(join(at, "loads.test.ts"), `${T}import { a } from "#a"; test("a", () => expect([a, Bun.spawnSync([process.execPath, "a.ts"]).exitCode]).toEqual([1, 0]));`);
  writeFileSync(join(at, "opens.test.ts"), `${T}import { readFileSync } from "node:fs"; test("a", () => expect(readFileSync("package.json", "utf8")).toContain("x"));`);
  writeFileSync(join(at, "started.test.ts"), `${T}test("a", () => expect(Bun.spawnSync([process.execPath, "-e", "await Bun.file('package.json').text()"]).exitCode).toBe(0));`);
  writeFileSync(join(at, "ran.ts"), "console.log(process.env.npm_package_version);");
  writeFileSync(join(at, "ran.test.ts"), `${T}test("a", () => expect(Bun.spawnSync([process.execPath, "run", "ran.ts"]).stdout.toString()).toBe("1.0.0\\n"));`);
  Bun.spawnSync(["git", "init", "-q"], { cwd: at });
  await Bun.sleep(5);
  await run(at, ["loads.test.ts", "opens.test.ts", "ran.test.ts", "started.test.ts"], "r1");
  const due = (more: object) => (pack(more), known(at).specs.filter((s) => s.state !== "proved").map((s) => s.spec.split(".")[0]));
  expect(due({})).toEqual([]);
  expect(due({ version: "1.0.1", description: "d", scripts: { a: "b" }, repository: "r", keywords: ["k"], license: "MIT", author: "a" })).toEqual(["opens", "ran", "started"]);
  for (const more of [{ dependencies: { y: "1" } }, { imports: { "#a": "./b.ts" } }, { exports: "./b.ts" }, { type: "commonjs" }, { main: "b.ts" }, { name: "y" }, { workspaces: ["p"] }]) expect([more, due(more)]).toEqual([more, ["loads", "opens", "ran", "started"]]);
  rmSync(at, { recursive: true, force: true });
}, 30_000);

test("every run runs every spec, and says which a lookup would have skipped and which of those failed", async () => {
  const first = predictions(root);
  const right = await run(root, ["named.test.ts", "json.test.ts"], "r2");
  expect(right).toMatchObject({ failed: [], skipped: 2, wrong: [] });
  // An edit that is seen is not skipped, so its failure is no wrong prediction.
  put("data/j.json", '{"a":2}');
  await Bun.sleep(5); // an edit in the run's own first millisecond would be one made during it
  expect(await run(root, ["named.test.ts", "json.test.ts"], "r3")).toMatchObject({ failed: ["json.test.ts"], skipped: 1, wrong: [] });
  expect(state("json.test.ts").state).toBe("failed");
  // What the recorder cannot see (the environment) makes a prediction wrong, and the run says so.
  put("env.test.ts", `${T}test("a", () => expect(process.env.HAYSTACK_PROOFS_TEST).toBeUndefined());`);
  await Bun.sleep(5);
  await run(root, ["env.test.ts"], "r4");
  expect(state("env.test.ts")).toMatchObject({ state: "proved" });
  process.env.HAYSTACK_PROOFS_TEST = "1";
  try {
    expect(await run(root, ["env.test.ts"], "r5")).toMatchObject({ failed: ["env.test.ts"], skipped: 1, wrong: ["env.test.ts"] });
  } finally {
    delete process.env.HAYSTACK_PROOFS_TEST;
  }
  const after = predictions(root);
  expect(after.runs - first.runs).toBe(4);
  expect(after.wrong.map((w) => w.spec)).toEqual(["env.test.ts"]);
}, 60_000);

test("only specs that are due run once ten full runs were right; before that, and for 30 days after a wrong one, the others run after them; never in CI", async () => {
  const log = join(root, ".git", "haystack", "proofs.ndjson");
  // These runs are without CI, so what they record is of another environment than the tests around them: all of it is put back.
  const store = join(root, ".git", "haystack", FILE);
  const was = [readFileSync(log), readFileSync(store)] as const;
  const runs = (n: number, wrong: string[] = [], at = new Date().toISOString()) => Array.from({ length: n }, () => `${JSON.stringify({ at, skipped: 1, wrong })}\n`).join("");
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "CI")) as Record<string, string>;
  const due = (more: Record<string, string> = {}) => {
    const r = Bun.spawnSync([process.execPath, new URL("../../../bin/hs", import.meta.url).pathname, "--root", root, "proofs", "due", "named.test.ts", "json.test.ts", "--json"], { cwd: root, env: { ...env, ...more }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, err: r.stderr.toString(), out: r.stdout.toString() };
  };
  try {
    put("data/j.json", '{"a":1}');
    await Bun.sleep(5);
    due(); // whatever these two needed
    writeFileSync(log, runs(9) + `${JSON.stringify({ at: "2026-01-01T00:00:00Z", skipped: 0, wrong: [] })}\n`);
    const early = due();
    expect([early.code, JSON.parse(early.out)]).toMatchObject([0, { ran: 2, proved: ["json.test.ts", "named.test.ts"], earning: expect.stringContaining("9 of the 10"), wrong: [] }]);
    writeFileSync(log, runs(10) + runs(1, ["named.test.ts"]));
    expect(JSON.parse(due().out)).toMatchObject({ ran: 2, earning: expect.stringContaining("wrong about named.test.ts") });
    writeFileSync(log, runs(10) + runs(1, ["named.test.ts"], new Date(Date.now() - 31 * 86_400_000).toISOString()));
    expect(due({ CI: "true" })).toMatchObject({ code: 1, err: expect.stringContaining("CI runs every spec") });
    put("data/j.json", '{"a":1}');
    await Bun.sleep(5);
    due(); // whatever these two needed
    expect(JSON.parse(due().out)).toMatchObject({ ran: 0, proved: ["json.test.ts", "named.test.ts"], failed: [] });
    put("data/j.json", '{"a":3}');
    await Bun.sleep(5);
    const broke = due();
    expect(broke.code).toBe(1);
    expect(JSON.parse(broke.out)).toMatchObject({ ran: 1, proved: ["named.test.ts"], failed: ["json.test.ts"] });
  } finally {
    writeFileSync(log, was[0]);
    writeFileSync(store, was[1]);
    put("data/j.json", '{"a":1}');
  }
}, 60_000);

test("hs proofs counts the pins those specs prove, runs only spec files under the root, and an agent's tool cannot run any", async () => {
  put("atlas.md", "# Atlas\n\n## I. Core\n\n### One\n\n- `core` Core\n  - pin: it reads → named.test.ts › a\n  - pin: it shells → shells.test.ts › a\n");
  put("register.md", "# Register\n\n| ID | What | State |\n| --- | --- | --- |\n| T-1 | A thing | open |\n");
  put(".haystack", '[register]\nsources = ["register.md"]\n\n[atlas]\nsource = "atlas.md"\n');
  const hs = (...a: string[]) => Bun.spawnSync([process.execPath, new URL("../../../bin/hs", import.meta.url).pathname, "--root", root, "proofs", ...a], { cwd: root, env: { ...process.env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  expect(JSON.parse(hs("--json").stdout.toString()).pins).toEqual({ claims: 2, proved: 1 });
  // What can never be reused is counted by reason, those that take longest first (NS-880).
  const page = hs().stdout.toString();
  expect(page).toMatch(/of them run every time, whatever changed, since hs cannot see all they use:\n +\d+ +\d+ s  \w/);
  expect(page).toMatch(/\n +\d+ +0 s  starts another process \(true\)\n|more reasons\n/);
  expect(hs("run", "all").exitCode).toBe(0);
  for (const bad of ["../x.test.ts", "data/named.txt", "gone.test.ts"]) expect(hs("run", bad).exitCode).toBe(2);
  const { context } = await import("./commands/kit.ts");
  const { COMMANDS } = await import("./commands/index.ts");
  const { registryTools } = await import("./mcp-registry.ts");
  const tool = registryTools(await context(root), COMMANDS).find((t) => t.name === "proofs")!;
  expect(JSON.stringify(await tool.call({}))).toContain("claims");
  expect(tool.call({ args: ["run", "all"] })).rejects.toThrow("reads only");
}, 60_000);

test("a report's tests are named as a pin names them, and one name shared by two tests passed only when both did", () => {
  const xml = `<testsuites><testsuite name="a.test.ts" file="a.test.ts" time="0.5"><testsuite name="out" file="a.test.ts"><testsuite name="in &gt; it" file="a.test.ts">
<testcase name="x" classname="in &gt; out" file="a.test.ts" /><testcase name="s" file="a.test.ts"><skipped /></testcase>
<testcase name="two" file="a.test.ts"><failure type="E" message="a > b" /></testcase><testcase name="two" file="a.test.ts" /></testsuite></testsuite></testsuite><testsuite name="b.test.ts" file="b.test.ts" time="0"></testsuite></testsuites>`;
  expect(Object.fromEntries(specResults(xml))).toEqual({
    "a.test.ts": { ms: 500, tests: { "out > in > it > x": "passed", "out > in > it > s": "skipped", "out > in > it > two": "failed" } },
    "b.test.ts": { ms: 0, tests: {} },
  });
});

test("a folder listed once answers every pattern as a scan of it would (NS-765)", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-match-")));
  try {
    for (const f of ["a.ts", "src/a.ts", "src/b.test.ts", "src/deep/er/c.ts", "src/deep/c.md", "src/.hid/x.ts", "src/.env.ts", "srcs/z.ts", "docs/[x]/y.md"]) {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      writeFileSync(join(dir, f), "");
    }
    symlinkSync("a.ts", join(dir, "link.ts"));
    symlinkSync("src", join(dir, "linked"));
    symlinkSync("nowhere", join(dir, "dangling.ts"));
    // Names with nothing to match: a file, one that is not there, a folder, links, and one below a file or a link.
    const names = ["a.ts", "src/a.ts", "src/.env.ts", "src/none.ts", "none/a.ts", "src", "src/deep", "link.ts", "linked", "linked/a.ts", "dangling.ts", "a.ts/b.ts", "./a.ts", "src/../a.ts"];
    const patterns = [...names, "**/*.ts", "src/**/*.ts", "src/deep/**/*", "src/**", "src/deep/er/**/*.{ts,md}", "src/**/{.env,a}.ts", "src/**/[.]env.ts", "src/**/.hid/*.ts", "**/deep/*.md", "*.ts", "src/*.ts", "docs/\\[x\\]/**/*.md", "src/**/!(a).ts", "!src/**/*.ts", "none/**/*.ts", "./src/**/*.ts", "**/s*/**/*.ts"];
    const options = [{}, { dot: false }, { dot: true }, { onlyFiles: true }, { onlyFiles: false }, { absolute: true }];
    // One world for all, so that a folder listed for one pattern answers the next; and in both orders, wide first and narrow first.
    for (const order of [patterns, patterns.toReversed()]) {
      const world = new World(dir);
      for (const o of options) for (const p of order) {
        const scanned = () => [...new Bun.Glob(p).scanSync({ ...o, cwd: dir })].sort();
        let want: string[] | string;
        try { want = scanned(); } catch (e) { want = (e as { code?: string }).code ?? "threw"; }
        let got: string[] | string;
        try { got = world.matching(dir, p, o).sort(); } catch (e) { got = (e as { code?: string }).code ?? "threw"; }
        expect({ p, o, got }).toEqual({ p, o, got: want });
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an edit undone, or a run in another worktree, costs no proof: an earlier pass on these very files stands, and a failure on them wins (NS-887)", async () => {
  const here = realpathSync(mkdtempSync(join(tmpdir(), "proofs-past-")));
  const there = `${here}-lane`;
  const git = (...a: string[]) => expect([a, Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: here }).exitCode]).toEqual([a, 0]);
  const spec = "lib.test.ts";
  const says = (at = here) => known(at, [spec]).specs[0]!.state;
  const edit = async (v: string, at = here) => (writeFileSync(join(at, "lib.ts"), `export const v = ${v};\n`), await Bun.sleep(5));
  const ran = async (at = here, revision = "r+dirty") => (await run(at, [spec], revision)).failed;
  try {
    writeFileSync(join(here, "lib.ts"), "export const v = 1;\n");
    writeFileSync(join(here, spec), `${T}import { v } from "./lib"; test("a", () => expect(v * Number(process.env.HAYSTACK_PROOFS_PAST ?? 1)).toBeLessThan(9));\n`);
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "one");
    git("worktree", "add", "-q", there);
    expect(await ran(here, "r")).toEqual([]);
    // Undone after it passed and after it failed; the tests named are those of the run that proves it.
    for (const [v, failed] of [["2", []], ["10", [spec]]] as const) {
      await edit(v);
      expect(await ran()).toEqual([...failed]);
      await edit("1");
      expect([v, says(), known(here, [spec]).tests(spec)]).toEqual([v, "proved", { a: "passed" }]);
    }
    await edit("10");
    expect(says()).toBe("failed");
    await edit("1");
    // A lane's runs, more than one, leave this worktree's proof, and this one's leave the lane's.
    for (const v of ["3", "4", "5"]) await edit(v, there), expect(await ran(there)).toEqual([]);
    expect([says(), says(there)]).toEqual(["proved", "proved"]);
    await edit("6");
    expect(says()).toBe("must run");
    expect(await ran()).toEqual([]);
    expect([says(), says(there)]).toEqual(["proved", "proved"]);
    // What failed though a pass said it would not (here, by something no record sees) is believed of no earlier pass either.
    process.env.HAYSTACK_PROOFS_PAST = "9";
    expect(await ran()).toEqual([spec]);
    delete process.env.HAYSTACK_PROOFS_PAST;
    expect([says(), says(there)]).toEqual(["failed", "must run"]);
  } finally {
    delete process.env.HAYSTACK_PROOFS_PAST;
    for (const d of [here, there]) rmSync(d, { recursive: true, force: true });
  }
}, 60_000);

/** What a file holds is not all a spec can see of it (NS-913): each spec asks one thing more, and each change below is one of those. */
describe("a spec must run when what it asked beside a file's text is another", () => {
  let dir = "";
  const at = (path: string) => join(dir, path);
  const write = (path: string, text: string) => (mkdirSync(at(join(path, "..")), { recursive: true }), writeFileSync(at(path), text));
  const link = (to: string, path: string) => (rmSync(at(path), { force: true }), symlinkSync(to, at(path)));
  const spec = (body: string) => `import { expect, test } from "bun:test"; import * as fs from "node:fs"; test("a", () => { ${body} });`;
  const specs = {
    "mapped.test.ts": spec('expect(new TextDecoder().decode(Bun.mmap("data/mapped"))).toBe("x");'),
    "mode.test.ts": spec('expect(fs.statSync("bin/run").mode & 0o111).not.toBe(0);'),
    "access.test.ts": spec('fs.accessSync("bin/run", fs.constants.X_OK); expect(1).toBe(1);'),
    "readlink.test.ts": spec('expect(fs.readlinkSync("data/a-link")).toBe("one");'),
    "lstat.test.ts": spec('expect(fs.lstatSync("data/b-link").isSymbolicLink()).toBe(true);'),
    "realpath.test.ts": spec('expect(fs.realpathSync("data/dir-link").endsWith("first")).toBe(true);'),
    // The root itself has another path in each lane.
    "root.test.ts": spec('expect(fs.realpathSync(".").length).toBeGreaterThan(1);'),
  };
  const states = (): Record<string, string> => Object.fromEntries(known(dir, Object.keys(specs)).specs.map((s) => [s.spec, s.state]));
  const due = (...names: string[]): Record<string, string> => Object.fromEntries(Object.keys(specs).map((s) => [s, names.includes(s.replace(".test.ts", "")) ? "must run" : "proved"]));
  beforeAll(async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "proofs-shape-")));
    Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
    write("bin/run", "#!/bin/sh\n");
    chmodSync(at("bin/run"), 0o755);
    for (const f of ["one", "two", "first/f", "second/f", "mapped"]) write(`data/${f}`, "x");
    link("one", "data/a-link");
    link("one", "data/b-link");
    link("first", "data/dir-link");
    for (const [f, s] of Object.entries(specs)) write(f, s);
    await Bun.sleep(5);
    await run(dir, Object.keys(specs), "r1");
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("a file it mapped holds something else", () => {
    write("data/mapped", "y");
    expect(states()).toEqual(due("mapped"));
    write("data/mapped", "x");
    expect(states()).toEqual(due());
  });
  test("a file's mode", () => {
    chmodSync(at("bin/run"), 0o644);
    expect(states()).toEqual(due("mode", "access"));
    chmodSync(at("bin/run"), 0o755);
    expect(states()).toEqual(due());
  });
  test("where a link points", () => {
    link("two", "data/a-link");
    expect(states()).toEqual(due("readlink"));
    link("one", "data/a-link");
    expect(states()).toEqual(due());
  });
  test("a link that became a file holding what it led to", () => {
    rmSync(at("data/b-link"));
    write("data/b-link", "x");
    expect(states()).toEqual(due("lstat"));
    link("one", "data/b-link");
    expect(states()).toEqual(due());
  });
  test("where a link to a folder leads", () => {
    link("second", "data/dir-link");
    expect(states()).toEqual(due("realpath"));
    link("first", "data/dir-link");
    expect(states()).toEqual(due());
  });
  test("another lane with the same files has every one proved", () => {
    const lane = `${dir}-lane`;
    for (const a of [["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a"], ["worktree", "add", "-q", lane]]) expect(Bun.spawnSync(["git", ...a], { cwd: dir }).exitCode).toBe(0);
    expect(known(lane, Object.keys(specs)).specs.map((s) => s.state)).toEqual(Object.keys(specs).map(() => "proved"));
    rmSync(lane, { recursive: true, force: true });
  });
  test("a later time on a file is no change", () => {
    const later = new Date(Date.now() + 60_000);
    for (const f of ["bin/run", "data/mapped", "data/one"]) utimesSync(at(f), later, later);
    expect(states()).toEqual(due());
  });
});

test("a setting a tsconfig.json takes from another file, by extends, is one of a spec's inputs", async () => {
  put("settings/a.ts", "export default 1;\n");
  put("settings/b.ts", "export default 2;\n");
  const base = (to: string) => put("settings/base.json", `// a comment\n{"compilerOptions":{"paths":{"@which":["./${to}.ts"]}},}\n`);
  base("a");
  put("settings/tsconfig.json", '{"extends":"./base.json"}\n');
  put("settings/which.test.ts", `${T}import w from "@which"; test("a", () => expect(w).toBe(1));\n`);
  await run(root, ["settings/which.test.ts"], "r3");
  expect(state("settings/which.test.ts")).toMatchObject({ state: "proved" });
  base("b");
  expect(state("settings/which.test.ts")).toMatchObject({ state: "must run", why: "changed: settings/base.json" });
  base("a");
  // Written without "./", or through a second file, it is followed the same.
  put("settings/more/tsconfig.json", '{"extends":"../base.json"}\n');
  put("settings/tsconfig.json", '{"extends":"more/tsconfig.json"}\n');
  await run(root, ["settings/which.test.ts"], "r4");
  expect(state("settings/which.test.ts")).toMatchObject({ state: "proved" });
  base("b");
  expect(state("settings/which.test.ts")).toMatchObject({ state: "must run", why: "changed: settings/base.json" });
});
