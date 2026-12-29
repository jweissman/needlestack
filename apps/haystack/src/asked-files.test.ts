import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { memoScope } from "./gitmemo.ts";
import { askedFiles, filesOf } from "./init.ts";

test("the files a report already knows of are the ones git ls-files would list (NS-943)", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-asked-"));
  const git = (...args: string[]) => expect(Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root }).exitCode).toBe(0);
  const put = (path: string, text = path) => Bun.write(join(root, path), text);
  const same = () =>
    memoScope(async () => {
      const [known, listed] = [askedFiles(root), await filesOf(root)];
      expect(known?.toSorted()).toEqual([...new Set(listed)].toSorted());
      return known!;
    });
  try {
    git("init", "-q");
    for (const f of ["kept.json", "moved.json", "gone.json", "a b/ünï.json", "dist/built.json"]) await put(f, f.repeat(9));
    await put(".gitignore", "*.log\n");
    git("add", "-A");
    git("commit", "-qm", "one");
    await same();
    git("mv", "moved.json", "there.json");
    rmSync(join(root, "gone.json"));
    await put("new/ratchets/held.json");
    await put("staged.json");
    git("add", "staged.json");
    await put("out.log");
    const now = await same();
    expect(now).toContain("new/ratchets/held.json");
    expect(now).toContain("a b/ünï.json");
    expect(now).not.toContain("out.log");
    expect(askedFiles(root)).toBeUndefined(); // outside a report nothing is at hand
    expect(await memoScope(async () => askedFiles(join(root, "new")))).toBeUndefined(); // a folder is not the repository
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
