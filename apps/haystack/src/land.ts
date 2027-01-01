// Landing, rung 0 (docs/design/2026-12-01-haystack-owns-the-work.md): stack
// lanes on the trunk in a scratch integration worktree with the configured
// strategy (land-batch.ts), run the landing gate once over the batch and bisect
// it where that fails (land-judge.ts), and move the trunk only if it passes.
// Deterministic, local, trunk-based; every landing leaves a receipt in
// <git common dir>/haystack/landings/ (landing-record.ts).

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunContext } from "./run-context.ts";
import { gitRaw, gitText } from "./git.ts";
import { checkedOut, git, lines, nothingFound, ok, once, openBatch, PLAIN, prepare, RefusedEarly, remake, SetupFailed, stackAll, stage, type Batch, type Found, type LandOptions } from "./land-batch.ts";
import { afterPassing, judgeBatch, loosens, noteOwnSource, refuseEarly } from "./land-judge.ts";
import { landGate } from "./land-loosening.ts";
import { noteRed } from "./landing-history.ts";
import { citing, receiptText, type Landing } from "./landing-record.ts";
import { markLanded, readLanes, type LandedMark } from "./lanes.ts";
import { addedIds, judgeIds, readLeases } from "./leases.ts";
import { withLock } from "./lock.ts";
import { entering } from "./observation.ts";
import { mergeRegister } from "./register-merge.ts";
import { expandSources, readRegister } from "./register.ts";
import { slotWaited } from "./slots.ts";

/**
 * What the gate would be the first to run (NS-710): its tasks that are reused by the files they read, and have no pass on the tree that would land. That is not
 * the lane's own: the items it closes are closed in it, so a suite run in the lane is run again here, and a dry run's is not (NS-1041). It never refuses.
 */
export async function firstRuns({ config }: Pick<RunContext, "config">, wt: string, names: string[]): Promise<string | undefined> {
  const { passFor } = await import("./measure.ts");
  const { toolVersion } = await import("./version.ts");
  const unseen: string[] = [];
  for (const name of new Set(landGate(config).gate.requires.flatMap((r) => (r.startsWith("repo:") ? [r.slice(5).split(/\s/)[0]!] : [])))) {
    const task = config.support?.[name];
    if (task?.cache_inputs?.length && !(await passFor(wt, name, task.command, task.cache_inputs, toolVersion().version, task)).hit) unseen.push(`repo:${name}`);
  }
  const many = unseen.length > 1;
  return unseen.length ? `${unseen.join(" and ")} ${many ? "have" : "has"} not passed on the tree that lands, so this landing runs ${many ? "them" : "it"}; hs land ${names.join(" ")} --dry-run does so before, and the landing then takes that pass` : undefined;
}

export async function land(asked: RunContext, names: string[], opts: LandOptions = {}): Promise<Landing> {
  const ctx = entering(asked); // a landing runs its gate (NS-614)
  const b = await openBatch(ctx, names, opts);
  const f = nothingFound(b.from);
  try {
    await candidate(b, f);
    const first = opts.say && f.head !== b.from && !f.clear ? await firstRuns(ctx, b.wt, names) : undefined;
    if (first) opts.say!(first);
    if (f.head !== b.from && !f.clear) await judgeBatch(b, f);
    if (f.gate && !f.gate.passed && f.whole !== b.from) await noteOwnSource(b, f);
    if (f.gate?.passed) await afterPassing(b, f);
    if (statusOf(f, opts) === "landed") nothingInTheWay(b, f);
  } catch (e) {
    if (!(e instanceof SetupFailed) && !(e instanceof RefusedEarly)) throw e;
  } finally {
    b.close();
  }
  let status = statusOf(f, opts);
  let failure = status === "setup-failed" ? `setup failed: ${(f.prepared?.problem ?? []).join(" | ")}`.slice(0, 600) : undefined;
  let base = b.from;
  let rebased: Landing["rebased"];
  if (status === "landed") {
    const followed = await followTrunk(b, f, ctx, names);
    if ("again" in followed) return followed.again;
    ({ base, rebased } = followed);
    failure = await withLock(b.root, "register", async () => moveTrunk(b, f.head, base, opts.say));
    if (failure !== undefined) status = "ff-failed";
  }
  if (status === "landed") await markLanes(b, f);
  // NS-451: a dry run is a prediction: no receipt, so landing history and stats never count it as a landing.
  const receipt = opts.dryRun ? "" : join(b.dir, "landings", `${b.id}.json`);
  const uncommitted = opts.dryRun ? await uncommittedIn(b) : [];
  const again = status === "landed" || status === "dry-run" ? await citedAgain(b, f, base) : [];
  const behind = behindTrunk(b);
  const at = new Date().toISOString();
  const before = noteRed(b.dir, { at, head: f.head, dry: opts.dryRun }, f.red, f.flakes);
  const some = <K extends string, T>(key: K, list: T[]) => (list.length ? ({ [key]: list } as { [P in K]?: T[] }) : {});
  const landing: Landing = {
    id: b.id,
    at,
    trunk: b.trunk,
    strategy: b.strategy,
    from: base,
    head: f.head,
    ...(rebased ? { rebased } : {}),
    ...some("again", again),
    // NS-397: what is published is what the gate judged. NS-422: closures are closed only once trunk moved.
    ...(f.gate ? { judged: f.head } : {}),
    gate: f.gate,
    gateRuns: f.gateRuns,
    ...some("stalled", f.stalls),
    ...some("flakes", f.flakes),
    ...some("before", before),
    ...(f.gateMs.length ? { timing: timingOf(f) } : {}),
    status,
    changes: f.results,
    closed: status === "landed" ? f.proposed : [],
    proposed: f.proposed,
    ...some("warnings", f.warnings),
    ...some("leaseRefusals", f.leaseRefusals),
    ...some("leaseWarnings", f.leaseWarnings),
    ...(failure ? { failure } : {}),
    ...(f.prepared ? { prepare: f.prepared } : {}),
    ...(f.change ? { config: f.change } : {}),
    ...(f.selfJudged ? { selfJudged: f.selfJudged } : {}),
    ...(f.reverts ? { reverts: f.reverts } : {}),
    ...some("bounds", f.bounds),
    ...some("refusals", f.refusals),
    ...(f.trunkGate ? { trunkGate: f.trunkGate } : {}),
    ...some("uncommitted", uncommitted),
    ...some("inTheWay", opts.dryRun ? inTheWay(b) : []),
    ...some("unasked", unasked(b.config)),
    ...some("behind", behind),
    ...(opts.dryRun ? { dryRun: true } : {}),
    receipt,
  };
  if (receipt) await Bun.write(receipt, receiptText(landing));
  return landing;
}

/** The batch as it would land, in its worktree and ready for the gate; or it stops at what can be refused without one. */
async function candidate(b: Batch, f: Found): Promise<void> {
  await judgeLeases(b, f);
  if (f.leaseRefusals.length) return;
  refuseWordless(b, f);
  f.results = stackAll(b);
  f.head = f.whole = git(b.wt, "rev-parse", "HEAD");
  if (f.head === b.from) return;
  Object.assign(f, await stage(b, f.results.filter((r) => r.status === "stacked"), f.head));
  await enforceFunnel(b, f.proposed).catch((e: Error) => {
    if (!b.opts.dryRun) throw e;
    f.refusals.push(e.message); // a dry run names it beside the others
  });
  f.refusals.push(...f.unsaid);
  if (f.unsaid.length && !b.opts.dryRun) throw new RefusedEarly();
  await refuseEarly(b, f);
  f.clear = b.opts.noGate;
  if (f.clear) return;
  prepare(b, f);
  f.head = remake(b, f, f.head);
}

/**
 * NS-438: the ids each change added to the register against the id leases. An id inside another lane's lease refuses the whole batch
 * (nothing is stacked or gated): a lease is a promise to that lane, and two items with one id is the harm. Outside its own lease only warns.
 */
async function judgeLeases(b: Batch, f: Found): Promise<void> {
  const { live } = readLeases(b.root);
  if (!live.length) return;
  for (const c of b.changes) {
    const verdict = judgeIds(await addedIds(b.root, b.config.register, b.baseOf(c), b.tipOf(c)), c.lane, live);
    f.leaseRefusals.push(...verdict.refused.map((r) => `${c.name}: ${r}`));
    f.leaseWarnings.push(...verdict.warned.map((r) => `${c.name}: ${r}`));
  }
}

/** NS-784: a subject that says nothing: a character or two, `wip` or `tmp`, or a fixup nobody squashed. One real word ("lint") says something. */
export const saysNothing = (subject: string): boolean => /^(.{0,2}|(wip|tmp|temp)\W*|(fixup|squash|amend)! .*)$/i.test(subject.trim());

/** NS-784: the trunk keeps a lane's commits for good, and no item closes by a subject that says nothing. (A squash makes its own subject.) */
function refuseWordless(b: Batch, f: Found): void {
  if (b.strategy === "squash") return;
  for (const c of b.changes)
    for (const { sha, merge, subject } of b.commitsOf(c).toReversed()) {
      if (!merge && saysNothing(subject)) f.refusals.push(`${c.name}: commit ${sha} is called "${subject}", which says nothing of what it does, and ${b.trunk} would keep it: reword it (git rebase -i, or git commit --amend for the last one)`);
    }
  if (f.refusals.length && !b.opts.dryRun) throw new RefusedEarly();
}

/**
 * NS-449: the funnel, before the gate spends anything: each item this landing would close must be in the running sprint (or #hotfix).
 * NS-693: the sprint as the batch leaves it, like the register: `hs sprint add` run in the lane is the way through the refusal names.
 */
async function enforceFunnel(b: Batch, proposed: string[]): Promise<void> {
  if (!proposed.length) return;
  const S = await import("./sprint.ts");
  S.enforceFunnel(await S.funnel(b.wt, b.config, proposed, new Date(), (await readRegister(b.wt, b.config.register)).items));
}

/** How a landing ends, by what was found: what stopped it first, else that it may land. */
export function statusOf(f: Pick<Found, "prepared" | "leaseRefusals" | "change" | "refusals" | "gate" | "reverts" | "clear">, opts: Pick<LandOptions, "dryRun">): Landing["status"] {
  if (f.prepared && !f.prepared.ok) return "setup-failed";
  if (f.leaseRefusals.length) return "lease-refused";
  if (f.clear) return "ungated";
  if (!f.gate) return loosens(f) ? "config-refused" : !f.refusals.length ? "nothing-to-land" : f.refusals[0]!.startsWith("the batch deletes") ? "reverts-refused" : "refused";
  if (!f.gate.passed) return "gate-failed";
  if (loosens(f)) return "config-refused";
  if (f.reverts && !f.reverts.allowed) return "reverts-refused";
  return opts.dryRun ? "dry-run" : "landed";
}

/** NS-422: an untracked file the candidate would write blocks the fast-forward; say so before anything is published. */
function nothingInTheWay(b: Batch, f: Found): void {
  if (checkedOut(b.root) !== b.trunk) return;
  const untracked = new Set(lines(git(b.root, ...PLAIN, "ls-files", "--others", "--exclude-standard")));
  const blocking = b.changed(f.head).map((c) => c.file).filter((file) => untracked.has(file));
  if (blocking.length) throw new Error(`untracked files in the main worktree are in the way of this landing (${blocking.join(", ")}): move or remove them, then land again`);
}

/** NS-612: where the time went. */
const timingOf = (f: Found): NonNullable<Landing["timing"]> => ({ slotMs: slotWaited() - f.slotBefore, candidateMs: Math.round((f.firstGate ?? performance.now()) - f.began), gateMs: f.gateMs });

/**
 * NS-604: whether every path trunk moved is outside what the landing gate could read, so the gated batch may be rebased onto the new
 * trunk without gating again. Conservative: a path is inert only if it is not the batch's, not .haystack, not a register source, and
 * (every requirement is a support task that declares cache_inputs, and none of those match it, or it is the intake notes file and
 * no requirement's cache_inputs match it). Any builtin or undeclared requirement reads the whole tree as far as this can tell.
 */
export function movedInert(config: RunContext["config"], moved: string[], batch: string[], root: string): boolean {
  const reqs = landGate(config).gate.requires;
  const tasks = reqs.map((r) => (r.startsWith("repo:") ? config.support?.[r.slice(5).split(/\s/)[0]!] : undefined));
  const covered = tasks.every((t) => !!t?.cache_inputs?.length);
  const globs = tasks.flatMap((t) => (t?.cache_inputs?.length ? [t.cache_inputs] : []));
  const reads = (f: string) => globs.some((g) => g.some((x) => !x.startsWith("!") && new Bun.Glob(x).match(f)) && !g.some((x) => x.startsWith("!") && new Bun.Glob(x.slice(1)).match(f)));
  const sources = new Set(expandSources(root, config.register?.sources ?? []));
  const notes = (config.register as { intake?: string } | undefined)?.intake ?? "docs/notes.md";
  const taken = new Set(batch);
  return moved.length > 0 && moved.every((f) => !taken.has(f) && f !== ".haystack" && !sources.has(f) && !reads(f) && (covered || f === notes));
}

/**
 * NS-604: trunk moved during the gate. Moved commits that touch nothing the gate reads: rebase the gated batch onto them and land it, said.
 * Anything else: gate once more on the new base (`again` is that landing). A conflict, or a second move, is a stop: the fast-forward fails.
 */
async function followTrunk(b: Batch, f: Found, ctx: RunContext, names: string[]): Promise<{ base: string; rebased?: Landing["rebased"] } | { again: Landing }> {
  const { root, from, opts } = b;
  const now = git(root, "rev-parse", `refs/heads/${b.trunk}`);
  if (now === from || opts.regated || !ok(root, "merge-base", "--is-ancestor", from, now)) return { base: from };
  const moved = b.changed(now).map((c) => c.file);
  const onto = movedInert(b.config, moved, b.changed(f.head).map((c) => c.file), root) ? rebasedOnto(b, f.head, now) : undefined;
  if (onto) {
    const gated = f.head;
    f.head = onto;
    return { base: now, rebased: { how: "kept", from, onto: now, gated, moved } };
  }
  const again = await land(ctx, names, { ...opts, regated: { from, onto: now, moved } });
  const [mine, theirs] = [f.gateMs.length ? timingOf(f) : undefined, again.timing];
  const timing = mine ? { slotMs: mine.slotMs + (theirs?.slotMs ?? 0), candidateMs: mine.candidateMs + (theirs?.candidateMs ?? 0), gateMs: [...mine.gateMs, ...(theirs?.gateMs ?? [])] } : theirs;
  return { again: { ...again, ...(timing ? { timing } : {}), gateRuns: again.gateRuns + f.gateRuns, rebased: { how: "regated", from, onto: now, moved } } };
}

/** The batch at `head`, rebased onto a trunk that moved; undefined where it conflicts. */
function rebasedOnto(b: Batch, head: string, now: string): string | undefined {
  const wt = `${b.wt}-rebase`;
  git(b.root, "worktree", "add", "--quiet", "--detach", wt, head);
  try {
    if (ok(wt, "rebase", "--quiet", "--rebase-merges", "--onto", now, b.from)) return git(wt, "rev-parse", "HEAD");
    ok(wt, "rebase", "--abort");
    return undefined;
  } finally {
    git(b.root, "worktree", "remove", "--force", wt);
    rmSync(wt, { recursive: true, force: true });
  }
}

/** Fast-forwards the trunk; compare-and-swap so a trunk that moved meanwhile is never clobbered. Why it did not move, where it did not. */
function moveTrunk(b: Batch, head: string, base: string, say?: (line: string) => void): string | undefined {
  try {
    if (checkedOut(b.root) === b.trunk) withFiled(b, head, say, () => git(b.root, "merge", "--ff-only", "--quiet", head));
    else git(b.root, "update-ref", `refs/heads/${b.trunk}`, head, base);
    return undefined;
  } catch (e) {
    // NS-408: the batch passed its gate but did not land: say so, name the head (kept under a ref), and mark nothing landed.
    ok(b.root, "update-ref", `refs/haystack/${b.id}`, head);
    return (e as Error).message;
  }
}

/**
 * NS-1160: what was filed in the checkout while the gate ran stays there, uncommitted, over the register that lands. Merged by row before anything is
 * touched, so a row that both changed stops the landing with the checkout as it was. The caller holds the register's lock.
 */
function withFiled(b: Batch, head: string, say: ((line: string) => void) | undefined, move: () => void): void {
  const dirty = new Set(lines(git(b.root, ...PLAIN, "diff", "--name-only")));
  const staged = new Set(lines(git(b.root, ...PLAIN, "diff", "--name-only", "--cached")));
  const kept = expandSources(b.root, b.config.register?.sources).filter((f) => dirty.has(f) && !staged.has(f)).flatMap((file) => {
    const [was, lands] = [gitRaw(b.root, "show", `HEAD:${file}`), gitRaw(b.root, "show", `${head}:${file}`)];
    const path = join(b.root, file);
    if (was === undefined || lands === undefined || was === lands || !existsSync(path)) return [];
    const here = readFileSync(path, "utf8");
    // A checkout with other line endings than its commits is left to git, which refuses.
    if (here.includes("\r\n") !== was.includes("\r\n")) return [];
    const merged = mergeRegister(was, lands, here);
    if (merged.conflicts.length) throw new Error(`${file} was changed here while the gate ran, and so was the same place in the batch: ${merged.conflicts.join(", ")}`);
    return [{ file, path, here, text: merged.text }];
  });
  // A copy under a ref until the rows are back: a landing killed in between loses nothing.
  const copies = kept.map((k, i) => {
    const ref = `refs/haystack/${b.id}-filed-${i}`;
    git(b.root, "update-ref", ref, git(b.root, "hash-object", "-w", "--no-filters", "--", k.file));
    return ref;
  });
  let moved = false;
  try {
    if (kept.length) git(b.root, "checkout", "--quiet", "--", ...kept.map((k) => k.file));
    move();
    moved = true;
  } finally {
    for (const k of kept) writeFileSync(k.path, moved ? k.text : k.here);
  }
  for (const ref of copies) git(b.root, "update-ref", "-d", ref);
  if (kept.length) say?.(`${kept.map((k) => k.file).join(", ")}: what was filed while the gate ran is kept, and not committed`);
}

/** The lanes' branches keep their own commits (rebase-ff cherry-picks; squash and merge make new ones): record what landed so they stop showing as ahead (NS-258). */
async function markLanes(b: Batch, f: Found): Promise<void> {
  const marks: Record<string, LandedMark> = {};
  for (const c of f.results) if (c.status === "stacked" && c.lane && c.tip) marks[c.lane] = { at: new Date().toISOString(), landing: b.id, trunk: b.trunk, sha: f.head, tip: c.tip };
  await markLanded(b.root, marks);
}

/** What openBatch would refuse a landing for: tracked files with changes in the checkout that has trunk. In a lane that is a clone, that is where it was made from. */
function inTheWay(b: Batch): string[] {
  const main = gitText(b.root, "config", "--get", "haystack.parent") || b.root;
  return existsSync(main) && checkedOut(main) === b.trunk ? lines(gitText(main, "diff", "--name-only", "HEAD") ?? "") : [];
}

/** The tasks that check or test the repository by their name, where the landing gate asks for no task at all. */
function unasked(config: RunContext["config"]): string[] {
  if (landGate(config).gate.requires.some((r) => r.startsWith("repo:"))) return [];
  return Object.keys(config.support ?? {}).filter((n) => /^(check|test|ci|lint|typecheck)(-script)?$/.test(n));
}

/** NS-451: lanes whose working copy has uncommitted changes, which a dry run leaves out. */
async function uncommittedIn(b: Batch): Promise<{ name: string; files: string[] }[]> {
  const lanes = await readLanes(b.root);
  return b.changes.flatMap((c) => {
    const lane = lanes.find((l) => l.id === c.lane);
    if (!lane || !existsSync(lane.path)) return [];
    const files = lines(gitRaw(lane.path, "status", "--porcelain", "--untracked-files=all") ?? "").map((l) => l.slice(3));
    return files.length ? [{ name: c.name, files }] : [];
  });
}

/** NS-564: told, never a bar. A spec the batch adds was cited by nobody before it. */
async function citedAgain(b: Batch, f: Found, base: string): Promise<NonNullable<Landing["again"]>> {
  // Rebased onto a trunk that moved, the batch is what differs from there.
  const specs = base === b.from ? b.changed(f.head).filter((c) => "MDR".includes(c.how)).map((c) => c.file) : lines(git(b.root, ...PLAIN, "diff", "--name-only", "--diff-filter=MDR", base, f.head));
  return citing(specs, (await readRegister(b.root, b.config.register)).items, f.proposed);
}

/** NS-400: trunk moved files since a lane's base that the lane also changes: a rebase now finds the conflicts, instead of the landing gate later. */
function behindTrunk(b: Batch): NonNullable<Landing["behind"]> {
  const { root, from } = b;
  const between = once((base) => new Set(lines(git(root, "diff", "--name-only", base, from))));
  return b.changes.flatMap((c) => {
    try {
      const base = b.forkOf(c);
      if (base === from || b.baseOf(c) !== base) return [];
      const theirs = between(base);
      const files = lines(git(root, "diff", "--name-only", base, b.tipOf(c))).filter((file) => theirs.has(file));
      return files.length ? [{ name: c.name, base, files, commits: lines(git(root, "log", "--format=%h %s", `${base}..${from}`, "--", ...files)) }] : [];
    } catch {
      return []; // a branch that cannot be compared has nothing to warn about
    }
  });
}
