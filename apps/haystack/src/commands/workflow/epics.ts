// hs epics (NS-436): the register by epic, with coverage.

import { readRegister } from "../../register.ts";
import type { Call, Command } from "../registry.ts";

/** Closed and not delivered: a wontfix, a duplicate, superseded. It is not in the percentage. */
const refused = (n: number) => (n ? ` (${n} refused)` : "");

async function epicsRun(call: Call): Promise<number | undefined> {
  const { o, json, action: word } = call;
  const ctx = await call.context();
  const E = await import("../../epics.ts");
  const { viewOf } = await import("../../sprint.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const view = viewOf(ctx.config);
  const report = E.epicsReport(facts.items, E.epicsOf(ctx.config, facts.items), view.epics!);
  const L = await import("../../lists.ts");
  const PARTS = ["finished", "uncovered", "overlaps"];
  if (word !== undefined && !PARTS.includes(word) && !report.epics.some((e) => e.name === word)) throw new Error(`hs epics does not take "${word}"\n  it takes: ${[...PARTS, ...report.epics.map((e) => e.name)].join(" · ")}`);
  if (json) {
    if (word !== undefined && PARTS.includes(word)) throw new Error("--json takes no word here: hs epics --json has all of it");
    return console.log(JSON.stringify(word === undefined ? report : { ...report, epics: report.epics.filter((e) => e.name === word) }, null, 2)), 0;
  }
  const whole = o.flags.has("all");
  // Where none is declared, every item is in none: that is one fact, not a list of the register (NS-818).
  if (!report.epics.length) return (await import("../../frame.ts")).show(L.epicsFrame(ctx.root, report), command);
  if (word !== undefined || !whole) {
    const { show } = await import("../../frame.ts");
    if (word === undefined) return show(L.epicsFrame(ctx.root, report), { name: "epics", aspects: { ...command.aspects, ...Object.fromEntries(report.epics.map((e) => [e.name, "here"])) } });
    const member = E.epicMembership(ctx.config, (i) => E.baseFields(i, view.health));
    return show(L.epicsWord(ctx.root, word, report, facts.items, (i) => member(i).includes(word), whole), command);
  }
  const { meter } = await import("../../style.ts");
  const name = Math.max(8, ...report.epics.map((e) => e.name.length));
  for (const e of report.epics)
    console.log(`${e.name.padEnd(name)} ${meter(e.percent, 100)} ${String(e.percent).padStart(3)}%  ${e.closed}/${e.total} closed${refused(e.refused)} · ${e.open} open · ${e.active} active · ${e.held} held${e.about ? `  ${e.about}` : ""}`);
  const t = report.totals;
  console.log(`${"register".padEnd(name)} ${meter(t.percent, 100)} ${String(t.percent).padStart(3)}%  ${t.closed}/${t.work} closed${refused(t.refused)} · ${t.open} open · ${t.active} active · ${t.held} held · ${t.covered} in an epic`);
  const ids = (xs: string[]) => `${xs.slice(0, 12).join(" ")}${xs.length > 12 ? " …" : ""}`;
  console.log(`uncovered  ${report.uncovered.length ? `${report.uncovered.length}: ${ids(report.uncovered)}` : "none"}`);
  console.log(`overlaps   ${report.overlaps.length ? `${report.overlaps.length}: ${report.overlaps.slice(0, 8).map((o) => `${o.id} (${o.epics.join(", ")})`).join("; ")}${report.overlaps.length > 8 ? " …" : ""}` : "none"}`);
  return 0;
}

export const command: Command = {
  name: "epics",
  group: "workflow",
  family: "register",
  order: 75,
  ids: { "": "epics.name" },
  mode: "show",
  booleans: ["all"],
  aspects: { finished: "here", uncovered: "here", overlaps: "here" },
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "the epics: each one's items by effective state and % complete, uncovered items, overlaps",
  usage: [
    "epics [--json]                        the epics with work left, most open first: [epic.NAME] selectors plus the register's initiative rows",
    "epics [NAME] [--all]                  what is open in one epic; or finished, uncovered (items in no epic), overlaps (items in two or more)",
    "epics --all                           every epic with its items by state (held in a held initiative counts as held) and % of what was not refused",
  ],
  reads: ["items", "config"],
  facts: ["item"],
  run: epicsRun,
};
