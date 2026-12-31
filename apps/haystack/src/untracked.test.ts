// What a process that stays says git status is, against what git says, through everything that changes it (NS-1078).
import { expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settled, statusStaying } from "./untracked.ts";

test("it is git's own answer after each change, and what is untracked is looked for again only where one could matter", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-untracked-")));
  const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { cwd: root }).stdout.toString();
  const at = (p: string) => join(root, p);
  const said = async () => {
    const now = await statusStaying(root, at(".git"), at(".git"));
    expect(now).toBe(git("status", "--porcelain=v1", "-z", "--untracked-files=all"));
    await settled();
    return now!;
  };
  // What was changed less than two seconds ago is not kept, and the time of change cannot be put back: so the test waits.
  const rest = async () => {
    await Bun.sleep(2_050);
    await said(); // learned now
  };
  try {
    git("init", "-q", "-b", "main");
    for (const d of ["src/deep", "logs", "empty/inner", "out"]) mkdirSync(at(d), { recursive: true });
    writeFileSync(at(".gitignore"), "out/\n*.log\n");
    writeFileSync(at("src/a.ts"), "1\n");
    writeFileSync(at("src/deep/b.ts"), "1\n");
    writeFileSync(at("logs/x.log"), "1\n");
    git("add", ".");
    git("commit", "-qm", "one");
    await said();
    await rest();

    // Several at once in places that do not touch each other, each looked at from what was learned before them.
    const steps: [string, () => void][] = [
      ["a new file in a folder that held only what is ignored", () => writeFileSync(at("logs/new.txt"), "1")],
      ["a new file in an empty folder", () => writeFileSync(at("empty/inner/c.ts"), "1")],
      ["an edit of a tracked file", () => appendFileSync(at("src/a.ts"), "2\n")],
      ["an untracked file removed", () => rmSync(at("logs/new.txt"))],
      ["a folder moved", () => renameSync(at("src/deep"), at("src/deeper"))],
      ["what is to be ignored", () => writeFileSync(at(".gitignore"), "*.log\nempty/\n")],
      ["the clone's own list of it", () => (mkdirSync(at(".git/info"), { recursive: true }), writeFileSync(at(".git/info/exclude"), "src/deeper/\n"))],
    ];
    for (const [what, change] of steps) {
      change();
      expect({ what, said: await said() }).toEqual({ what, said: git("status", "--porcelain=v1", "-z", "--untracked-files=all") });
    }
    await rest();
    // What is ignored may change as it likes, and an edit is seen, with nothing learned again.
    writeFileSync(at("empty/inner/more.ts"), "1");
    appendFileSync(at("src/a.ts"), "3\n");
    await said();
    git("rm", "-q", "--cached", "src/a.ts"); // tracked before, and now not
    expect(await said()).toContain("?? src/a.ts");
    await rest();
    utimesSync(at("src"), new Date(0), new Date(0)); // a folder's time put back does not hide what was added to it
    writeFileSync(at("src/late.ts"), "1");
    utimesSync(at("src"), new Date(0), new Date(0));
    expect(await said()).toContain("?? src/late.ts");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
