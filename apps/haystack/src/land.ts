// Landing, rung 0 (docs/design/2026-12-01-haystack-owns-the-work.md): stack
// lanes on the trunk in a scratch integration worktree with the configured
// strategy, run the landing gate once over the batch, and move the trunk only
// if it passes. A failed batch is bisected (NS-26): split it in half, gate each
// half, recurse to the culprit change or changes, and land the rest.
// Deterministic, local, trunk-based; every landing leaves a receipt in
// <git common dir>/haystack/landings/.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Gate } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./execute.ts";
import { expandSources, planSetState, readRegister } from "./register.ts";
import { DEFAULT_VERIFY, gates, runGate, type GateResult } from "./gate.ts";
import { commonDir, markLanded, readLanes, type LandedMark } from "./lanes.ts";

export type Strategy = "rebase-ff" | "squash" | "merge";
export const STRATEGIES: Strategy[] = ["rebase-ff", "squash", "merge"];

export interface Change {
  /** What was asked for: a lane id or a branch name. */
  name: string;
  branch: string;
  item?: string;
  /** The lane's id, when the change is a lane. */
  lane?: string;
}

export interface ChangeResult extends Change {
  status: "stacked" | "conflict" | "empty" | "deferred" | "culprit";
  commits: number;
  /** The change's branch tip when it was stacked. */
  tip?: string;
  detail?: string;
}

export interface Landing {
  id: string;
  at: string;
  trunk: string;
  strategy: Strategy;
  /** Trunk before, and the integration head that lands (or the failed batch's, if nothing does). */
  from: string;
  head: string;
  /** The gate over what lands, else over the failed batch. */
  gate?: GateResult;
  /** How many times the gate ran: 1, plus the bisect's trials. */
  gateRuns: number;
  status: "landed" | "dry-run" | "gate-failed" | "nothing-to-land";
  changes: ChangeResult[];
  /** Register items the landing commit closed. */
  closed: string[];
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

const okGit = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" }).exitCode === 0;
const ok = okGit;

/** A lane id (or its register item), else a local branch; a clone lane's commits are fetched home first. */
export async function findChange(root: string, name: string): Promise<Change | undefined> {
  const lane = (await readLanes(root)).find((l) => l.id === name || l.item === name);
  if (lane) {
    if (lane.kind === "clone" && ok(lane.path, "rev-parse", "--verify", "--quiet", lane.branch)) git(root, "fetch", "--quiet", lane.path, `+${lane.branch}:${lane.branch}`);
    return { name, branch: lane.branch, item: lane.item, lane: lane.id };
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

const sq = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/**
 * git's own options for the integration worktree's cherry-picks and merges (NS-95): register sources
 * merge by row id (hs register merge), so a state change and a new row never conflict. Nothing is
 * written to the repository's config or attributes; the options live as long as the command.
 */
export function registerDriver(root: string, config: RunContext["config"], dir: string): string[] {
  const sources = expandSources(root, config.register?.sources);
  if (!sources.length) return [];
  const attributes = join(dir, "register-attributes");
  writeFileSync(attributes, `${sources.map((s) => `/${s.replace(/^\.?\//, "")} merge=hs-register`).join("\n")}\n`);
  const cli = join(import.meta.dir, "cli.ts");
  return ["-c", `core.attributesFile=${attributes}`, "-c", `merge.hs-register.name=hs register merge`, "-c", `merge.hs-register.driver=${sq(process.execPath)} ${sq(cli)} register merge %O %A %B`];
}

/** Put one change on top of the integration head; leaves the worktree clean either way. */
function stack(wt: string, change: Change, base: string, strategy: Strategy, driver: string[] = []): Pick<ChangeResult, "status" | "detail"> {
  const ok = (cwd: string, ...args: string[]) => okGit(cwd, ...driver, ...args);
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

  const driver = registerDriver(wt, config, dir);
  const results: ChangeResult[] = [];
  let gate: GateResult | undefined;
  let gateRuns = 0;
  let head = from;
  const closed: string[] = [];
  try {
    const batch = config.land?.batch ?? Infinity;
    for (const [i, c] of changes.entries()) {
      const base = git(root, "merge-base", from, c.branch);
      const commits = Number(git(root, "rev-list", "--count", `${base}..${c.branch}`));
      const tip = git(root, "rev-parse", `refs/heads/${c.branch}`);
      if (i >= batch) results.push({ ...c, commits, tip, status: "deferred", detail: `over [land] batch = ${batch}` });
      else if (!commits) results.push({ ...c, commits, tip, status: "empty", detail: `nothing on ${c.branch} that ${trunk} lacks` });
      else results.push({ ...c, commits, tip, ...stack(wt, c, base, strategy, driver) });
    }
    head = git(wt, "rev-parse", "HEAD");
    // The gate sees a batch exactly as it would land: run it in the integration worktree.
    const { name, gate: g } = landGate(config);
    const gateCtx = { ...ctx, root: wt, config: { ...config, gate: { ...config.gate, [name]: g } } };
    const trial = async (cs: ChangeResult[]): Promise<{ head: string; gate?: GateResult }> => {
      git(wt, "reset", "--hard", "--quiet", from);
      for (const c of cs) if (stack(wt, c, git(root, "merge-base", from, c.branch), strategy, driver).status !== "stacked") return { head: from };
      const h = git(wt, "rev-parse", "HEAD");
      gateRuns++;
      return { head: h, gate: await runGate({ ...gateCtx, revision: h.slice(0, 12) }, name) };
    };
    if (head !== from) {
      gateRuns++;
      gate = await runGate({ ...gateCtx, revision: head.slice(0, 12) }, name);
    }
    if (gate && !gate.passed) {
      // Bisect: `good` only grows on a passing gate, so what lands is exactly what was last gated.
      const good: ChangeResult[] = [];
      const bisect = async (cands: ChangeResult[], failed?: GateResult): Promise<void> => {
        if (cands.length === 1) {
          const why = failed ? `fails gate ${failed.name}${failed.failures[0] ? `: ${failed.failures[0]}` : ""}` : "does not apply without the rest of the batch";
          Object.assign(cands[0]!, { status: "culprit", detail: why });
          return;
        }
        const mid = Math.ceil(cands.length / 2);
        const [left, right] = [cands.slice(0, mid), cands.slice(mid)];
        const t = await trial([...good, ...left]);
        if (t.gate?.passed) {
          good.push(...left);
          [head, gate] = [t.head, t.gate];
          // good + right is the set that just failed: no need to gate it again.
          return bisect(right, failed);
        }
        await bisect(left, t.gate);
        const u = await trial([...good, ...right]);
        if (u.gate?.passed) {
          good.push(...right);
          [head, gate] = [u.head, u.gate];
        } else await bisect(right, u.gate);
      };
      await bisect(results.filter((c) => c.status === "stacked"), gate);
    }
    if (gate?.passed && !opts.dryRun) {
      // Haystack owns the lifecycle (NS-135): the landing commit closes the landed lanes' register items.
      git(wt, "reset", "--hard", "--quiet", head);
      const { items } = await readRegister(wt, config.register);
      for (const c of results.filter((r) => r.status === "stacked")) {
        const item = items.find((i) => i.id === (c.item ?? c.name));
        if (!item || item.state === "closed") continue;
        const patch = await planSetState(wt, config.register, item.id, "closed");
        await Bun.write(join(wt, patch.path), patch.next);
        git(wt, "add", "--", patch.path);
        closed.push(item.id);
      }
      if (closed.length) {
        git(wt, "commit", "--quiet", "-m", `Land ${closed.join(" ")}: close ${closed.length === 1 ? "its register item" : "their register items"}`);
        head = git(wt, "rev-parse", "HEAD");
      }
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
    // The lanes' branches keep their own commits (rebase-ff cherry-picks; squash and merge make new ones): record what landed so they stop showing as ahead (NS-258).
    const marks: Record<string, LandedMark> = {};
    for (const c of results) if (c.status === "stacked" && c.lane && c.tip) marks[c.lane] = { at: new Date().toISOString(), landing: id, trunk, sha: head, tip: c.tip };
    await markLanded(root, marks);
  }
  const receipt = join(dir, "landings", `${id}.json`);
  const landing: Landing = { id, at: new Date().toISOString(), trunk, strategy, from, head, gate, gateRuns, status, changes: results, closed, receipt };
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
  if (l.closed.length) lines.push(`  closed: ${l.closed.join(" ")}`);
  for (const f of l.gate?.failures ?? []) lines.push(`  gate: ${f}`);
  if (l.gateRuns > 1) lines.push(`  bisected: the gate ran ${l.gateRuns} times`);
  lines.push(`  receipt → ${l.receipt}`);
  return lines.join("\n");
}
