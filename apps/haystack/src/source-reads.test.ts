// NS-814: what a version of a file says is kept by its content, so a file is opened once, and an edit of any kind is seen.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importGraph } from "./boundaries.ts";
import { readSources } from "./source-reads.ts";

const N = 420;
const files = Array.from({ length: N }, (_, i) => `src/f${i}.ts`);
let root = "";
const git = (...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd: root, stderr: "pipe" });
  if (r.exitCode) throw new Error(r.stderr.toString());
};
const put = (path: string, text: string) => writeFileSync(join(root, path), text);
/** What is said of each file, and how many had to be opened. */
const look = (list = files, by = "1") => {
  let opened = 0;
  const said = readSources(root, list, "first word", by, (text) => (opened++, text.split(" ")[0]!));
  return { said, opened };
};

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "hs-reads-")));
  mkdirSync(join(root, "src"));
  files.forEach((f, i) => put(f, `w${i} is here\n`));
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "files");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a file is opened once, and again only when it says something new", () => {
  expect(look().opened).toBe(N);
  expect(look().opened).toBe(0);
  put(files[3]!, "edited now\n");
  expect(look()).toMatchObject({ opened: 1 });
  expect(look().said.get(files[3]!)).toBe("edited");
  git("add", files[3]!); // staged: git has a name for it, so it is opened a last time
  expect([look().opened, look().opened]).toEqual([1, 0]);
  put(files[3]!, "after staging\n");
  expect(look().said.get(files[3]!)).toBe("after");
  git("checkout", "-q", "HEAD", "--", files[3]!);
  expect(look()).toMatchObject({ opened: 0 });
  expect(look().said.get(files[3]!)).toBe("w3");
});

test("an edit of the same length, a file moved over another, and one git was told not to look at are all seen", () => {
  look();
  put(files[4]!, "x4 is here\n");
  expect(look().said.get(files[4]!)).toBe("x4");
  git("checkout", "-q", "HEAD", "--", files[4]!);
  renameSync(join(root, files[5]!), join(root, files[6]!));
  expect(look(files.filter((f) => f !== files[5])).said.get(files[6]!)).toBe("w5");
  git("checkout", "-q", "HEAD", "--", ".");
  git("update-index", "--assume-unchanged", files[7]!);
  put(files[7]!, "hidden edit\n");
  expect(look().said.get(files[7]!)).toBe("hidden");
  git("update-index", "--no-assume-unchanged", files[7]!);
  git("checkout", "-q", "HEAD", "--", ".");
});

test("a reader whose code changed is asked again, and few files are simply opened", () => {
  look();
  expect(look(files, "2").opened).toBe(N);
  expect(look(files.slice(0, 5), "2").opened).toBe(5);
});

test("a file that is gone is left out, and hs recon counts every source file, however many (NS-815)", async () => {
  rmSync(join(root, files[8]!));
  expect(look().said.has(files[8]!)).toBe(false);
  git("checkout", "-q", "HEAD", "--", ".");
  put("src/zz.ts", "// TODO\n".repeat(200_000));
  for (let i = 0; i < 2700; i++) put(`src/g${i}.ts`, `g${i}\n`);
  git("add", "-A");
  const { recon } = await import("./recon.ts");
  const said = await recon({ root, config: {}, runner: "test", revision: "test" });
  expect(said.largest[0]).toEqual({ path: "src/zz.ts", lines: 200_000 });
  expect(said.markers.todo).toBe(200_000);
  git("reset", "-q", "--hard");
});

test("the import graph is the same from what is kept as from the files, and follows an edit", async () => {
  put(files[0]!, 'import "./f1";\n');
  git("commit", "-qam", "an import");
  const edges = async () => (await importGraph(root, { modules: { src: "src/**" } })).map((e) => `${e.from} -> ${e.to}`);
  expect(await edges()).toEqual(["src/f0.ts -> src/f1.ts"]);
  expect(await edges()).toEqual(["src/f0.ts -> src/f1.ts"]);
  put(files[0]!, 'import "./f2";\n');
  expect(await edges()).toEqual(["src/f0.ts -> src/f2.ts"]);
});
