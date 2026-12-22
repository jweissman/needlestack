// hs domains (NS-435): a boundary's modules as domains, with open work, violations, churn, lines and a stated risk.

import { readRegister } from "../../register.ts";
import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function domainsRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const D = await import("../../domains.ts");
  const all = ctx.config.boundary ?? {};
  const pick = D.pickBoundary(all, one(o, "boundary"));
  if (!pick) {
    console.log(one(o, "boundary") ? `no boundary ${one(o, "boundary")} (.haystack [boundary.${one(o, "boundary")}])` : "no boundary with allow edges: add [boundary.NAME] modules = {…} allow = {…} to .haystack");
    return 2;
  }
  const facts = await readRegister(ctx.root, ctx.config.register);
  const report = await D.domainReport(ctx.root, pick.name, pick.chosen, all[pick.name]!, facts.items);
  if (o.flags.has("mermaid")) {
    const m = D.renderMermaid(report);
    console.log(o.flags.has("markdown") ? `\`\`\`mermaid\n${m}\n\`\`\`` : m);
  } else if (json) console.log(JSON.stringify(report, null, 2));
  else console.log(D.renderDomains(report));
  return 0;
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
  usage: ["domains [--boundary NAME] [--mermaid [--markdown]] [--json]", "                                      each module of a boundary with the open items placed in it (by cited files, then", "                                      capability), its violations, 30-day churn, lines and a stated risk; ranked"],
  reads: ["items", "config"],
  beyond: ["import graph", "git log"],
  examples: ["domains", "domains --mermaid"],
  see: ["boundaries", "repo", "recon"],
  run: domainsRun,
};
