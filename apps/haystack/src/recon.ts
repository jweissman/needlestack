// Recon: a cheap, deterministic portrait of the repository from git and the
// tracked tree. No model involved; every number says what it counted.

import type { RunContext } from "./run-context.ts";
import { gitRaw } from "./git.ts";
import { kindOf, readSources } from "./source-reads.ts";
import { trunkChanges } from "./trunk-changes.ts";

export interface Recon {
  window_days: number;
  files: { tracked: number; by_area: { area: string; files: number; tests: number }[]; by_extension: Record<string, number> };
  tests: { files: number; source_files: number; ratio: number };
  hotspots: { path: string; commits: number }[];
  largest: { path: string; lines: number }[];
  markers: { todo: number; fixme: number; top: { path: string; count: number }[] };
  authorship: { commits: number; agent: number; human: number; agents: Record<string, number> };
}

/** A commit that says an agent wrote it, or wrote it with someone. */
const BY_AGENT = /^Written by agent:(\S+)|^Co-Authored-By:\s*(Claude|Codex|Copilot|Cursor|Gemini|Devin|Aider)\b/im;

const git = (root: string, ...args: string[]) => gitRaw(root, ...args) ?? "";

/** A text's lines, and how often it says TODO and FIXME. */
const sizeOf = (text: string): [lines: number, todo: number, fixme: number] => [text.split("\n").length - (text.endsWith("\n") ? 1 : 0), (text.match(/\bTODO\b/g) ?? []).length, (text.match(/\bFIXME\b/g) ?? []).length];

export async function recon(ctx: RunContext, windowDays = 30): Promise<Recon> {
  const { root } = ctx;
  const tracked = git(root, "ls-files").split("\n").filter(Boolean);
  // What a file is for is the file table's to say, so hs repo and hs repo areas count the same (NS-816).
  const kinds = new Map(tracked.map((p) => [p, kindOf(p)]));
  const areas = new Map<string, { files: number; tests: number }>();
  const ext: Record<string, number> = {};
  for (const p of tracked) {
    const parts = p.split("/");
    const area = parts.length > 2 && ["apps", "packages", "libs", "services", "src"].includes(parts[0]!) ? `${parts[0]}/${parts[1]}` : parts.length > 1 ? parts[0]! : "(root)";
    const a = areas.get(area) ?? { files: 0, tests: 0 };
    a.files++;
    if (kinds.get(p) === "test") a.tests++;
    areas.set(area, a);
    const e = /\.([^./]+)$/.exec(p)?.[1] ?? "(none)";
    ext[e] = (ext[e] ?? 0) + 1;
  }
  const testFiles = tracked.filter((p) => kinds.get(p) === "test").length;
  const sourceFiles = tracked.filter((p) => kinds.get(p) === "code").length;

  // Churn: how often each file changed in the window.
  const churn = new Map<string, number>();
  const here = new Set(tracked);
  for (const { files } of await trunkChanges(ctx, windowDays)) for (const p of files) if (here.has(p)) churn.set(p, (churn.get(p) ?? 0) + 1);

  // Sizes and markers, over every tracked source file (NS-815); one deleted here has none.
  const sizes: { path: string; lines: number }[] = [];
  const markerCounts: { path: string; count: number }[] = [];
  let todo = 0;
  let fixme = 0;
  for (const [p, [lines, t, f]] of await readSources(root, tracked.filter((p) => kinds.get(p) === "code" || kinds.get(p) === "test"), "sizes", `${sizeOf}`, sizeOf)) {
    sizes.push({ path: p, lines });
    todo += t;
    fixme += f;
    if (t + f) markerCounts.push({ path: p, count: t + f });
  }

  // Authorship: commits whose message records an agent were written by one, or with one.
  const log = git(root, "log", `--since=${windowDays}.days`, "--format=%H%x1f%B%x1e");
  const commits = log.split("\x1e").map((c) => c.trim()).filter(Boolean);
  const agents: Record<string, number> = {};
  let agent = 0;
  for (const c of commits) {
    const m = BY_AGENT.exec(c);
    const who = m && (m[1] ?? m[2])!.toLowerCase();
    if (who) {
      agent++;
      agents[who] = (agents[who] ?? 0) + 1;
    }
  }

  return {
    window_days: windowDays,
    files: {
      tracked: tracked.length,
      by_area: [...areas].map(([area, a]) => ({ area, ...a })).sort((a, b) => b.files - a.files).slice(0, 10),
      by_extension: Object.fromEntries(Object.entries(ext).sort((a, b) => b[1] - a[1]).slice(0, 8)),
    },
    tests: { files: testFiles, source_files: sourceFiles, ratio: sourceFiles ? +(testFiles / sourceFiles).toFixed(2) : 0 },
    hotspots: [...churn].map(([path, commits]) => ({ path, commits })).sort((a, b) => b.commits - a.commits).slice(0, 8),
    largest: sizes.sort((a, b) => b.lines - a.lines).slice(0, 5),
    markers: { todo, fixme, top: markerCounts.sort((a, b) => b.count - a.count).slice(0, 5) },
    authorship: { commits: commits.length, agent, human: commits.length - agent, agents },
  };
}
