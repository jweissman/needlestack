// A provider that reports identity gaps (NS-539). A scenario with an authored id tag (@TR-001) is a pin. A scenario
// without one is not given an id here: it is listed under `unidentified`, with where it is written. hs adopt ids then
// counts the gaps and suggests ids for a person to review. The provider never derives an id from the title, the file
// name or the line number.
//
//   hs adopt ids                      the census and suggested ids
//   hs adopt ids --patch ids.md       a list to review and apply with your own tools
import { readdirSync, readFileSync } from "node:fs";
import { emit, manifest, revision, type Capability, type Pin, type Unidentified } from "../../../packages/provider/src/index.ts";

const capabilities: Capability[] = [];
const pins: Pin[] = [];
const unidentified: Unidentified[] = [];

for (const name of readdirSync("features").filter((f) => f.endsWith(".feature")).sort()) {
  const capability = name.replace(/\.feature$/, "");
  capabilities.push({ id: capability });
  let tags: string[] = [];
  readFileSync(`features/${name}`, "utf8").split("\n").forEach((raw, k) => {
    const line = raw.trim();
    if (line.startsWith("@")) return void (tags = line.split(/\s+/));
    const scenario = /^Scenario:\s*(.*)$/.exec(line);
    if (!scenario) return;
    const id = tags.find((t) => /^@[A-Z]+-\d+$/.test(t))?.slice(1);
    const where = { file: `features/${name}`, line: k + 1 };
    if (id) pins.push({ id, capability, claim: scenario[1]!, holds: true, proofs: [{ file: where.file, test: scenario[1]! }], declared: where });
    else unidentified.push({ kind: "pin", ...where, text: scenario[1]!, under: capability });
    tags = [];
  });
}

emit(manifest({ revision: revision(), capabilities, pins, unidentified }));
