// The whole loop on a real defect: needle plans, steers, a persistent Haystack
// actor runs an agent in a copy, gates hold, a person applies, the register
// closes, and the reports say so. Deterministic by default (a scripted fixer);
// set NEEDLE_LIVE_AGENT=1 to have Claude Code do the fixing.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fixture, setOwner, startServe, type Fixture } from "./harness.ts";

const LIVE = process.env.NEEDLE_LIVE_AGENT === "1";
const FIXER = new URL("./fixtures/fix-wg1.ts", import.meta.url).pathname;
const ROOT_HAYSTACK = new URL("../.haystack", import.meta.url).pathname;

async function agentProfile(): Promise<string> {
  if (!LIVE) return `[agent.fixer]\ncommand = ["${process.execPath}", "${FIXER}"]\nformat = "text"\ngates = ["verify", "repo:test"]\n`;
  // The same Claude profile needlestack uses on itself, renamed.
  const text = await Bun.file(ROOT_HAYSTACK).text();
  const claude = /\[agent\.claude\][\s\S]*?(?=\n\[|\s*$)/.exec(text)![0];
  return `${claude.replace("[agent.claude]", "[agent.fixer]").replace(/gates = \[[^\]]*\]/, 'gates = ["verify", "repo:test"]')}\n`;
}

describe(`needle fixes a defect${LIVE ? " (live: claude)" : ""}`, () => {
  let f: Fixture;
  let serve: Awaited<ReturnType<typeof startServe>>;

  beforeAll(async () => {
    f = fixture();
    await setOwner(f, "WG-1", "agent");
    await f.write(".haystack", `${await f.read(".haystack")}\n${await agentProfile()}`);
    f.git("add", "-A");
    f.git("commit", "-qm", "stage WG-1 for an agent");
    serve = await startServe(f, "--actor");
  });
  afterAll(() => {
    serve?.proc.kill();
    f?.cleanup();
  });

  test("the plan puts the agent-owned defect first", async () => {
    const next = (await f.needle("next", "--json")).json() as { item: { id: string }; for: string; reasons: string[] }[];
    expect(next[0]).toMatchObject({ item: { id: "WG-1" }, for: "agent" });
    expect(next[0]!.reasons).toContain("defect");
  });

  test(
    "steer dispatches it; the listening actor fixes it in a copy and the gates hold",
    async () => {
      const r = await f.needle("steer", "--agent", "fixer", "--follow");
      expect(r.stdout).toContain("dispatched WG-1 as job 1");
      expect(r.code).toBe(0);
      const patch = (await f.needle("patch", "1", "--json")).json();
      expect(patch.gates.map((g: { name: string; status: string }) => `${g.name}:${g.status}`)).toEqual(["verify:passed", "repo:test:passed"]);
      expect(patch.patch).toContain("src/widget.ts");
      if (LIVE) console.log(`\n[live agent] ${patch.run}\n${patch.summary}\n${patch.stat}\n`);
      // Nothing has touched the repository yet.
      expect(await f.read("src/widget.ts")).toContain("/[^a-z0-9]+/g");
      expect((await f.needle("--json")).json().review).toHaveLength(1);
    },
    LIVE ? 900_000 : 60_000,
  );

  test("a person applies it: the register closes, the change is committed, the defect is gone", async () => {
    const r = await f.needle("apply", "1", "--close", "--commit");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("WG-1 closed");
    expect(f.git("log", "-1", "--format=%s")).toBe("WG-1: slugify drops unicode letters");
    expect(f.git("status", "--porcelain")).toBe("");

    const check = Bun.spawnSync([process.execPath, "-e", `import { slugify } from "./src/widget.ts"; console.log(slugify("Crème Brûlée"))`], { cwd: f.root });
    expect(check.stdout.toString().trim()).toBe("crème-brûlée");
    expect((await f.hs("repo:test")).code).toBe(0);
  });

  test("the reports agree", async () => {
    await f.hs("verify");
    const stats = (await f.hs("stats", "--json")).json();
    expect(stats.flow.closed.map((e: { id: string }) => e.id)).toContain("WG-1");
    expect(stats.register.by_state.closed).toBe(2);
    const report = (await f.needle("report")).stdout;
    expect(report).toMatch(/SHIPPED\s+2 items closed/);
    expect(report).toContain("✓ WG-1");
    expect(report).toMatch(/AGENTS\s+1 job: 1 applied/);
    expect((await f.needle("next", "--json")).json().find((n: { item: { id: string } }) => n.item.id === "WG-1")).toBeUndefined();
  });
});
