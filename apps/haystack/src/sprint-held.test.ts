import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const today = new Date().toISOString().slice(0, 10);
const REG = "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| A-1 | one | defect | closed | P2 |\n| A-2 | two | defect | open | P2 |\n| A-3 | three | defect | held | P2 |\n| A-4 | four | defect | closed | P2 |\n";

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "hs-sprint-held-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n[stream.q]\nwhere = "kind = defect"\n');
  writeFileSync(join(root, "r.md"), REG);
  mkdirSync(join(root, "docs/sprints"), { recursive: true });
  writeFileSync(join(root, "docs/sprints/S-1.md"), `# Sprint S-1: ${today} → 2099-01-01\n\n## q\n\n- [ ] **A-1** x\n- [ ] **A-2** x\n- [ ] **A-3** x\n\n## Added\n\n- [ ] **A-4** y\n`);
  return root;
}
const run = (root: string, ...a: string[]) => Bun.spawnSync(["bun", BIN, "--root", root, ...a], { cwd: root, env: { ...process.env, NO_COLOR: "1" } });

test("NS-513: held items are shown apart and not counted; Added counts like planned", () => {
  const root = repo();
  try {
    const out = run(root, "sprint").stdout.toString();
    expect(out).toContain("1 of 2 done  A-2");
    expect(out).toMatch(/Added\s+\S+ 1 of 1 done/);
    expect(out).toContain("held: A-3");
    expect(out).not.toMatch(/of 3 /);
    const j = JSON.parse(run(root, "sprint", "--json").stdout.toString());
    expect(j.progress[0]).toMatchObject({ done: 1, total: 2, held: ["A-3"] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
