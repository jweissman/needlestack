// Builds the docs site (NS-481): a thin caller of `hs site`, kept so .github/workflows/site.yml and its tests work unchanged.
//   bun scripts/site.ts                 build into site/ (git-ignored)
//   bun scripts/site.ts --out DIR       somewhere else
// The renderer lives in apps/haystack/src/site.ts.

import { copyFileSync, mkdirSync } from "node:fs";
import { join, relative } from "node:path";
import { build as buildSite, documents as documentsOf } from "../apps/haystack/src/site.ts";
import { COMMANDS } from "../apps/haystack/src/commands/index.ts";

export { commandsIndex, pageOf, relink } from "../apps/haystack/src/site.ts";

const ROOT = join(import.meta.dir, "..");
export const documents = (root = ROOT) => documentsOf(root);
export const build = (out: string, root = ROOT) => buildSite(out, root, COMMANDS);

if (import.meta.main) {
  const i = process.argv.indexOf("--out");
  const out = i > 0 ? process.argv[i + 1]! : join(ROOT, "site");
  const scene = process.argv.indexOf("--scene");
  if (scene > 0) { mkdirSync(out, { recursive: true }); copyFileSync(process.argv[scene + 1]!, join(out, "scene.mp4")); }
  const files = build(out);
  console.log(`site: ${files.length} files in ${relative(process.cwd(), out) || "."}`);
}
