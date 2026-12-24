// hs domains (NS-435): a boundary's modules as domains, with open work, violations, churn, lines and a stated risk.

import { basename } from "node:path";
import { readRegister } from "../../register.ts";
import type { Report } from "../../report.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function domainsRun(call: Call): Promise<Report | number> {
  const { o, json } = call;
  const ctx = await call.context();
  const D = await import("../../domains.ts");
  const all = ctx.config.boundary ?? {};
  const pick = D.pickBoundary(all, one(o, "boundary"));
  if (!pick) {
    const named = one(o, "boundary");
    // Nothing declared is an answer (NS-769); a boundary or a module asked for by name is not there.
    const none = !named && (call.action === undefined || call.action === "all");
    const says = named ? `no boundary ${named} (.haystack [boundary.${named}])` : D.NONE;
    return { page: none && json ? JSON.stringify({ domains: [], next: D.NONE }) : none ? `DOMAINS  ${D.NONE}` : says, exit: none ? 0 : 2 };
  }
  const facts = await readRegister(ctx.root, ctx.config.register);
  const report = await D.domainReport(ctx.root, pick.name, pick.chosen, all[pick.name]!, facts.items);
  if (o.flags.has("mermaid")) {
    const m = D.renderMermaid(report);
    return { page: o.flags.has("markdown") ? `\`\`\`mermaid\n${m}\n\`\`\`` : m };
  }
  const word = call.action;
  const d = report.domains.find((x) => x.module === word);
  // --json gives the whole report whatever the word; only the screen refuses one that is no module.
  if (!json && word !== undefined && word !== "all" && !d) return console.error(`hs: no domain ${word}: ${report.domains.map((x) => x.module).join(" · ")}`), 2;
  if (d && word !== "all") return { data: report, page: D.domainFrame(report, d, facts.items) };
  if (word !== undefined) return { data: report, page: D.renderDomains(report, basename(ctx.root)) };
  // Each domain's name is a word to type.
  const aspects = { ...command.aspects, ...Object.fromEntries(report.domains.map((d) => [d.module, "here"])) };
  return { data: report, page: D.domainsFrame(report, basename(ctx.root)), of: { name: command.name, aspects } };
}

export const command: Command = {
  name: "domains",
  group: "core",
  family: "repo",
  order: 155,
  ids: { "": "domains.module" },
  mode: "show",
  booleans: ["mermaid", "markdown"],
  summary: "a boundary's modules as domains: open work, violations, churn, lines, risk",
  aspects: { all: "here" },
  usage: ["domains all|MODULE                    the table with how it ranks; or one domain and its open items", "domains [--boundary NAME] [--mermaid [--markdown]] [--json]", "                                      each module of a boundary with the open items placed in it (by cited files, then", "                                      capability), its violations, 30-day churn, lines and a stated risk; ranked"],
  reads: ["items", "config"],
  facts: ["import", "file_change"],
  examples: ["domains", "domains --mermaid"],
  see: ["boundaries", "repo", "recon"],
  run: domainsRun,
};
