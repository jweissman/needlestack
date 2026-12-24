import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { known, run } from "./proofs.ts";

// NS-777: a spec is proved only while every module of the programs it starts is as it was, however the program names them.
let root = "";
const put = (path: string, text: string) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const v = (n: string, x = 1) => `export const ${n} = ${x};`;
const log = (from: string, n = "a") => `import { ${n} } from "${from}"; console.log(${n});`;
type Case = { files: Record<string, string>; breaks: Record<string, string>; out?: string; code?: number };
// Each program is main.ts in tools/<name>/; each of its breaks, alone, makes its spec fail. A break of a file not listed adds it.
const CASES: Record<string, Case> = {
  depths: { files: { "main.ts": log("./a"), "a.ts": 'import { b } from "./sub/b"; export const a = b;', "sub/b.ts": 'import { c } from "../c"; export const b = c;', "c.ts": v("c") }, breaks: { "a.ts": v("a", 2), "sub/b.ts": v("b", 2), "c.ts": v("c", 2) } },
  reexports: { files: { "main.ts": 'import { a, b } from "./all"; console.log(a + b - 1);', "all.ts": 'export * from "./a"; export { b } from "./b";', "a.ts": v("a"), "b.ts": v("b") }, breaks: { "all.ts": `${v("a", 2)} ${v("b")}`, "a.ts": v("a", 2), "b.ts": v("b", 2) } },
  kinds: { files: { "main.ts": 'import { a } from "./view"; import { b } from "./old"; import { c } from "./part"; import { d } from "./named.js"; console.log(a + b + c + d - 3);', "view.tsx": v("a"), "old.js": v("b"), "part.jsx": v("c"), "named.ts": v("d") }, breaks: { "view.tsx": v("a", 2), "old.js": v("b", 2), "part.jsx": v("c", 2), "named.ts": v("d", 2) } },
  index: { files: { "main.ts": log("./dir"), "dir/index.ts": 'export { a } from "./leaf";', "dir/leaf.ts": v("a") }, breaks: { "dir/index.ts": v("a", 2), "dir/leaf.ts": v("a", 2) } },
  paths: { files: { "main.ts": log("@lib/a"), "lib/a.ts": 'export { a } from "@lib/b";', "lib/b.ts": v("a") }, breaks: { "lib/a.ts": v("a", 2), "lib/b.ts": v("a", 2) } },
  requires: { files: { "main.ts": 'console.log(require("./a").a + require("./conf").n - 1);', "a.ts": 'export const a = require("./b").b;', "b.cjs": "exports.b = 1;", "conf.json": '{"n":1}' }, breaks: { "a.ts": v("a", 2), "b.cjs": "exports.b = 2;", "conf.json": '{"n":2}' } },
  literal: { files: { "main.ts": 'console.log((await import("./a")).a);', "a.ts": 'export { a } from "./b";', "b.ts": v("a") }, breaks: { "a.ts": v("a", 2), "b.ts": v("a", 2) } },
  computed: { files: { "main.ts": 'const n = ["a"].join(""); console.log((await import(`./${n}`)).a);', "a.ts": 'export { a } from "./b";', "b.ts": v("a") }, breaks: { "a.ts": v("a", 2), "b.ts": v("a", 2) } },
  preload: { files: { "main.ts": "console.log((globalThis as any).pre);" }, breaks: { "../../pre/boot.ts": "(globalThis as any).pre = 2;", "../../pre/dep.ts": v("dep", 2) } },
  exits: { files: { "main.ts": 'import "./quits"; import { n } from "./never"; console.log(n);', "quits.ts": 'import { c } from "./code"; process.exit(c);', "code.ts": v("c", 3), "never.ts": v("n") }, out: "", code: 3, breaks: { "quits.ts": "process.exit(4);", "code.ts": v("c", 4), "never.ts": v("other") } },
  lazyExit: { files: { "main.ts": 'await import("./a");', "a.ts": 'const { c } = require("./b"); console.log(c); process.exit(0);', "b.ts": v("c") }, breaks: { "a.ts": "process.exit(0);", "b.ts": v("c", 2) } },
  throws: { files: { "main.ts": 'import "./boom";', "boom.ts": 'import { m } from "./msg"; console.log(m); throw new Error("boom");', "msg.ts": v("m") }, code: 1, breaks: { "boom.ts": 'console.log(1);', "msg.ts": v("m", 2) } },
  child: { files: { "main.ts": 'const r = Bun.spawnSync([process.execPath, import.meta.dir + "/kid.ts"]); process.stdout.write(r.stdout);', "kid.ts": log("./a"), "a.ts": 'export { a } from "./b";', "b.ts": v("a") }, breaks: { "kid.ts": "console.log(2);", "a.ts": v("a", 2), "b.ts": v("a", 2) } },
  // A new file that bun takes before the one it took is a change to what the program loads.
  shadows: { files: { "main.ts": 'import { a } from "./a"; import { b } from "./dir"; console.log(a + b - 1);', "a.ts": v("a"), "dir/index.ts": v("b") }, breaks: { "a.tsx": v("a", 2), "dir.ts": v("b", 2) } },
};
const names = Object.keys(CASES);
const spec = (n: string) => `${n}.test.ts`;
const at = (n: string, file: string) => join("tools", n, file);
const state = (n: string) => known(root, [spec(n)]).specs[0]!.state;
const passes = (n: string) => Bun.spawnSync([process.execPath, "test", `./${spec(n)}`], { cwd: root, stdout: "ignore", stderr: "ignore" }).exitCode === 0;

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "proofs-programs-")));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  put("bunfig.toml", 'preload = ["./pre/boot.ts"]\n');
  put("pre/boot.ts", 'import { dep } from "./dep"; (globalThis as any).pre = dep;');
  put("pre/dep.ts", v("dep"));
  put("tsconfig.json", '{"compilerOptions":{"paths":{"@lib/*":["./tools/paths/lib/*"]}}}');
  for (const [n, c] of Object.entries(CASES)) {
    for (const [f, s] of Object.entries(c.files)) put(at(n, f), s);
    put(at(n, "unused.ts"), v("unused"));
    put(spec(n), `import { expect, test } from "bun:test";\ntest("a", () => { const r = Bun.spawnSync(["bun", "${at(n, "main.ts")}"]); expect([r.exitCode, r.stdout.toString()]).toEqual([${c.code ?? 0}, ${JSON.stringify(c.out ?? "1\n")}]); });`);
  }
  await Bun.sleep(5); // what is written before the run is older than it
  await run(root, names.map(spec), "r1");
}, 60_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

// NS-778: a new file that takes an import over is not seen yet. When it is, this fails, and the case joins the others.
const GAPS = ["shadows"];
const check = (n: string) => {
  expect(known(root, [spec(n)]).specs[0]).toMatchObject({ state: "proved" });
  expect(passes(n)).toBe(true);
  const wrong: string[] = [];
  const edit = (file: string, text: string, then: () => void) => {
    const was = existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : undefined;
    put(file, text);
    try {
      then();
    } finally {
      if (was === undefined) unlinkSync(join(root, file));
      else put(file, was);
    }
    if (state(n) !== "proved") wrong.push(`${file} put back: ${state(n)}`);
  };
  for (const [f, text] of Object.entries(CASES[n]!.breaks))
    edit(at(n, f), text, () => {
      if (passes(n)) wrong.push(`${f}: the break does not fail the spec`);
      if (state(n) !== "must run") wrong.push(`${f} changed: ${state(n)}`);
    });
  edit(at(n, "unused.ts"), v("unused", 2), () => {
    if (state(n) !== "proved") wrong.push(`unused.ts changed: ${state(n)} (${known(root, [spec(n)]).specs[0]!.why})`);
  });
  expect(wrong).toEqual([]);
};
test("a program a spec starts counts with all it imports, extension or not", () => check("depths"), 30_000);
for (const n of names.slice(1)) (GAPS.includes(n) ? test.failing : test)(`${n}: proved until a module it loads changes`, () => check(n), 30_000);
