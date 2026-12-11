// NS-468: hs stats "open by" counts priorities it can read; anything else in the column is one "unreadable" count.
import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");

test("open by counts P0..P9 and folds text it cannot read into unreadable (NS-468)", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hs-openby-")));
  const sh = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root });
  sh("init", "-q", "-b", "main");
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["register.md"]\n`);
  writeFileSync(
    join(root, "register.md"),
    [
      "| id | what | kind | state | pri |",
      "|---|---|---|---|---|",
      "| T-1 | one | defect | open | P1 |",
      "| T-2 | two | defect | open | P2 |",
      "| T-3 | three | defect | open | **P1, recurring** |",
      "| T-4 | four | defect | open | duplicate of PB-21b (19 Nov, audit): search built |",
      "",
    ].join("\n"),
  );
  sh("add", ".");
  sh("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base");
  const r = Bun.spawnSync(["bun", CLI, "stats", "register"], { cwd: root, env: { ...process.env, NO_COLOR: "1" } });
  const line = r.stdout.toString().split("\n").find((l) => l.includes("open by")) ?? "";
  expect(line).toContain("P1 1");
  expect(line).toContain("P2 1");
  expect(line).toContain("unreadable (hs lint) 2");
  expect(line).not.toContain("recurring");
  expect(line).not.toContain("duplicate");
});
