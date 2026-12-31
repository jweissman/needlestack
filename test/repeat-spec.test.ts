// NS-1062: a spec run again and again says how often it failed, and what it printed when it did.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the failures are counted and the first few shown whole; a name that is no test file is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "hs-repeat-"));
  const run = (...args: string[]) => {
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "../scripts/repeat-spec.ts"), ...args], { cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr };
  };
  try {
    writeFileSync(join(dir, "good.test.ts"), `import { expect, test } from "bun:test";\ntest("holds", () => expect(1).toBe(1));\n`);
    // Fails in every run but the first to make the file.
    writeFileSync(join(dir, "bad.test.ts"), `import { expect, test } from "bun:test";\nimport { mkdirSync } from "node:fs";\ntest("once", () => { let made = 1; try { mkdirSync("made"); } catch { made = 2; } expect(made).toBe(1); });\n`);
    const r = run("6", "good.test.ts", "bad.test.ts");
    expect(r.code).toBe(1);
    expect(r.out).toContain("good.test.ts: failed 0 of 6");
    expect(r.out).toContain("bad.test.ts: failed 5 of 6");
    expect(r.out.match(/Received: 2/g)).toHaveLength(3);
    expect(run("1", "good.test.ts").code).toBe(0);
    for (const args of [["1", "--preload=x.test.ts"], ["0", "good.test.ts"], ["1"]]) expect(run(...args).code).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
