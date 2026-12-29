import { afterAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digest, withCompiled } from "./compiled-hs.ts";

const HOME = join(import.meta.dir, "..");
const dir = mkdtempSync(join(tmpdir(), "compiled-hs-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the suite's compiled hs is kept under a digest of what it is built from: a changed, added or renamed source is another binary, a test is not (NS-675)", () => {
  for (const f of ["packages", "scripts/build-hs.ts", "package.json"]) cpSync(join(HOME, f), join(dir, f), { recursive: true, filter: (p) => !p.includes("node_modules") });
  mkdirSync(join(dir, "apps/haystack/src"), { recursive: true });
  const put = (f: string, text: string) => writeFileSync(join(dir, "apps/haystack/src", f), text);
  put("cli.ts", "1");
  const at = () => digest(dir, "0.1.0 abc");
  const seen = [at()];
  put("cli.test.ts", "a test");
  expect(at()).toBe(seen[0]!);
  for (const change of [() => put("cli.ts", "2"), () => put("more.md", "text"), () => (rmSync(join(dir, "apps/haystack/src/more.md")), put("other.md", "text")), () => writeFileSync(join(dir, "packages/x.ts"), "")]) {
    change();
    seen.push(at());
  }
  seen.push(digest(dir, "0.1.0 abc+dirty"));
  expect(new Set(seen).size).toBe(seen.length);
});

test("only this checkout's hs started by bun is replaced; its wrapper, other programs and other checkouts are not", () => {
  const bun = process.execPath;
  expect(withCompiled([bun, join(HOME, "apps/haystack/src/cli.ts"), "next"], "/hs")).toEqual(["/hs", "next"]);
  expect(withCompiled([bun, join(import.meta.dir, "../bin/hs"), "--root", "/r"], "/hs")).toEqual(["/hs", "--root", "/r"]);
  for (const argv of [[join(HOME, "bin/hs")], [bun, "/elsewhere/apps/haystack/src/cli.ts"], [bun, "test"], ["git", "status"], [bun]]) expect(withCompiled(argv, "/hs")).toEqual(argv);
});

test("in the parallel suite a test's hs is the compiled one; run alone, it is the source (NS-675)", () => {
  // A program's own name for itself: bun for the source, the binary's path for the compiled.
  const child = Bun.spawn([process.execPath, join(HOME, "apps/haystack/src/cli.ts"), "kernel"], { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
  const said = Bun.spawnSync(["ps", "-ww", "-o", "command=", "-p", String(child.pid)]).stdout.toString();
  child.kill();
  expect(said).toStartWith(process.env.BUN_TEST_WORKER_ID ? `${process.env.NEEDLESTACK_COMPILED_HS} kernel` : `${process.execPath} `);
  if (process.env.BUN_TEST_WORKER_ID) expect(process.env.NEEDLESTACK_COMPILED_HS).toContain(`needlestack-hs/${digest()}/`);
});

test("a build leaves nothing in the repository, not even while it runs: another part of a gate may ask then whether the tree is clean (NS-1005)", async () => {
  const p = Bun.spawn([process.execPath, "scripts/build-hs.ts", "--out", join(dir, "built")], { cwd: HOME, stdout: "ignore", stderr: "ignore" });
  const seen = new Set<string>();
  let looks = 0;
  for (; p.exitCode === null; looks++) {
    for (const f of readdirSync(HOME)) if (f.endsWith(".bun-build")) seen.add(f);
    await Bun.sleep(1);
  }
  expect([p.exitCode, [...seen], existsSync(join(dir, "built/hs"))]).toEqual([0, [], true]);
  expect(looks).toBeGreaterThan(10);
}, 30_000);
