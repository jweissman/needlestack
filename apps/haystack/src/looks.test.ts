import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Looks } from "./looks.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-looks-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
Bun.spawnSync(["git", "init", "-q", root]);

/** A look an hour from now, when what was written here is long settled. */
const later = () => new Looks(root, Date.now() + 3_600_000);
/** The clock of some file systems ticks every few milliseconds; hs keeps nothing that moved within two seconds. */
const tick = () => Bun.sleepSync(20);

test("a folder's names are listed once and kept until one below it moves, whatever moves it (NS-782)", () => {
  mkdirSync(join(root, "a/b/c"), { recursive: true });
  mkdirSync(join(root, "beside"));
  for (const f of ["a/one.ts", "a/b/two.ts", "a/b/c/three.ts"]) writeFileSync(join(root, f), "");
  let listed = 0;
  const names = (deep: boolean) => (readdirSync(join(root, "a"), { recursive: deep }) as string[]).sort().join(" ");
  const look = (deep: boolean, l = later()) => {
    const before = listed;
    const said = l.of(deep ? "La" : "la", join(root, "a"), deep, () => (listed++, names(deep)));
    l.keep();
    expect(said).toBe(names(deep));
    return listed - before;
  };
  expect([look(true), look(true), look(false), look(false)]).toEqual([1, 0, 1, 0]);

  const moves: Record<string, [act: () => void, deep: number, flat: number]> = {
    "a file's text": [() => writeFileSync(join(root, "a/b/two.ts"), "changed"), 0, 0],
    "a name beside it": [() => writeFileSync(join(root, "beside/x.ts"), ""), 0, 0],
    "a new name at the bottom": [() => writeFileSync(join(root, "a/b/c/four.ts"), ""), 1, 0],
    "a new folder": [() => mkdirSync(join(root, "a/b/d")), 1, 0],
    "a name in the new folder": [() => writeFileSync(join(root, "a/b/d/five.ts"), ""), 1, 0],
    "a name taken away": [() => rmSync(join(root, "a/one.ts")), 1, 1],
    "a folder renamed": [() => renameSync(join(root, "a/b/c"), join(root, "a/b/e")), 1, 0],
    "a folder that becomes a file": [() => (rmSync(join(root, "a/b/d"), { recursive: true }), writeFileSync(join(root, "a/b/d"), "")), 1, 0],
    "a link": [() => symlinkSync(join(root, "beside"), join(root, "a/link")), 1, 1],
  };
  for (const [what, [act, deep, flat]] of Object.entries(moves)) {
    tick(), act(), tick();
    expect([what, look(true), look(false)]).toEqual([what, deep, flat]);
  }
  // Behind a link the names can change with nothing here moving: such a tree is listed every time.
  expect([look(true), look(true)]).toEqual([1, 1]);
});

test("what moved in the last two seconds is not kept, nor is a checkout's own root, nor what cannot be looked at (NS-782)", () => {
  mkdirSync(join(root, "new"));
  let n = 0;
  const ask = (folder: string, l: Looks) => (l.of(`L${folder}`, join(root, folder), true, () => String(++n)), l.keep());
  ask("new", new Looks(root)), ask("new", new Looks(root));
  expect(n).toBe(2);
  ask(".", later()), ask(".", later());
  expect(n).toBe(4);
  const gone = () => later().of("Lgone", join(root, "gone"), true, () => { throw new Error("gone"); });
  expect(gone).toThrow("gone");
  expect(gone).toThrow("gone");
});
