// NS-1046: a command asks (asking.ts, its plan, a module with that work) and shows. Those that open files, ask git, query SQLite or start a process in
// their own file are named here, and the list only gets shorter (docs/design/2026-12-30-core-verbs.md).

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Take a name out when its file reaches no further than hs's own modules. Never add one: put the reading in a module, or ask for it. */
const REACH = `
  core/_latest.ts core/_register.ts core/adopt.ts core/check.ts core/ci.ts core/facts.ts core/next.ts core/proofs.ts
  core/release.ts core/repo.ts core/shadow.ts core/verify.ts people/_entry.ts people/_things.ts people/info.ts people/readiness.ts
  plumbing/db.ts workflow/_decided.ts workflow/_said.ts workflow/_sprint.ts workflow/decide.ts workflow/decisions.ts
  workflow/mission.ts workflow/notes.ts
`.trim().split(/\s+/);

const HANDS = /(?:from |import\()"(?:(?:node:)?(?:fs|fs\/promises|child_process)|bun:sqlite|bun:ffi|[./]+\/(?:git|shell)\.ts)"|\bBun\.(?:spawn|spawnSync|file|write|Glob|\$)/;
/** What a file reaches with. Types alone reach nothing, nor does remembering an answer until something runs (memoUntilRun). */
const reaches = (text: string): boolean => {
  const code = text.replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "").replace(/^import type .*$/gm, "");
  const memo = /import \{([^}]*)\} from "[./]+\/gitmemo\.ts"/.exec(code)?.[1];
  return HANDS.test(code) || !!memo?.split(",").some((n) => n.trim() && n.trim() !== "memoUntilRun");
};

test("the command files that reach files, git, SQLite or processes themselves are these, and only ever fewer (NS-1046)", () => {
  const files = [...new Bun.Glob("*/*.ts").scanSync(import.meta.dir)].filter((f) => !f.endsWith(".test.ts"));
  expect(files.length).toBeGreaterThan(70);
  expect(files.filter((f) => reaches(readFileSync(join(import.meta.dir, f), "utf8"))).sort()).toEqual(REACH);
});

test("what counts as reaching, and what does not (NS-1046)", () => {
  for (const t of ['import { rmSync } from "node:fs";', 'import { gitText } from "../../git.ts";', 'import { memoUntilRun, statusZ } from "../../gitmemo.ts";', "const p = Bun.spawnSync([]);", 'await import("node:child_process")', 'import { Database } from "bun:sqlite";']) expect([t, reaches(t)]).toEqual([t, true]);
  for (const t of ['import { memoUntilRun } from "../../gitmemo.ts";', 'import type { Stats } from "node:fs";', "// Bun.spawnSync would", 'import { frame } from "../../frame.ts";']) expect([t, reaches(t)]).toEqual([t, false]);
});
