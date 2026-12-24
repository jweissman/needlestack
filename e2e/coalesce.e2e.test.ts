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
  ["burnzone", "register burnzone"],
  ["burnzone --all --json", "register burnzone --all --json"],
  ["initiatives", "sprint initiatives"],
  ["initiatives --json", "sprint initiatives --json"],
  ["trend verify", "ratchet verify --trend"],
  ["trend verify --json", "ratchet verify --trend --json"],
  ["baselines", "ratchets --baselines"],
  ["baselines --json", "ratchets --baselines --json"],
  ["shadow", "adopt shadow"],
  ["shadow --adoption --json", "adopt shadow --adoption --json"],
  ["offboard", "adopt offboard"],
  ["offboard --json", "adopt offboard --json"],
  ["kanban --bogus", "register kanban --bogus"],
];

const OLD = ["news", "attention", "health", "doctor", "kanban", "punchlist", "streams", "epics", "tidy", "burnzone", "initiatives", "trend", "baselines", "shadow", "offboard"];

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
      else if (b.stderr.replace(/hs [a-z]+:/, "") !== a.stderr.replace(/hs [a-z]+:/, "") && !oldForm.includes("bogus")) faults.push(`${newForm}: stderr differs`);
      expect(`${a.stdout}${a.stderr}`).not.toContain("that is not a use of");
    }
    expect(faults).toEqual([]);
  } finally {
    f.cleanup();
  }
}, 240_000);

test("hs help lists only the new homes; the old names still have pages and stats names its new sections", async () => {
  const f = fixture({ NO_COLOR: "1" }, "orchard");
  try {
    const help = (await f.hs("help")).stdout;
    for (const n of OLD) expect(help, n).not.toMatch(new RegExp(`^  ${n}\\b`, "m"));
    for (const home of ["stats news|attention|readiness|doctor", "register kanban|punchlist|streams|epics|tidy|burnzone", "sprint initiatives", "ratchet NAME --trend", "ratchets --baselines", "adopt shadow", "adopt offboard"]) expect(help, home).toContain(home);
    for (const n of OLD) expect((await f.hs("help", n)).code, n).toBe(0);
    const bad = await f.hs("stats", "bogus");
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("news, attention, readiness, doctor");
  } finally {
    f.cleanup();
  }
}, 60_000);
