// NS-306: leaving Haystack is a journey too. Adopt a repository, keep it a while, offboard: what remains is plain
// Markdown and tests that run as they did, and no tracked file still calls hs.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fixture, type Fixture } from "./harness.ts";

describe("leaving Haystack", () => {
  let f: Fixture;
  beforeAll(() => (f = fixture({}, "kestrel")));
  afterAll(() => f.cleanup());

  test("adopt, use, then offboard: plain Markdown and tests remain, and nothing calls hs (NS-306)", async () => {
    expect((await f.hs("init", "--apply", "--wire-test")).code).toBe(0);
    await f.write("Makefile", "check:\n\ths verify\n");
    f.git("add", "-A");
    f.git("commit", "-qm", "adopt hs");
    expect((await f.hs("verify")).code).toBe(0);
    const tracked = () => f.git("ls-files").split("\n");
    const config = tracked().filter((p) => p === ".haystack" || p.startsWith("ratchets/") || p.endsWith("haystack.yml"));
    expect(config).toContain(".haystack");

    // A Haystack-only commit is counted as upkeep.
    await f.write(".haystack", `${await f.read(".haystack")}\n# tuned\n`);
    f.git("commit", "-qam", "tune hs");
    const u = (await f.hs("upkeep", "--json")).json();
    expect(u.haystackOnly.commits.map((c: string) => c.split(" ").slice(1).join(" "))).toEqual(["tune hs"]);

    const plan = (await f.hs("offboard", "--json")).json();
    expect(plan.remove.map((r: { path: string }) => r.path).sort()).toEqual(config.sort());
    // init put hs in front of a script it found; offboard takes back only that step.
    expect(plan.scripts).toEqual([{ name: "check:fast", next: "script/support check" }, { name: "haystack" }]);
    expect(plan.edit).toEqual([{ path: "Makefile", line: 2, text: "hs verify" }]);
    expect(plan.keep.map((k: { path: string }) => k.path)).toContain("doc/bugs.md");
    expect(existsSync(join(f.root, ".haystack"))).toBe(true); // a plan changes nothing

    const done = await f.hs("offboard", "--apply");
    expect(done.stdout).toContain("review and commit it yourself");
    for (const p of config) expect(existsSync(join(f.root, p))).toBe(false);
    expect(existsSync(join(f.root, ".git", "haystack"))).toBe(false);
    expect(JSON.parse(await f.read("package.json")).scripts).toEqual({ test: "bun test", typecheck: "tsc --noEmit", lint: "eslint src", "check:fast": "script/support check" });
    // What remains: the backlog as Markdown, and the tests, which still pass on their own.
    expect(await f.read("doc/bugs.md")).toContain("|");
    const tests = Bun.spawnSync([process.execPath, "test"], { cwd: f.root, stdout: "pipe", stderr: "pipe" });
    expect(tests.exitCode).toBe(0);
    const stillCalls = tracked().filter((p) => existsSync(join(f.root, p)) && p !== "Makefile" && /\bhs (verify|gate|ci)\b|bin\/hs\b/.test(Bun.spawnSync(["cat", join(f.root, p)]).stdout.toString()));
    expect(stillCalls).toEqual([]);
  }, 60_000);
});
