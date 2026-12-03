import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fleet, fleetWork, renderFleetWork } from "./fleet.ts";

let dir: string;
const env = process.env.HAYSTACK_HOME;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "needle-fleet-"));
  process.env.HAYSTACK_HOME = join(dir, "home");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  if (env === undefined) delete process.env.HAYSTACK_HOME;
  else process.env.HAYSTACK_HOME = env;
});

function repo(name: string, rows: string[], o: { posture?: string; fleet?: string[] } = {}) {
  const root = join(dir, name);
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, ".haystack"), `[register]\nsources = ["docs/register.md"]\n${o.fleet ? `\n[fleet]\nprojects = ${JSON.stringify(o.fleet)}\n` : ""}`);
  writeFileSync(join(root, "docs/register.md"), `| id | what | kind | state | pri | owner |\n| --- | --- | --- | --- | --- | --- |\n${rows.join("\n")}\n`);
  if (o.posture) writeFileSync(join(root, "Needlefile"), `[space_needle]\nposture = "${o.posture}"\n`);
  return root;
}

test("needle acts across the fleet only where a repository's posture says dispatch; elsewhere it says what it would do", async () => {
  repo("beta", ["| BE-1 | crash on empty input | defect | open | P0 | agent |"]);
  repo("gamma", ["| GA-1 | slow startup | defect | open | P2 | agent |"], { posture: "recommend" });
  const home = repo("alpha", ["| AL-1 | the parser loses comments | defect | open | P1 | human |", "| AL-2 | tidy the loader | debt | open | P3 | agent |"], { posture: "dispatch", fleet: ["../beta", "../gamma"] });
  const view = await fleet(home);
  expect(view.map((p) => [p.name, p.posture])).toEqual([["alpha", "dispatch"], ["beta", "observe"], ["gamma", "recommend"]]);
  // A dry run anywhere, and observe/recommend always, change nothing: no needle store is made in another repository.
  const dry = await fleetWork(home, { dryRun: true });
  // The P0 first; in alpha the human's P1 is passed over for the agent's item.
  expect(dry.map((w) => [w.project, w.item, w.outcome])).toEqual([["beta", "BE-1", "would"], ["alpha", "AL-2", "would"], ["gamma", "GA-1", "would"]]);
  expect(dry.find((w) => w.project === "beta")!.why).toContain("posture is observe");
  // Focused on defects, alpha's only defect needs a person: held, and why.
  const defects = await fleetWork(home, { dryRun: true, focus: "defects" });
  expect(defects.find((w) => w.project === "alpha")).toMatchObject({ item: "AL-1", outcome: "held" });
  expect(defects.find((w) => w.project === "alpha")!.why).toContain("AL-1 needs a person");
  const debt = await fleetWork(home, { dryRun: true, focus: "debt" });
  expect(debt.map((w) => [w.project, w.item, w.outcome])).toEqual([["alpha", "AL-2", "would"]]);
  expect(renderFleetWork(debt)).toContain("AL-2");
});
