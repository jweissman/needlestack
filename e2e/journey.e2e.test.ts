// Journeys through examples/orchard: a small project that uses every Haystack widget. Each journey is what a
// person does with hs over a morning, run against the real executable in a fresh git copy. They prove the
// broad claims of the feature map (docs/atlas.md, "Journeys"), where unit tests prove the parts.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { assertUnderTmp, safeGit } from "../test/safe-git.ts";
import { fixture, type Fixture } from "./harness.ts";

let f: Fixture;
beforeEach(() => (f = fixture({ NO_COLOR: "1", HAYSTACK_MODEL_ENDPOINT: "http://127.0.0.1:9/v1" }, "orchard")));
afterEach(() => f.cleanup());

describe("journeys", () => {
  test("a new maintainer reads the project: the meter, the board, the doctor, the guru and the tutor", async () => {
    const health = await f.hs("health");
    expect(health.code).toBe(0);
    expect(health.stdout).toMatch(/HEALTH {2}\S+ {2}\S+ +\d+ {2}(healthy|fair|thriving)/);
    expect(health.stdout).toContain("2 open (1 P0/P1)");
    expect(health.stdout).toContain("5/5 pins hold");
    const board = await f.hs("kanban");
    expect(board.stdout).toContain("OPEN 6");
    expect(board.stdout).toContain("HELD 1");
    expect((await f.hs("kanban", "--by", "stream")).stdout).toMatch(/PRODUCT 5[\s\S]*QUALITY 4/);
    // The doctor: nothing to fix, and it says that no sprint is running.
    const doctor = await f.hs("doctor");
    expect(doctor.code).toBe(0);
    expect(doctor.stdout).toContain("streams are declared but no sprint is running");
    // Asked something with no mind to think with, it says so and keeps its findings.
    expect((await f.hs("doctor", "what first?")).stdout).toContain("I can't think just now");
    // The guru: the season calendar is a person's decision at the head of the longest chain.
    const guru = await f.hs("guru");
    expect(guru.stdout).toMatch(/OR-1 .* 3 steps, 1 a person's decision/);
    expect(guru.stdout).toMatch(/▶ OR-3 +P1 +person/);
    // The tutor: every widget but the sprint and the pals is in use, and it teaches the sprint next.
    const tutor = await f.hs("tutor");
    expect(tutor.stdout).toContain("uses 9 of 10");
    expect(tutor.stdout).toContain("▸ sprint");
  });

  test("the gates hold, then catch regressions: a count, an existence test at zero, and a boundary", async () => {
    expect((await f.hs("verify")).code).toBe(0);
    expect((await f.hs("gate", "land")).code).toBe(0);
    // One more TODO: the count ratchet regresses.
    await f.write("src/core/basket.ts", `${await f.read("src/core/basket.ts")}\n// TODO: pears go soft\n`);
    let v = await f.hs("verify");
    expect(v.code).not.toBe(0);
    expect(v.stdout + v.stderr).toMatch(/todos rose 1 → 2, and may only fall/);
    f.git("checkout", "--", "src");
    // A console.log in src: an existence test at zero must stay at zero.
    await f.write("src/store/save.ts", `${await f.read("src/store/save.ts")}\nconsole.log("saved");\n`);
    v = await f.hs("verify");
    expect(v.stdout + v.stderr).toMatch(/console_logs must stay at zero, found 1/);
    f.git("checkout", "--", "src");
    // The receipt reaching into the store crosses a line: a new violation fails, and --update will not take it.
    await f.write("src/ui/receipt.ts", `import { save } from "../store/save.ts";\n${await f.read("src/ui/receipt.ts")}`);
    v = await f.hs("verify");
    expect(v.stdout + v.stderr).toContain("src/ui/receipt.ts -> src/store/save.ts crosses a line");
    const b = await f.hs("boundaries", "layers", "--update");
    expect(b.code).not.toBe(0);
    expect(b.stderr).toContain("a baseline only tightens");
    f.git("checkout", "--", "src");
    expect((await f.hs("verify")).code).toBe(0);
  });

  test("a pin is an executable claim: rename the test that proves it and verify fails", async () => {
    await f.write("test/receipt.test.ts", (await f.read("test/receipt.test.ts")).replace("a receipt lists each fruit and the total", "receipts work"));
    const v = await f.hs("verify");
    expect(v.code).not.toBe(0);
    expect(v.stdout + v.stderr).toContain("(pin receipt/a-receipt-lists-each-fruit-and-the-total)");
  });

  test("a sprint from plan to cycle: ranked by stream, progress from the register, frozen with a review, tagged, carried over", async () => {
    const plan = await f.hs("sprint", "plan", "--apply");
    expect(plan.stdout).toContain("wrote docs/sprints/S-1.md");
    const s1 = await f.read("docs/sprints/S-1.md");
    // In quality, the P1 defect that notes mention twice comes first.
    expect(s1.indexOf("**OR-5**")).toBeLessThan(s1.indexOf("**OR-6**"));
    expect(s1).toMatch(/## product[\s\S]*\*\*OR-3\*\*/);
    f.git("add", "-A");
    f.git("commit", "-qm", "S-1");
    // Work happens: OR-5 is fixed.
    expect((await f.hs("register", "set", "OR-5", "--state", "closed", "--apply")).code).toBe(0);
    expect((await f.hs("sprint")).stdout).toMatch(/quality +\S+ 1\/3/);
    expect((await f.hs("kanban", "--sprint")).stdout).toContain("SPRINT S-1");
    f.git("commit", "-qam", "OR-5");
    // The ceremony: a dry run first, then freeze, tag and carry over.
    // The dry run reads the last kept verify receipt and runs nothing (NS-514); --apply runs the gate itself.
    expect((await f.hs("verify")).code).toBe(0);
    const dry = await f.hs("sprint", "cycle");
    expect(dry.stdout).toContain("CYCLE S-1 → S-2");
    expect(dry.stdout).toMatch(/✓ verify passes.*last verify receipt.*not run/);
    expect(dry.stdout).toMatch(/done +1 of \d+: OR-5/);
    // Closing needs the sprint's retro (NS-448): the report and its questions, recorded in the sprint file.
    expect((await f.hs("sprint", "cycle", "--apply")).stderr).toContain("hs sprint retro --apply");
    expect((await f.hs("sprint", "retro")).stdout).toContain("RETRO S-1");
    expect((await f.hs("sprint", "retro", "--apply")).code).toBe(0);
    const cycled = await f.hs("sprint", "cycle", "--apply");
    expect(cycled.code).toBe(0);
    expect(cycled.stdout).toContain("tagged sprint/S-1");
    expect(f.git("tag", "--list")).toContain("sprint/S-1");
    expect(await f.read("docs/sprints/S-1.md")).toMatch(/## Review[\s\S]*Done \(1 of \d+\):\*\* OR-5[\s\S]*Carried into S-2/);
    const s2 = await f.read("docs/sprints/S-2.md");
    expect(s2).toContain("# Sprint S-2");
    expect(s2).toMatch(/\*\*OR-6\*\*[^\n]*\n[^\n]*carried over/);
    expect(s2).not.toContain("**OR-5**");
    // S-1 is a record now; S-2 runs, and its items rise in the plan.
    expect((await f.hs("sprint")).stdout).toContain("SPRINT S-2");
    expect((await f.hs("stats")).stdout).toContain("· S-2 day");
  });

  test("selectors: one sentence picks items on the command line and defines the streams", async () => {
    const r = await f.hs("register", "--where", "facet = defects and pri <= P1");
    expect(r.stdout).toContain("OR-5");
    expect(r.stdout).not.toContain("OR-6");
    expect((await f.hs("register", "--where", "tag = ux")).stdout.match(/^OR-\d+/gm)).toEqual(["OR-4", "OR-6"]);
    const streams = await f.hs("streams");
    expect(streams.stdout).toMatch(/quality +3 open/);
    expect(streams.stdout).toMatch(/product +4 open/);
    const bad = await f.hs("register", "--where", "pri <=");
    expect(bad.code).not.toBe(0);
    expect(bad.stderr).toContain("ends too soon");
  });
  test("the fire warden: a burnzone says what may run unattended, landings go in priority order, a lane per stream", async () => {
    // As written, the P1 defect says how to tell but not where: it is near, and the burnzone says why.
    let z = await f.hs("burnzone", "--json");
    const zone = () => JSON.parse(z.stdout) as { in: { id: string }[]; near: { id: string; out: string }[] };
    expect(zone().near.find((n) => n.id === "OR-5")?.out).toContain("says not where");
    expect(zone().near.find((n) => n.id === "OR-3")?.out).toBe("a decision, not work");
    // Grooming names the file: now an agent may take it with nobody watching.
    await f.write("docs/register.md", (await f.read("docs/register.md")).replace('Loading "apple:x" makes a basket with NaN apples', 'load in src/store/save.ts turns "apple:x" into a basket with NaN apples; it should refuse it'));
    z = await f.hs("burnzone", "--json");
    expect(zone().in.map((b) => b.id)).toContain("OR-5");
    f.git("commit", "-qam", "groom OR-5");
    // Two lanes carry work: the P1 lands before the P2, and each holds its stream's slot.
    for (const id of ["OR-6", "OR-5"]) {
      const { path } = (await f.hs("lane", "new", id, "--json")).json<{ path: string }>();
      assertUnderTmp(path);
      await Bun.write(`${path}/NOTES-${id}.md`, `${id}\n`);
      safeGit(path, "add", "-A");
      safeGit(path, "commit", "-qm", id);
    }
    const r = JSON.parse((await f.fromHs("warden", "--json")).stdout) as { base: string; steps: { argv: string[] }[] };
    expect(r.base).toBe("green");
    const lands = r.steps.filter((s) => s.argv[0] === "land").map((s) => s.argv[1]);
    expect(lands).toEqual(["OR-5", "OR-6"]);
    // quality has its lane, so the warden starts nothing new there.
    expect(r.steps.some((s) => s.argv[0] === "work" && ["OR-5", "OR-6", "OR-7"].includes(s.argv[1]!))).toBe(false);
  });
});
