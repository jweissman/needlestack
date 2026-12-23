import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { upkeep } from "./upkeep.ts";
import { recon } from "./recon.ts";

test("a commit is an agent's by the trailer agents write, and one that only keeps the register is what hs costs (NS-752)", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-recon-"));
  try {
    const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
    git("init", "-q", "-b", "main");
    const commit = (file: string, message: string) => (writeFileSync(join(root, file), message), git("add", "-A"), git("commit", "-qm", message));
    commit("a.ts", "mine");
    commit("b.ts", "with one\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>");
    commit("r.md", "with a person\n\nCo-Authored-By: Ada <ada@example.com>");
    const ctx = { root, config: { register: { sources: ["r.md"] } }, revision: "x", runner: "local" } as never;
    expect((await recon(ctx)).authorship).toEqual({ commits: 3, agent: 1, human: 2, agents: { claude: 1 } });
    expect(await upkeep(ctx)).toMatchObject({ commits: 3, haystackOnly: { count: 0 }, keeping: { count: 1, share: 33 } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
