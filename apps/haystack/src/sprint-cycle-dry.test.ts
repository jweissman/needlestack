import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepEvidence } from "./facts.ts";

const BIN = join(import.meta.dir, "../../../bin/hs");
const today = new Date().toISOString().slice(0, 10);

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "hs-cycle-dry-"));
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n[stream.q]\nwhere = "kind = defect"\n[sprint.retro]\nrelease = "optional"\n');
  writeFileSync(join(root, "r.md"), "| id | what | kind | state | pri |\n|---|---|---|---|---|\n| A-1 | one | defect | open | P2 |\n");
  mkdirSync(join(root, "docs/sprints"), { recursive: true });
  writeFileSync(join(root, "docs/sprints/S-1.md"), `# Sprint S-1: ${today} → 2099-01-01\n\n## q\n\n- [ ] **A-1** x\n`);
  return root;
}
const run = (root: string, ...a: string[]) => Bun.spawnSync(["bun", BIN, "--root", root, ...a], { cwd: root, env: { ...process.env, NO_COLOR: "1" } });

test("NS-514: a dry run of hs sprint cycle reads: no receipt says so; a kept receipt is reported with its age; nothing is run", () => {
  const root = repo();
  try {
    const none = run(root, "sprint", "cycle");
    expect(none.stdout.toString()).toContain("stable     ? no verify receipt: hs verify records one; not run");
    expect(none.stderr.toString()).not.toContain("runs verify");
    const created = new Date(Date.now() - 2 * 3600_000).toISOString();
    keepEvidence(root, "verify", { schema: 1, revision: "abc", created, observations: [], verdicts: [{ name: "pins", outcome: "fails", explanation: ["pin: x broke"] }] } as never);
    const seen = run(root, "sprint", "cycle");
    expect(seen.stdout.toString()).toContain("✗ verify fails (1): pin: x broke (last verify receipt, 2h old; not run)");
    expect(JSON.parse(run(root, "sprint", "cycle", "--json").stdout.toString()).receipt).toContain("2h old");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
