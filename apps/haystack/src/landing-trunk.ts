// What a run of the landing queue asks of the world outside it: trunk's status and CI, each from the support task the repository declares,
// whether an entry is on trunk already, and the push to the one upstream (landing-run.ts decides what to do with the answers).

import type { RunContext } from "./run-context.ts";
import { execute } from "./execute.ts";
import { queueWords, whyFailed } from "./capability-run.ts";
import { gitOk, gitText } from "./git.ts";
import { REMOTE_MS } from "./history.ts";
import { landingHistory } from "./landing-history.ts";
import type { Publication, QueueItem } from "./landing-queue.ts";
import { readLanes, removeLane } from "./lanes.ts";

const quiet = () => {};

export type TrunkState = "green" | "red" | "unknown";
export interface TrunkStatus {
  state: TrunkState;
  /** Runs that failed since the last landing, as the task names them (NS-690). */
  failed?: string[];
  /** True when a trunk_status task is declared; false means nothing was asked, not that it is green. */
  declared: boolean;
  why: string;
}

/**
 * The runs a trunk_status task names as failed (NS-690): its lines that begin `failed run: `. A task that exits 0 may still
 * print them, for a run that failed since the last landing and passed when it ran again: green now, and worth a look.
 */
export const failedRuns = (lines: unknown): string[] => (Array.isArray(lines) ? lines : []).flatMap((l) => /^failed run: (.+)$/.exec(String(l).trim())?.[1] ?? []);

/** Trunk's status, asked of the declared support task. Never green by default. */
export async function trunkStatus(ctx: RunContext): Promise<TrunkStatus> {
  const name = ctx.config.land?.trunk_status;
  if (!name) return { state: "unknown", declared: false, why: "no [land] trunk_status declared" };
  const r = await execute(ctx, { run: `run-ts-${Date.now().toString(36)}`, capability: `repo:${name}`, args: [], origin: "direct" }, quiet);
  const runs = failedRuns((r.outputs as { tail?: unknown }).tail);
  const failed = runs.length ? { failed: runs } : {};
  if (r.status === "passed") return { state: "green", declared: true, why: `repo:${name} passed`, ...failed };
  const detail = whyFailed(r.outputs);
  if (r.status === "failed" && r.exit_code === 1) return { state: "red", declared: true, why: `repo:${name} says red${detail ? `: ${detail}` : ""}`, ...failed };
  return { state: "unknown", declared: true, why: `repo:${name} could not say (${r.status}${r.exit_code != null ? `, exit ${r.exit_code}` : ""})${detail ? `: ${detail}` : ""}` };
}

export interface CiStatus {
  state: "green" | "red" | "pending" | "unknown";
  why: string;
}

/** CI for one sha, asked of the declared `[land] ci_status` task, given the sha as "$1". */
export async function ciStatus(ctx: RunContext, sha: string): Promise<CiStatus> {
  const name = ctx.config.land?.ci_status;
  if (!name) return { state: "unknown", why: "no [land] ci_status declared" };
  const r = await execute(ctx, queueWords({ run: `run-ci-${Date.now().toString(36)}`, capability: `repo:${name}`, args: [sha], origin: "direct" }), quiet);
  const detail = whyFailed(r.outputs);
  if (r.status === "passed") return { state: "green", why: `repo:${name} says CI is green on ${sha.slice(0, 8)}` };
  if (r.status === "failed" && r.exit_code === 1) return { state: "red", why: `repo:${name} says CI is red on ${sha.slice(0, 8)}${detail ? `: ${detail}` : ""}` };
  if (r.status === "failed" && r.exit_code === 2) return { state: "pending", why: `CI on ${sha.slice(0, 8)} is still running` };
  return { state: "unknown", why: `repo:${name} could not say for ${sha.slice(0, 8)} (${r.status}${r.exit_code != null ? `, exit ${r.exit_code}` : ""})${detail ? `: ${detail}` : ""}` };
}

/** `[land] ci_poll` and `ci_timeout`, in seconds, as milliseconds. */
export const ciTimes = (land: RunContext["config"]["land"]) => ({ pollMs: (land?.ci_poll ?? 15) * 1000, timeoutMs: (land?.ci_timeout ?? 1800) * 1000 });

export const trunkSha = (root: string, trunk: string) => gitText(root, "rev-parse", "--verify", "--quiet", `${trunk}^{commit}`);
const isAncestor = (root: string, sha: string, ref: string) => gitOk(root, "merge-base", "--is-ancestor", sha, ref);
const refExists = (root: string, ref: string) => gitOk(root, "rev-parse", "--verify", "--quiet", ref);

/** Why an entry's commits are already on trunk, if they are: each is an ancestor of trunk (here or its remote), or was stacked by a landed hs land. */
export async function evidenceOf(root: string, item: QueueItem): Promise<string | undefined> {
  const refs = [item.trunk, `refs/remotes/origin/${item.trunk}`].filter((r) => refExists(root, r));
  const stacked = new Set<string>();
  for (const l of await landingHistory(root, new Date(0))) if (l.status === "landed") for (const c of l.changes) if (c.status === "stacked" && c.tip) stacked.add(c.tip);
  const how = item.refs.map((r) => (refs.some((t) => isAncestor(root, r.sha, t)) ? "on trunk" : stacked.has(r.sha) ? "stacked by a landed receipt" : undefined));
  return how.every(Boolean) ? [...new Set(how)].join(", ") : undefined;
}

export function destination(root: string, trunk: string) {
  const remote = gitText(root, "config", "--get", `branch.${trunk}.remote`);
  const ref = gitText(root, "config", "--get", `branch.${trunk}.merge`);
  const url = remote && gitText(root, "remote", "get-url", "--push", "--all", "--", remote);
  if (!remote || !ref?.startsWith("refs/heads/") || !url || url.includes("\n")) return;
  const endpoint = new Bun.CryptoHasher("sha256").update(url).digest("hex");
  return { remote, ref, endpoint, url };
}

/** Why trunk has no single upstream to publish to, with the fix; undefined when it has one (NS-600). */
export function noDestination(root: string, trunk: string): string | undefined {
  if (destination(root, trunk)) return;
  const remote = gitText(root, "config", "--get", `branch.${trunk}.remote`);
  const remotes = (gitText(root, "remote") ?? "").split("\n").filter(Boolean);
  if (!remote) {
    const r = remotes.includes("origin") ? "origin" : remotes[0];
    return r
      ? `needs ${trunk} to track a remote branch, and it tracks none: git branch --set-upstream-to=${r}/${trunk} ${trunk} (or push once with git push -u ${r} ${trunk})`
      : `needs a remote to push to, and this repository has none: git remote add origin URL, then git push -u origin ${trunk}`;
  }
  return `needs ${trunk}'s upstream (${remote}) to be a branch with one push URL: check git config branch.${trunk}.merge and git remote get-url --push --all ${remote}`;
}

/** Where trunk's remote branch is now, as the remote says; no sha where it has no such branch. */
function remoteTip(root: string, { remote, ref, url }: NonNullable<ReturnType<typeof destination>>): { sha?: string } | { failed: string } {
  const asked = Bun.spawnSync(["git", "ls-remote", "--refs", "--", url, ref], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: REMOTE_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  if (asked.exitedDueToTimeout) return { failed: `${remote} did not answer in ${REMOTE_MS / 1000} s` };
  if (asked.exitCode !== 0) return { failed: `could not read ${remote}/${ref}` };
  return { sha: asked.stdout.toString().trim().split("\t")[0] || undefined };
}

/**
 * Why what is about to be gated could not be published (NS-978): only a remote branch that is where trunk is can take it. Asked before the gate, which
 * takes minutes. A remote that does not answer is no reason: the gate may outlast it, and a saved landing is published later.
 */
export function outOfStep(root: string, trunk: string): string | undefined {
  const to = destination(root, trunk);
  const tip = trunkSha(root, trunk);
  const there = to && tip ? remoteTip(root, to) : undefined;
  if (!there || "failed" in there || !there.sha || there.sha === tip) return undefined;
  const name = `${to!.remote}/${to!.ref.replace("refs/heads/", "")}`;
  if (!isAncestor(root, there.sha, tip!)) return `${name} is at ${there.sha.slice(0, 8)}, which ${trunk} does not have: git pull --rebase ${to!.remote} ${trunk}`;
  const n = Number(gitText(root, "rev-list", "--count", `${there.sha}..${tip}`));
  return `${trunk} has ${n} commit${n === 1 ? "" : "s"} that ${name} does not: git push ${to!.remote} ${trunk}`;
}

export function publish(root: string, trunk: string, saved: Publication): { sha: string } | { failed: string } {
  const upstream = destination(root, trunk);
  if (!upstream || upstream.remote !== saved.remote || upstream.ref !== saved.ref || upstream.endpoint !== saved.endpoint)
    return { failed: "the saved upstream changed or is unavailable; restore it before resuming" };

  const prior = remoteTip(root, upstream);
  if ("failed" in prior) return { failed: `${prior.failed}; nothing was pushed` };
  if (prior.sha === saved.candidate) return { sha: saved.candidate };
  if (prior.sha !== saved.base)
    return { failed: `${saved.remote}/${saved.ref} moved from the judged base ${saved.base.slice(0, 8)}; inspect and re-gate before publishing` };
  if (!isAncestor(root, saved.candidate, `refs/heads/${trunk}`))
    return { failed: "local trunk no longer contains the judged candidate" };
  const r = Bun.spawnSync(["git", "push", "--", saved.remote, `${saved.candidate}:${saved.ref}`], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 600_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }); // its hooks may run a suite
  if (r.exitedDueToTimeout) return { failed: `git push to ${saved.remote}/${saved.ref} did not finish in 10 minutes; look at the remote before resuming` };
  if (r.exitCode !== 0) return { failed: `git push to ${saved.remote}/${saved.ref} failed: ${r.stderr.toString().trim().split("\n").slice(-2).join(" ").slice(0, 300)}` };
  return { sha: saved.candidate };
}

/** `[land] tidy = true`: remove each lane of a landed entry (only those in `landed`, when given: a left-out member keeps its lane and branch) as `hs lane remove --delete-branch` would; what it cannot take safely is kept and said. */
export async function tidy(root: string, item: QueueItem, landed?: string[]): Promise<string[]> {
  const said: string[] = [];
  const lanes = await readLanes(root);
  for (const r of item.refs) {
    if (r.kind !== "lane") continue;
    const lane = lanes.find((l) => l.id === r.name || l.item === r.name);
    if (!lane) continue;
    // NS-503: a batch member the landing left out (culprit, conflict, deferred) is not landed work: its lane and branch stay.
    if (landed && !landed.includes(lane.id) && !landed.includes(r.name)) continue;
    try {
      await removeLane(root, lane.id, { deleteBranch: true, tidying: true, trunk: item.trunk === "HEAD" ? undefined : item.trunk });
      said.push(`tidied lane ${lane.id}`);
    } catch (e) {
      said.push(`kept lane ${lane.id}: ${(e as Error).message.split("\n")[0]!.slice(0, 200)}`);
    }
  }
  return said;
}
