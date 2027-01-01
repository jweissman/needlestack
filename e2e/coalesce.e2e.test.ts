// NS-500: commands that moved under another. Each old name runs as before and its new home gives the same stdout and
// exit code; help lists only the new homes.

import { expect, test } from "bun:test";
import { fixture } from "./harness.ts";

/** [old words, new words]. doctor is left out of the run: it checks the machine and may reach a model (see the help test). */
const MOVES: [string, string][] = [
  ["news", "stats news"],
  ["news --json", "stats news --json"],
  ["attention", "stats attention"],
  ["attention --json", "stats attention --json"],
  ["health", "stats health"],
  ["health --json", "stats health --json"],
  ["kanban", "register kanban"],
  ["kanban --by owner --json", "register kanban --by owner --json"],
  ["punchlist", "register punchlist"],
  ["punchlist --why --json", "register punchlist --why --json"],
  ["streams", "register streams"],
  ["streams --json", "register streams --json"],
  ["epics", "register epics"],
  ["epics --json", "register epics --json"],
  ["tidy", "register tidy"],
  ["tidy --json", "register tidy --json"],
  ["initiatives", "sprint initiatives"],
  ["initiatives --json", "sprint initiatives --json"],
  ["baselines", "ratchets --baselines"],
  ["baselines --json", "ratchets --baselines --json"],
  ["shadow", "adopt shadow"],
  ["shadow --adoption --json", "adopt shadow --adoption --json"],
  ["offboard", "adopt offboard"],
  ["offboard --json", "adopt offboard --json"],
  ["kanban --bogus", "register kanban --bogus"],
];

const OLD = ["news", "attention", "health", "doctor", "kanban", "punchlist", "streams", "epics", "tidy", "initiatives", "baselines", "shadow", "offboard"];

test("each moved command gives the same stdout and exit code under its new home", async () => {
  const f = fixture({ NO_COLOR: "1" }, "orchard");
  try {
    const faults: string[] = [];
    for (const [oldForm, newForm] of MOVES) {
      const a = await f.hs(...oldForm.split(" "));
      const b = await f.hs(...newForm.split(" "));
      // Timings and clocks are not what moved; the words and the exit are. A --json answer says the words it was asked in (NS-845), each its own.
      const clean = (s: string, form: string) => s.replace(`"report": "${form.replace(" --json", "")}"`, '"report": ASKED').replace(/\d+(\.\d+)?\s?(ms|s)\b/g, "T").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "D");
      if (a.code !== b.code) faults.push(`${newForm}: exit ${b.code}, was ${a.code} as "${oldForm}"`);
      else if (clean(a.stdout, oldForm) !== clean(b.stdout, newForm)) faults.push(`${newForm}: stdout differs from "${oldForm}"`);
      else if (b.stderr.replace(/hs [a-z]+:/, "") !== a.stderr.replace(/hs [a-z]+:/, "") && !oldForm.includes("bogus")) faults.push(`${newForm}: stderr differs: ${JSON.stringify(b.stderr.slice(0, 400))}, was ${JSON.stringify(a.stderr.slice(0, 400))}`);
      expect(`${a.stdout}${a.stderr}`).not.toContain("that is not a use of");
    }
    expect(faults).toEqual([]);
  } finally {
    f.cleanup();
  }
}, 240_000);

test("hs help all lists only the new homes; the old names still have pages and stats names its new sections", async () => {
  const f = fixture({ NO_COLOR: "1" }, "orchard");
  try {
    const help = (await f.hs("help", "all")).stdout;
    for (const n of OLD) expect(help, n).not.toMatch(new RegExp(`^  ${n}\\b`, "m"));
    // How each is typed is on its command's page (NS-1099).
    for (const home of ["stats news|attention|readiness|doctor", "register kanban|punchlist|streams|epics|tidy|paths", "sprint initiatives", "ratchets NAME --trend", "pins NAME", "lane ids", "repo tasks | domains | boundaries | hotspots | areas | authorship", "notes handoffs", "capabilities profile", "ratchets --baselines", "adopt shadow", "adopt offboard"]) expect((await f.hs("help", home.split(" ")[0]!)).stdout, home).toContain(home);
    for (const n of OLD) {
      const page = await f.hs("help", n);
      expect(page.code, n).toBe(0);
      if (n !== "health") expect(page.stdout.split("\n")[1], n).toMatch(/^ {2}now {7}hs .+; this name still works$/);
    }
    const bad = await f.hs("stats", "bogus");
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("news, attention, readiness, doctor");
  } finally {
    f.cleanup();
  }
}, 60_000);

/** NS-1016: ten names were dropped in 0.7.0. [what was typed, what hs says to type instead]. */
const DROPPED: [string, string][] = [
  ["pin nowhere", "pins nowhere"],
  ["pin add p --command true", "pins add p --command true"],
  ["ratchet todos --json", "ratchets todos --json"],
  ["trend", "measure --trend"],
  ["trend todos --json", "measure todos --json --trend"],
  ["metric todos", "measure todos"],
  ["guru all", "register paths all"],
  ["handoffs --count", "notes handoffs --count"],
  ["lease list --json", "lane ids list --json"],
  ["lease ids --lane a --count 3", "lane ids --lane a --count 3"],
  ["recon areas", "repo areas"],
  ["profile", "capabilities profile"],
  ["ideas", "help ideas"],
];

test("a dropped name is refused with what to type instead, and that is a use of hs; its page and a wrong word say the new name too (NS-1016)", async () => {
  const f = fixture({ NO_COLOR: "1" }, "orchard");
  try {
    for (const [old, now] of DROPPED) {
      const was = await f.hs(...old.split(" "));
      expect([old, was.code, was.stdout, was.stderr]).toEqual([old, 2, "", `hs: hs ${old.split(" ")[0]} is gone; type hs ${now}\n`]);
      const is = await f.hs(...now.split(" "));
      expect([now, `${is.stdout}${is.stderr}`]).toEqual([now, expect.not.stringMatching(/is gone|does not take|no command/)]);
    }
    expect(await f.hs("help", "recon")).toMatchObject({ code: 2, stderr: expect.stringContaining("type hs repo") });
    expect(await f.hs("help", "ideas")).toMatchObject({ code: 0, stdout: expect.stringContaining("ratchet") });
    expect((await f.hs("lane", "ids", "zork")).stderr).toMatch(/hs lane ids does not take "zork"[\s\S]*hs help lane is its page/);
    expect((await f.hs("notes", "handoffs", "--bogus")).stderr).toContain("notes handoffs does not take --bogus");
    expect((await f.hs("pins", "nowhere")).stderr).toContain("hs pins add nowhere");
    // burnzone went with its code; a .haystack that still sets it up is read.
    await f.write(".haystack", `${await f.read(".haystack")}\n[burnzone]\nprotect = ["store"]\n\n[support.trend]\ncommand = "echo its own word"\n`);
    expect(await f.hs("burnzone")).toMatchObject({ code: 2, stderr: expect.stringContaining("no command or support task") });
    expect(await f.hs("lint")).toMatchObject({ code: 0, stdout: expect.not.stringContaining("burnzone") });
    // The word is free: the repository's own task has it.
    expect(await f.hs("trend")).toMatchObject({ code: 0, stdout: expect.stringContaining("its own word") });
  } finally {
    f.cleanup();
  }
}, 120_000);
