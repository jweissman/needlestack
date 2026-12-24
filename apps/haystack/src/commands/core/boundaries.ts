import { tell } from "../../envelope.ts";
import { collecting } from "../../observation.ts";
import type { Call, Command } from "../registry.ts";

async function boundariesRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = collecting(await call.context());
  // The architecture as a check (boundaries.ts): which imports cross a line, and which files knot together.
  const { checkBoundary, mermaidBoundary, placedFiles, renderBoundary, updateBaseline } = await import("../../boundaries.ts");
  const all = Object.entries(ctx.config.boundary ?? {}).filter(([n]) => !action || n === action);
  if (!all.length) {
    if (json && !action) return console.log("[]"), 0;
    console.log(action ? `no boundary ${action} (.haystack [boundary.${action}])` : "no boundaries declared: add [boundary.NAME] modules = {…} allow = {…} to .haystack (docs/ontology.md#boundaries)");
    return action ? 2 : 0;
  }
  if (o.flags.has("mermaid")) {
    // A picture, not a gate (NS-529): only the flowchart on stdout, exit 0 whatever the violations.
    if (all.length > 1) return (console.error(`--mermaid draws one boundary: name it (${all.map(([n]) => n).join(", ")})`), 2);
    const [n, b] = all[0]!;
    console.log(mermaidBoundary(b, await checkBoundary(ctx.root, n, b)));
    return 0;
  }
  if (o.flags.has("files")) {
    // A listing, not a gate (NS-792): which module each file it reads is in, a line each, to compare with another classifier.
    if (all.length > 1) return (console.error(`--files lists one boundary: name it (${all.map(([n]) => n).join(", ")})`), 2);
    const files = await placedFiles(ctx.root, all[0]![1]);
    if (json) console.log(JSON.stringify(files, null, 2));
    else for (const f of files) console.log(`${f.path}\t${f.module ?? "-"}`);
    return 0;
  }
  let code = 0;
  const results = [];
  for (const [n, b] of all) {
    const r = await checkBoundary(ctx.root, n, b);
    if (o.flags.has("update") || o.flags.has("adopt")) {
      const next = updateBaseline(ctx.root, b, r, o.flags.has("adopt"));
      console.error(`${n}: baseline now ${next.violations.length} known violation(s), knot ${next.knot} → ${b.baseline}`);
    }
    if (r.status === "regressed" && !o.flags.has("adopt")) code = 1;
    results.push(r);
    if (!json) console.log(renderBoundary(r, { all: o.flags.has("all") }));
  }
  if (json) tell({ verdict: code ? "fails" : "holds" }), console.log(JSON.stringify(results, null, 2));
  return code;
}

export const command: Command = {
  name: "boundaries",
  aliases: ["boundary"],
  group: "core",
  family: "proof",
  order: 150,
  mode: "check",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["adopt", "update", "all", "mermaid", "files"],
  summary: "module boundaries: imports crossing a line, cycles, the largest knot",
  usage: ["boundaries [NAME] [--all] [--update|--adopt] [--json] [--mermaid | --files]", "                                      module boundaries: imports crossing a line, module cycles, the largest knot", "                                      of files; a ratchet over the set of violations (--adopt writes the first baseline);", "                                      --mermaid prints one boundary as a Mermaid flowchart (crossings dotted red);", "                                      --files lists every file one boundary reads and its module (- for none), a tab between"],
  facts: ["import"],
  examples: ["boundaries", "boundaries layers --json", "boundaries layers --mermaid"],
  see: ["domains", "verify", "lint"],
  acts: ["write files"],
  run: boundariesRun,
};
