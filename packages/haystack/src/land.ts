// Landing, rung 0 (docs/design/2026-12-01-haystack-owns-the-work.md): stack
// lanes on the trunk in a scratch integration worktree with the configured
// strategy, run the landing gate once over the batch, and move the trunk only
// if it passes. Deterministic, local, trunk-based; every landing leaves a
// receipt in <git common dir>/haystack/landings/. Bisecting a failed batch is
// NS-26; until then a failed gate lands nothing.

import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Gate } from "../../protocol/src/index.ts";
import type { RunContext } from "./execute.ts";
import { DEFAULT_VERIFY, gates, runGate, type GateResult } from "./gate.ts";
import { commonDir, readLanes } from "./lanes.ts";

export type Strategy = "rebase-ff" | "squash" | "merge";
export const STRATEGIES: Strategy[] = ["rebase-ff", "squash", "merge"];

export interface Change {
  /** What was asked for: a lane id or a branch name. */
  name: string;
  branch: string;
  item?: string;
}

export interface ChangeResult extends Change {
  status: "stacked" | "conflict" | "empty" | "deferred";
  commits: number;
  detail?: string;
}

export interface Landing {
  id: string;
  at: string;
  trunk: string;
  strategy: Strategy;
  /** Trunk before, and the integration head the gate ran on. */
  from: string;
  head: string;
  gate?: GateResult;
  status: "landed" | "dry-run" | "gate-failed" | "nothing-to-land";
  changes: ChangeResult[];
  receipt: string;
}

export interface LandOptions {
  into?: string;
  strategy?: string;
  dryRun?: boolean;
}

function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", ...args], { cwd, stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString().trim();
}

const ok = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" }).exitCode === 0;

/** A lane id (or its register item), else a local branch; a clone lane's commits are fetched home first. */
export async function findChange(root: string, name: string): Promise<Change | undefined> {
  const lane = (await readLanes(root)).find((l) => l.id === name || l.item === name);
  if (lane) {
    if (lane.kind === "clone" && ok(lane.path, "rev-parse", "--verify", "--quiet", lane.branch)) git(root, "fetch", "--quiet", lane.path, `+${lane.branch}:${lane.branch}`);
    return { name, branch: lane.branch, item: lane.item };
  }
  return ok(root, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`) ? { name, branch: name } : undefined;
}

/** The trunk to land on: --into, else [land] trunk, else main, else the current branch. */
function trunkBranch(root: string, into?: string): string {
  if (into) return into;
  if (ok(root, "rev-parse", "--verify", "--quiet", "refs/heads/main")) return "main";
  return git(root, "symbolic-ref", "--short", "HEAD");
}

/** [gate.<land.gate>] if defined, else verify plus repo:test; [land] offload adds its support task last. */
export function landGate(config: RunContext["config"]): { name: string; gate: Gate } {
  const name = config.land?.gate ?? "land";
  const base: Gate = gates(config)[name] ?? {
    description: "The landing gate: verify, plus the repository's tests",
    requires: [...DEFAULT_VERIFY.requires, ...(config.support?.test ? ["repo:test"] : [])],
  };
  const offload = config.land?.offload;
  return { name, gate: offload ? { ...base, requires: [...base.requires, `repo:${offload}`] } : base };
}

/** Put one change on top of the integration head; leaves the worktree clean either way. */
function stack(wt: string, change: Change, base: string, strategy: Strategy): Pick<ChangeResult, "status" | "detail"> {
  const range = `${base}..${change.branch}`;
  if (strategy === "rebase-ff") {
    if (ok(wt, "cherry-pick", "--allow-empty", range)) return { status: "stacked" };
    ok(wt, "cherry-pick", "--abort");
  } else if (strategy === "squash") {
    if (ok(wt, "merge", "--squash", change.branch)) {
      const subjects = git(wt, "log", "--reverse", "--format=- %s", range);
      git(wt, "commit", "--allow-empty", "-m", `Land ${change.item ?? change.name}\n\n${subjects}`);
      return { status: "stacked" };
    }
    git(wt, "reset", "--hard", "--quiet", "HEAD");
  } else {
    if (ok(wt, "merge", "--no-ff", "-m", `Land ${change.item ?? change.name}`, change.branch)) return { status: "stacked" };
    ok(wt, "merge", "--abort");
  }
  return { status: "conflict", detail: `does not apply on the batch with ${strategy}` };
}

export async function land(ctx: RunContext, names: string[], opts: LandOptions = {}): Promise<Landing> {
  const { root, config } = ctx;
  const strategy = (opts.strategy ?? config.land?.strategy ?? "rebase-ff") as Strategy;
  if (!STRATEGIES.includes(strategy)) throw new Error(`unknown strategy "${strategy}" (${STRATEGIES.join(", ")})`);
  const trunk = trunkBranch(root, opts.into ?? config.land?.trunk);
  const changes: Change[] = [];
  for (const n of names) {
    const c = await findChange(root, n);
    if (!c) throw new Error(`${n} is neither a lane (hs lane list) nor a branch`);
    changes.push(c);
  }

  const id = `land-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const dir = join(commonDir(root), "haystack");
  const wt = join(dir, "integration", id);
  const from = git(root, "rev-parse", `refs/heads/${trunk}`);
  mkdirSync(join(dir, "integration"), { recursive: true });
  git(root, "worktree", "add", "--quiet", "--detach", wt, from);

  const results: ChangeResult[] = [];
  let gate: GateResult | undefined;
  let head = from;
  try {
    const batch = config.land?.batch ?? Infinity;
    for (const [i, c] of changes.entries()) {
      const base = git(root, "merge-base", from, c.branch);
      const commits = Number(git(root, "rev-list", "--count", `${base}..${c.branch}`));
      if (i >= batch) results.push({ ...c, commits, status: "deferred", detail: `over [land] batch = ${batch}` });
      else if (!commits) results.push({ ...c, commits, status: "empty", detail: `nothing on ${c.branch} that ${trunk} lacks` });
      else results.push({ ...c, commits, ...stack(wt, c, base, strategy) });
    }
    head = git(wt, "rev-parse", "HEAD");
    if (head !== from) {
      // The gate sees the batch exactly as it would land: run it in the integration worktree.
      const { name, gate: g } = landGate(config);
      gate = await runGate({ ...ctx, root: wt, revision: head.slice(0, 12), config: { ...config, gate: { ...config.gate, [name]: g } } }, name);
    }
  } finally {
    git(root, "worktree", "remove", "--force", wt);
    rmSync(wt, { recursive: true, force: true });
  }

  let status: Landing["status"] = !gate ? "nothing-to-land" : !gate.passed ? "gate-failed" : opts.dryRun ? "dry-run" : "landed";
  if (status === "landed") {
    // Fast-forward the trunk; compare-and-swap so a trunk that moved meanwhile is never clobbered.
    const current = ok(root, "symbolic-ref", "--quiet", "HEAD") ? git(root, "symbolic-ref", "--short", "HEAD") : "";
    if (current === trunk) git(root, "merge", "--ff-only", "--quiet", head);
    else git(root, "update-ref", `refs/heads/${trunk}`, head, from);
  }
  const receipt = join(dir, "landings", `${id}.json`);
  const landing: Landing = { id, at: new Date().toISOString(), trunk, strategy, from, head, gate, status, changes: results, receipt };
  await Bun.write(receipt, `${JSON.stringify(landing, null, 2)}\n`);
  return landing;
}

export function renderLanding(l: Landing): string {
  const verdict = {
    landed: `✓ landed on ${l.trunk}: ${l.from.slice(0, 8)} → ${l.head.slice(0, 8)} (${l.strategy})`,
    "dry-run": `✓ would land on ${l.trunk}: ${l.from.slice(0, 8)} → ${l.head.slice(0, 8)} (${l.strategy}, dry run)`,
    "gate-failed": `✗ gate ${l.gate?.name} failed; ${l.trunk} stays at ${l.from.slice(0, 8)}`,
    "nothing-to-land": `✗ nothing to land; ${l.trunk} stays at ${l.from.slice(0, 8)}`,
  }[l.status];
  const lines = [verdict, ...l.changes.map((c) => `  ${c.status.padEnd(9)} ${c.name} (${c.branch}, ${c.commits} commit${c.commits === 1 ? "" : "s"})${c.detail ? ` — ${c.detail}` : ""}`)];
  for (const f of l.gate?.failures ?? []) lines.push(`  gate: ${f}`);
  lines.push(`  receipt → ${l.receipt}`);
  return lines.join("\n");
}
