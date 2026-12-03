// needle drydock: a disposable copy of a repository to try needlestack on —
// steer agents, break gates, run the MCP — with nothing at stake. The default
// hull is examples/widget-repo, which has a real defect (WG-1) to fix.

import { cpSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const DEFAULT = new URL("../../../examples/widget-repo", import.meta.url).pathname;
const SKIP = new Set([".git", ".needle", "node_modules"]);

function git(cwd: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", "-c", "user.email=drydock@localhost", "-c", "user.name=drydock", "-c", "commit.gpgsign=false", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString().trim()}`);
}

export function launch(from = DEFAULT): string {
  const source = resolve(from);
  if (!existsSync(source)) throw new Error(`nothing to put in drydock at ${source}`);
  const dock = mkdtempSync(join(tmpdir(), `drydock-${basename(source)}-`));
  cpSync(source, dock, { recursive: true, filter: (p) => p === source || !SKIP.has(basename(p)) });
  git(dock, "init", "-q", "-b", "main");
  git(dock, "add", "-A");
  git(dock, "commit", "-qm", `drydock: ${basename(source)}`);
  return dock;
}

export function launchNote(dock: string, hasConfig: boolean): string {
  return [
    `⚓ drydock ready at ${dock}`,
    hasConfig ? "" : "   (no Needlefile/.haystack: run `needle init` there first)",
    "",
    `   cd ${dock}`,
    "   needle                     # orient",
    "   hs atlas · hs punchlist    # the map and the defects",
    "   needle serve --actor &     # tower + an agent actor (page on :7427)",
    "   needle steer --agent claude --follow   # needs an [agent.claude] profile in .haystack",
    "   needle mcp                 # plug any agent harness in",
    "",
    "   Delete the directory when you are done; nothing points at it.",
  ]
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n");
}
