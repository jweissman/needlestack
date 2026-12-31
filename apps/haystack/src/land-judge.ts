// Whether a batch may land: what it changes in the gate, the gate itself, and, where that fails, which lane is to blame (NS-26).

import { existsSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import type { RunContext } from "./run-context.ts";
import type { Excuses } from "./flakes.ts";
import { runGate, type GateResult } from "./gate.ts";
import { crossedBounds } from "./release-bounds.ts";
import { gitText } from "./git.ts";
import { git, ok, RefusedEarly, remake, restack, stack, stage, type Batch, type Found, type Staged } from "./land-batch.ts";
import { baselineLoosening, configChange, landGate, revertedFiles } from "./land-loosening.ts";
import { failedIn, failureDigest, type ChangeResult, type ConfigChange } from "./landing-record.ts";
import { commonDir, readLanes } from "./lanes.ts";
import { measureTime, readings } from "./measure.ts";
import { GateSlot } from "./slots.ts";

const trunkGates = new Map<string, GateResult>();
/** A suite with more failed files than this is asked of trunk whole. */
const MOST_ASKED = 10;

const whoAmI = (root: string) => gitText(root, "config", "user.name") || process.env.USER || "unknown";

/** What the batch at `head` changes in the landing gate and its baselines, from git alone: no gate runs. */
function assess(b: Batch, head: string): Promise<{ cfg: RunContext["config"]; found?: ConfigChange }> {
  const known = b.assessed.get(head) ?? assessNow(b, head);
  b.assessed.set(head, known);
  return known;
}

async function assessNow(b: Batch, head: string): ReturnType<typeof assess> {
  const { wt, from } = b;
  let cfg = b.config;
  let found: ConfigChange | undefined;
  if (!ok(wt, "diff", "--quiet", from, head, "--", ".haystack")) {
    cfg = existsSync(join(wt, ".haystack")) ? await readHaystackConfig(wt) : ({} as RunContext["config"]);
    found = configChange(b.trunkConfig, cfg, git(wt, "diff", from, head, "--", ".haystack"), (path) => ok(wt, "cat-file", "-e", `${head}:${path}`));
  }
  // NS-403: a lowered bar or a dropped entry in a baseline file is a loosening too, whether or not .haystack changed.
  const lowered = baselineLoosening(wt, from, head, b.trunkConfig);
  if (lowered.length) {
    found ??= { diff: "", removed: [], changed: [], added: [], loosened: [] };
    found.baselines = lowered;
    found.loosened.push(...lowered);
  }
  return { cfg, found };
}

/** NS-559: the recent trunk files the batch at `f.head` deletes, and whether a person named them. */
function noteReverts(b: Batch, f: Found): void {
  const days = b.config.land?.reverts_days ?? 3;
  const files = revertedFiles(b.root, b.from, b.changed(f.head).filter((c) => c.how === "D").map((c) => c.file), days);
  const reason = b.opts.allowReverts?.trim();
  if (files.length) f.reverts = { files, days, ...(reason ? { allowed: { reason } } : {}) };
}

/**
 * NS-622: a batch that loosens the landing gate, with no --accept-config, is refused before anything is prepared or gated: a passing gate
 * could not land it anyway, and a gate takes minutes. (A person who passes the flag gets the gate, whose verdict still counts.)
 * NS-639: a dry run goes on to every other refusal that git or lint can judge without the gate (lost identities, the reverts guard) and lists them all.
 */
export async function refuseEarly(b: Batch, f: Found): Promise<void> {
  const { opts, trunk } = b;
  if (opts.acceptConfig && !opts.dryRun) return;
  const { cfg, found } = await assess(b, f.head);
  const loose = !opts.acceptConfig && !!found?.loosened.length;
  if (loose) f.change = found;
  if (!opts.dryRun) {
    if (loose) throw new RefusedEarly();
    return;
  }
  if (loose) f.refusals.push("the batch loosens the landing gate: --accept-config --reason R");
  if (cfg.register?.census && landGate(cfg).gate.requires.some((r) => r === "lint" || r === "lint:strict")) {
    const census = (await (await import("./lint.ts")).lint(b.wt, cfg)).errors.filter((i) => i.rule === "census" && !i.message.startsWith("not judged"));
    for (const i of census) f.refusals.push(`identities lost (the gate's lint fails): ${i.message}`);
  }
  noteReverts(b, f);
  if (f.reverts && !f.reverts.allowed) {
    const { files, days } = f.reverts;
    f.refusals.push(`the batch deletes ${files.length} file${files.length === 1 ? "" : "s"} ${trunk} touched in the last ${days} days (${files.slice(0, 5).join(", ")}${files.length > 5 ? ", …" : ""}): --allow-reverts WHY`);
  }
  if (f.refusals.length) throw new RefusedEarly();
}

/**
 * NS-623: whether a failed gate's lines are a stalled machine: several tests failed and every one of them is followed by bun's timeout line (bun's "this test timed out").
 * A single slow test, or a timeout beside a real failure, is a verdict on the code. Pure.
 */
export function stalledMachine(failures: string[]): boolean {
  const at = failures.flatMap((f, i) => (/(^|: )\(fail\) /.test(f) ? [i] : []));
  // A gate keeps only the tail of a task's output, so the last failure's timeout line may have been cut off.
  return at.length >= 3 && at.every((i) => i === failures.length - 1 || /timed out after \d+m?s/.test(failures[i + 1]!));
}

interface Judged { gate: GateResult; change?: ConfigChange }

/**
 * The gate, over the worktree as it stands: it sees a batch exactly as it would land. When the batch changes .haystack the gate is the
 * integration head's, and what it loosens from trunk's is recorded (NS-388). With `asked`, only those of its requirements: what one failed
 * lane has to be compared with (NS-682).
 */
async function judge(b: Batch, f: Found, head: string, failFast = false, asked?: Asked): Promise<Judged> {
  const { cfg, found } = await assess(b, head);
  const { name, gate: whole } = landGate(cfg);
  const gate = asked ? { ...whole, requires: whole.requires.filter((r) => asked.requires.includes(r)) } : whole;
  // A test file the batch itself changes is judged as it ran.
  const excuses: Excuses = { changed: new Set(b.changed(head).map((c) => c.file)), found: f.flakes, failed: f.failedFiles, only: asked?.files };
  const run = async () => {
    const t0 = performance.now();
    f.firstGate ??= t0;
    const slot = new GateSlot();
    try {
      return await runGate({ ...b.ctx, root: b.wt, excuses, slot, config: { ...cfg, gate: { ...cfg.gate, [name]: gate } }, revision: head.slice(0, 12) }, name, { failFast });
    } finally {
      slot.release();
      f.gateMs.push(Math.round(performance.now() - t0));
    }
  };
  f.gateRuns++;
  let result = await run();
  // NS-623: a suite whose every test timed out was a stalled machine, not a verdict on the code: say so, and gate once more.
  if (!result.passed && stalledMachine(result.failures)) {
    console.error("gate: every failing test timed out together: the machine stalled, not the code; gating once more");
    f.stalls.push(failureDigest(result.failures).first);
    result = await run();
  }
  if (!result.passed) f.red.push(...failedIn(result));
  return { gate: result, change: found };
}

/** What to ask trunk of a lane's failure: requirements, and of a suite the files that failed in it. */
interface Asked { requires: string[]; files: Map<string, string[]> }

/**
 * What to ask trunk after a lane alone in its batch failed (NS-682): the requirements it failed, a suite by the files that failed in it, and not
 * a ratchet read from that suite. A file that is new with the lane is not asked: the lane is to blame.
 */
function toAsk(b: Batch, f: Found, g: GateResult): Asked {
  const failed = g.requirements.filter((r) => !r.passed && !r.notRun).map((r) => r.requirement);
  const tasks = failed.filter((r) => r.trim().startsWith("repo:"));
  const few = [...f.failedFiles].filter(([, files]) => files.length && files.length <= MOST_ASKED);
  const files = new Map(few.map(([task, files]) => [task, files.filter((file) => ok(b.root, "cat-file", "-e", `${b.from}:${file}`))]));
  const requires = (tasks.length ? tasks : failed).filter((r) => files.get(r.trim().slice("repo:".length))?.length !== 0);
  return { requires, files };
}

/** NS-601: before blaming a branch, gate trunk alone (once per trunk sha per process). A trunk that fails its own gate makes every batch fail it. */
async function askTrunk(b: Batch, f: Found, failed: GateResult): Promise<GateResult | undefined> {
  const { root, wt, from, trunk } = b;
  const key = `${commonDir(root)}@${from}`;
  const known = trunkGates.get(key);
  if (known) return known;
  const back = () => git(wt, "reset", "--hard", "--quiet", from);
  if (f.results.filter((c) => c.status === "stacked").length === 1) {
    const asked = toAsk(b, f, failed);
    const whole = landGate((await assess(b, from)).cfg).gate.requires;
    if (!asked.requires.some((r) => whole.includes(r))) return undefined;
    back();
    const said = asked.requires.map((r) => {
      const files = asked.files.get(r.trim().slice("repo:".length));
      return files ? `${r} (${files.join(", ")})` : r;
    });
    console.error(`asking ${trunk}@${from.slice(0, 8)} only what the lane failed: ${said.join(", ")}`);
    return (await judge(b, f, from, true, asked)).gate;
  }
  back();
  console.error(`gating ${trunk}@${from.slice(0, 8)} alone, before looking for a branch to blame`);
  const { gate } = await judge(b, f, from, true);
  trunkGates.set(key, gate);
  return gate;
}

/**
 * Which of `cands` fail, given that all of them on `good` do: split in half, try each half on what is good so far, and go into the half that
 * fails (NS-26). `good` only grows on a trial that passed, so what lands is exactly what was last tried. `blame` gets each culprit alone, with
 * its failed trial, or none where it does not even apply without the others.
 */
export async function bisect<C, T extends { passed: boolean }>(cands: C[], failed: T | undefined, trial: (cs: C[]) => Promise<T | undefined>, blame: (c: C, failed?: T) => void, good: C[] = []): Promise<C[]> {
  if (cands.length === 1) return blame(cands[0]!, failed), good;
  const mid = Math.ceil(cands.length / 2);
  const [left, right] = [cands.slice(0, mid), cands.slice(mid)];
  const l = await trial([...good, ...left]);
  // good + right is then the set that just failed: no need to try it again.
  if (l?.passed) return bisect(right, failed, trial, blame, [...good, ...left]);
  good = await bisect(left, l, trial, blame, good);
  const r = await trial([...good, ...right]);
  return r?.passed ? [...good, ...right] : bisect(right, r, trial, blame, good);
}

/** Leaves out the lanes that fail the gate; what `f` holds afterwards is what was last gated with the rest. */
async function findCulprits(b: Batch, f: Found, failed: GateResult): Promise<void> {
  const stacked = f.results.filter((c) => c.status === "stacked");
  const trial = async (cs: ChangeResult[]): Promise<GateResult | undefined> => {
    if (!restack(b, cs)) return undefined;
    const staged: Staged = await stage(b, cs);
    staged.head = remake(b, f, staged.head);
    // A trial needs only pass or fail, so it stops at the first failure whatever the gate's mode; the full gate on the batch keeps its own.
    console.error(`bisect: gating ${cs.length} of ${stacked.length} lanes (${cs.map((c) => c.name).join(", ")})`);
    const judged = await judge(b, f, staged.head, true);
    if (judged.gate.passed) Object.assign(f, staged, { gate: judged.gate, change: judged.change });
    return judged.gate;
  };
  const blame = (c: ChangeResult, why?: GateResult) => {
    const first = why ? failureDigest(why.failures).first : "";
    Object.assign(c, { status: "culprit", detail: why ? `fails gate ${why.name}${first ? `: ${first}` : ""}` : "does not apply without the rest of the batch" });
  };
  const good = await bisect(stacked, failed, trial, blame);
  // NS-871: a lane under another in a stack was tried without the commits above it, which may be what fixes it. The top lane carries them all.
  for (const c of stacked.filter((c) => c.status === "culprit")) {
    const top = b.strategy === "rebase-ff" ? stacked.findLast((o) => o !== c && !!c.tip && !!o.tip && o.tip !== c.tip && ok(b.root, "merge-base", "--is-ancestor", c.tip, o.tip)) : undefined;
    if (top?.status === "stacked") Object.assign(c, { status: "stacked", detail: `failed alone and passes with ${top.name}, which is built on it` });
    else if (top) c.detail += `; ${top.name} is built on it and may fix it: land them as one with hs land ${top.name}, once that lane passes`;
  }
  // NS-100: a lane left out as a conflict may only have met a lane the gate then threw out. Said, so that nobody rebases it for nothing.
  const culprits = stacked.filter((c) => c.status === "culprit" && c.detail?.startsWith("fails gate"));
  for (const c of culprits.length ? f.results.filter((c) => c.status === "conflict") : []) {
    git(b.wt, "reset", "--hard", "--quiet", good.length ? f.head : b.from);
    if (stack(b, c).status === "stacked") c.detail += `; it applies without ${culprits.map((x) => x.name).join(" and ")}, which failed the gate: land it again`;
  }
}

/** The gate over the batch, then over trunk alone where it fails, then over parts of the batch where trunk passes. */
export async function judgeBatch(b: Batch, f: Found): Promise<void> {
  const { gate, change } = await judge(b, f, f.head);
  Object.assign(f, { gate, change });
  if (gate.passed) return;
  const t = await askTrunk(b, f, gate);
  if (t && !t.passed) f.trunkGate = t;
  else await findCulprits(b, f, gate);
}

/**
 * NS-459: the files under the running hs's own source (the code this process executes) that a batch changed, when that source is in this repository's
 * main checkout; else none. Only hs's own checkout qualifies, so a landing in any other repository never reports (or acts on) branch code.
 */
export function ownSourceChanged(root: string, from: string, head: string, appDir: string = resolve(import.meta.dir, "..")): string[] {
  let rel: string;
  try {
    rel = relative(realpathSync(root), realpathSync(appDir));
  } catch {
    return [];
  }
  if (!rel || rel.startsWith("..") || resolve(rel) === rel) return [];
  return git(root, "diff", "--name-only", from, head, "--", rel, "packages/protocol/src").split("\n").filter(Boolean);
}

/**
 * NS-459: the gate ran with the hs that started this process (trunk's). If the batch changes that hs's own code and .haystack, a failure may be the
 * old hs not understanding the new config. Branch code is never run from here: say so and print the command that judges it with the batch's own hs.
 */
export async function noteOwnSource(b: Batch, f: Found): Promise<void> {
  const files = ownSourceChanged(b.root, b.from, f.whole, b.opts.ownSource);
  if (!files.length || ok(b.wt, "diff", "--quiet", b.from, f.whole, "--", ".haystack")) return;
  const lane = b.changes.length === 1 ? (await readLanes(b.root)).find((l) => l.id === b.changes[0]!.lane) : undefined;
  f.selfJudged = { files: files.slice(0, 5), command: `bun ${lane ? lane.path : "<the batch's checkout>"}/bin/hs land ${b.changes.map((c) => c.name).join(" ")}` };
}

/** What still bars a batch whose gate passed, and what is worth saying of it. */
export async function afterPassing(b: Batch, f: Found): Promise<void> {
  const { opts } = b;
  // A lane cannot loosen its own gate: what it removed or changed lands only with a person's --accept-config.
  const reason = opts.acceptReason?.trim();
  if (f.change?.loosened.length && opts.acceptConfig) f.change.accepted = { by: whoAmI(b.root), at: new Date().toISOString(), ...(reason ? { reason } : {}) };
  noteReverts(b, f);
  if (loosens(f)) return;
  // NS-762: the batch may hold here and still cross a bound only the release holds. Said, never a bar, and never a reason to fail.
  try {
    git(b.wt, "reset", "--hard", "--quiet", f.head);
    const { cfg } = await assess(b, f.head);
    const at = (name: string) => readings(b.root, { kind: "measure", name }).filter((r) => r.value !== undefined && r.revision.length >= 7 && f.head.startsWith(r.revision)).at(-1)?.value;
    f.bounds = await crossedBounds({ ...b.ctx, root: b.wt, config: cfg, revision: f.head.slice(0, 12) }, landGate(cfg).gate.requires, at, (name) => measureTime(b.root, name));
  } catch {
    // nothing to warn about
  }
}

/** The batch loosens the gate, and no person accepted it. */
export const loosens = (f: Pick<Found, "change">): boolean => !!f.change?.loosened.length && !f.change.accepted;
