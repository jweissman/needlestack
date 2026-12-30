// hs lane onto REF (NS-931): a lane, and the lanes stacked on it, move to a new base. Each takes only its own commits: those after the commit it was
// cut from, which for a lane cut from another is that lane's old tip, and after a landing is the tip that landed. What does not apply is put back as
// it was and named, and so is every lane that stands on it.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gitOk, gitRaw, gitStrict, gitText } from "./git.ts";
import { registerDriver } from "./land-batch.ts";
import { readQueue } from "./landing-queue.ts";
import { commonDir, readLanes, setBases, trunkOf, type Lane } from "./lanes.ts";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";

export interface Moving {
  id: string;
  branch: string;
  path: string;
  /** The lane it stands on, which moves before it. */
  on?: string;
  /** Its tip now, and the commit its own work begins after. */
  tip: string;
  start: string;
  /** How many commits are its own. */
  commits: number;
  /** Why it cannot be moved, when that is known before anything is tried. */
  cannot?: string;
}
export interface OntoPlan { ref: string; onto: string; lanes: Moving[] }
export type Moved = Moving & { moved: boolean; now?: string; why?: string };

const LIVE = ["queued", "held", "gating", "landing", "waiting-for-ci"];
const holds = (root: string, old: string, tip: string) => gitOk(root, "merge-base", "--is-ancestor", old, tip);
const between = (root: string, a: string, b: string) => Number(gitText(root, "rev-list", "--count", `${a}..${b}`) ?? NaN);
/** The commit two lines part at. A branch that was amended or moved since is asked by what it held before (its reflog). */
const parting = (root: string, ref: string, tip: string): string | undefined => gitText(root, "merge-base", "--fork-point", ref, tip) || gitText(root, "merge-base", ref, tip);

/** The tips that landings took onto the trunk, by copies of their commits: what a lane cut from one holds of it is on the trunk already. */
function landedTips(root: string): string[] {
  const dir = join(commonDir(root), "haystack", "landings");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).flatMap((f) => {
    try {
      const l = JSON.parse(readFileSync(join(dir, f), "utf8")) as { status: string; changes?: { status?: string; tip?: string }[] };
      return l.status === "landed" ? (l.changes ?? []).flatMap((c) => (c.tip && c.status !== "conflict" && c.status !== "culprit" ? [c.tip] : [])) : [];
    } catch {
      return [];
    }
  });
}

type Tip = Lane & { tip: string };

/** The lane each lane stands on, and where it parted from it: the nearest whose own commits it holds. */
function standing(root: string, lanes: Tip[]): Map<string, { on: Tip; at: string }> {
  const found = new Map<string, { on: Tip; at: string }>();
  for (const [k, c] of lanes.entries()) {
    const on = lanes.flatMap((p, j) => {
      if (p === c) return [];
      const at = parting(root, `refs/heads/${p.branch}`, c.tip);
      // Its base is not its own work, and two lanes that hold each other's (one was rebased by hand) are told apart by which was made first.
      if (!at || holds(root, at, p.on ?? p.base) || (c.base && j > k && !holds(root, at, c.on ?? c.base))) return [];
      return [{ on: p, at, far: between(root, at, c.tip) }];
    }).sort((a, b) => a.far - b.far)[0];
    if (on) found.set(c.id, on);
  }
  return found;
}

/** What would move, in the order it would. Refuses what would lose work or has no one meaning; writes nothing but the branches of clones brought home. */
export async function planOnto(root: string, ref: string, id: string): Promise<OntoPlan> {
  const onto = gitText(root, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
  if (!onto) throw new Error(`${ref} is not a commit here`);
  const all = await readLanes(root);
  if (!all.some((l) => l.id === id)) throw new Error(`no lane ${id}${all.length ? ` (${all.map((l) => l.id).join(", ")})` : ""}`);
  const lanes = all.flatMap((l): Tip[] => {
    if (l.kind === "clone" && existsSync(l.path)) gitRaw(root, "fetch", "--quiet", l.path, `+${l.branch}:${l.branch}`);
    const tip = gitText(root, "rev-parse", "--verify", "--quiet", `refs/heads/${l.branch}`);
    return tip ? [{ ...l, tip }] : [];
  });
  const first = lanes.find((l) => l.id === id);
  if (!first) throw new Error(`lane ${id} has no branch ${all.find((l) => l.id === id)!.branch}`);
  const stands = standing(root, lanes);

  // Where its own work begins: after what it shares with the new base, or after the last landing that took what is under it.
  const starts = [parting(root, ref, first.tip), ...landedTips(root).filter((t) => holds(root, t, first.tip))].filter((s): s is string => !!s);
  const start = starts.sort((a, b) => between(root, a, first.tip) - between(root, b, first.tip))[0];
  if (!start) throw new Error(`lane ${id} and ${ref} have no commit in common`);
  const under = stands.get(id);
  if (under && !holds(root, under.at, start)) throw new Error(`lane ${id} stands on lane ${under.on.id}, which has not landed: hs lane onto ${ref} ${under.on.id} moves both`);

  const queued = new Set(readQueue(root).items.filter((i) => LIVE.includes(i.state)).flatMap((i) => i.refs.flatMap((r) => (r.kind === "lane" ? [r.name] : []))));
  const plan: Moving[] = [];
  const add = (l: Tip, from: string, on?: string): void => {
    const cannot = !existsSync(l.path) ? "its working copy is gone"
      : queued.has(l.id) || (l.item && queued.has(l.item)) ? "it is in the landing queue"
      : gitText(l.path, "symbolic-ref", "--quiet", "--short", "HEAD") !== l.branch ? `its working copy is not on ${l.branch}`
      : gitText(l.path, "status", "--porcelain", "--untracked-files=no") ? "its working copy has changes that are not committed"
      : gitText(root, "rev-list", "--merges", `${from}..${l.tip}`) ? "it holds a merge, which a rebase would flatten"
      : undefined;
    plan.push({ id: l.id, branch: l.branch, path: l.path, ...(on ? { on } : {}), tip: l.tip, start: from, commits: between(root, from, l.tip), ...(cannot ? { cannot } : {}) });
    for (const c of lanes) if (stands.get(c.id)?.on === l && !plan.some((p) => p.id === c.id)) add(c, stands.get(c.id)!.at, l.id);
  };
  add(first, start);
  return { ref, onto, lanes: plan };
}

/** Moves them, each after the lane it stands on. One that does not apply is left as it was, and so are those on it. */
export async function moveOnto(root: string, config: HaystackConfig, plan: OntoPlan): Promise<Moved[]> {
  const tips = new Map<string, string>();
  const bases = new Map<string, string>();
  const done = plan.lanes.map((l): Moved => {
    if (l.cannot) return { ...l, moved: false, why: l.cannot };
    const base = l.on ? tips.get(l.on) : plan.onto;
    if (!base) return { ...l, moved: false, why: `lane ${l.on}, which it stands on, was not moved` };
    // A clone has only its own objects: the new base is brought to it, and its branch brought home after.
    const apart = commonDir(l.path) !== commonDir(root);
    if (apart) gitStrict(l.path, "fetch", "--quiet", root, base);
    const driver = registerDriver(l.path, config, join(commonDir(root), "haystack"));
    const r = Bun.spawnSync(["git", ...driver, "rebase", "--quiet", "--onto", base, l.start], { cwd: l.path, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_EDITOR: "true" } });
    if (r.exitCode !== 0) {
      const at = gitText(l.path, "log", "-1", "--format=%h %s", "REBASE_HEAD");
      const files = (gitText(l.path, "diff", "--name-only", "--diff-filter=U") ?? "").split("\n").filter(Boolean);
      gitOk(l.path, "rebase", "--abort");
      const whole = gitText(l.path, "rev-parse", "HEAD") === l.tip;
      return { ...l, moved: false, why: `${at && files.length ? `commit ${at} does not apply there: ${files.join(", ")}` : r.stderr.toString().trim().split("\n")[0] || "git rebase failed"}${whole ? "" : `; it could not be put back (git -C ${l.path} rebase --abort, or git reset --hard ${l.tip.slice(0, 9)})`}` };
    }
    const now = gitStrict(l.path, "rev-parse", "HEAD").trim();
    if (apart) gitStrict(root, "fetch", "--quiet", l.path, `+${l.branch}:${l.branch}`);
    tips.set(l.id, now);
    bases.set(l.id, base);
    return { ...l, moved: true, now };
  });
  if (bases.size) await setBases(root, bases, trunkOf(root, config.land?.trunk));
  return done;
}

const n_ = (n: number) => `${n} commit${n === 1 ? "" : "s"}`;

export function renderOnto(plan: OntoPlan, done?: Moved[]): string {
  const at = plan.onto.slice(0, 9);
  const lines = (done ?? plan.lanes).map((l) => {
    const m = done ? (l as Moved) : undefined;
    const where = l.on ? `on ${l.on}` : `onto ${plan.ref} (${at})`;
    if (m ? !m.moved : l.cannot) return `  ✗ ${l.id}  ${m ? "not moved" : "would not move"}: ${m?.why ?? l.cannot}`;
    return `  ${m ? "✓" : "·"} ${l.id}  ${n_(l.commits)} ${where}${m ? `; it was ${l.tip.slice(0, 9)}, now ${m.now!.slice(0, 9)}` : `, after ${l.start.slice(0, 9)}`}`;
  });
  const back = done?.some((l) => l.moved) ? ["to take one back: git reset --hard WAS, in its working copy"] : [];
  return [`${done ? "moved" : "dry run: would move"} ${plan.lanes[0]!.id}${plan.lanes.length > 1 ? ` and ${plan.lanes.length - 1} stacked on it` : ""}`, ...lines, ...back, ...(done ? [] : ["re-run with --apply; one whose commits do not apply there is put back and named"])].join("\n");
}
