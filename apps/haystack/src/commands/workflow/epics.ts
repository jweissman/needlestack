// hs epics (NS-436): the register by epic, with coverage.

import { readRegister } from "../../register.ts";
import type { Call, Command } from "../registry.ts";

/** Closed and not delivered: a wontfix, a duplicate, superseded. It is not in the percentage. */
const refused = (n: number) => (n ? ` (${n} refused)` : "");

async function epicsRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  const E = await import("../../epics.ts");
  const { viewOf } = await import("../../sprint.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const view = viewOf(ctx.config);
  const report = E.epicsReport(facts.items, E.epicsOf(ctx.config, facts.items), view.epics!);
  if (json) return console.log(JSON.stringify(report, null, 2)), 0;
  const { meter } = await import("../../health.ts");
  const name = Math.max(8, ...report.epics.map((e) => e.name.length));
  for (const e of report.epics)
    console.log(`${e.name.padEnd(name)} ${meter(e.percent)} ${String(e.percent).padStart(3)}%  ${e.closed}/${e.total} closed${refused(e.refused)} · ${e.open} open · ${e.active} active · ${e.held} held${e.about ? `  ${e.about}` : ""}`);
  const t = report.totals;
  console.log(`${"register".padEnd(name)} ${meter(t.percent)} ${String(t.percent).padStart(3)}%  ${t.closed}/${t.work} closed${refused(t.refused)} · ${t.open} open · ${t.active} active · ${t.held} held · ${t.covered} in an epic`);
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
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "the epics: each one's items by effective state and % complete, uncovered items, overlaps",
  usage: ["epics [--json]                       [epic.NAME] selectors plus the register's initiative rows: items by effective state, % complete,", "                                      the register's totals, items in no epic, and items in two or more"],
  reads: ["items", "config"],
  facts: ["item"],
  run: epicsRun,
};
