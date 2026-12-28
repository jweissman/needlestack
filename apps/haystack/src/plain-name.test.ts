// NS-979: a plain name is looked up and not scanned for, and finds what the scan would.

import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filesOf, plainName } from "./plain-name.ts";

test("a plain name finds the file that a scan finds, and nothing where a scan finds nothing", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hs-name-")));
  try {
    for (const f of ["a.ts", "src/a.ts", "src/.env", "src/deep/b.ts"]) mkdirSync(join(dir, f, ".."), { recursive: true }), writeFileSync(join(dir, f), "");
    symlinkSync("a.ts", join(dir, "link.ts"));
    symlinkSync("src", join(dir, "linked"));
    symlinkSync("nowhere", join(dir, "dangling.ts"));
    const scan = (p: string) => {
      try {
        return [...new Bun.Glob(p).scanSync({ cwd: dir, onlyFiles: true })].sort();
      } catch (e) {
        return (e as { code?: string }).code;
      }
    };
    const found = (p: string) => {
      try {
        return [...filesOf(dir, p)].sort();
      } catch (e) {
        return (e as { code?: string }).code;
      }
    };
    for (const p of ["a.ts", "src/a.ts", "src/.env", "none.ts", "none/a.ts", "src", "src/deep", "link.ts", "linked", "linked/a.ts", "dangling.ts", "a.ts/b.ts", "./a.ts", "src/../a.ts", "*.ts", "src/**", "src/{a,b}.ts"]) expect([p, found(p)]).toEqual([p, scan(p)]);
    // Only a plain name is answered without a scan.
    expect([plainName(dir, "src/a.ts"), plainName(dir, "none.ts"), plainName(dir, "*.ts"), plainName(dir, "src")]).toEqual([["src/a.ts"], [], undefined, undefined]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
