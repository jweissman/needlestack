// hs repo (NS-489): the code, as deep as the register. A portrait; repo: support tasks by name; push for trunk.

import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { memoScope, snapshotScope, statusLines, statusZ } from "../../gitmemo.ts";
import { gitLater } from "../../git.ts";
import { headOf } from "../../head.ts";
import { waiting } from "../../phase.ts";
import { readRegister } from "../../register.ts";
import { show, type Aspect, type Frame } from "../../frame.ts";
import { counted, one, runCapability } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

const REPO_SCHEMA = 1;
const SECTIONS = ["tasks", "domains", "boundaries", "hotspots", "nightly", "at-stake"] as const;

function git(root: string, ...args: string[]): { code: number; out: string } {
  const r = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe", maxBuffer: 64 * 1024 * 1024 });
  return { code: r.exitCode, out: r.stdout.toString().trim() };
}

/** Trunk against its upstream, from local refs only (no network). */
async function trunkOf(root: string, declared?: string) {
  const ask = async (...args: string[]) => (await gitLater(root, ...args))?.trim();
  const branch = (await ask("branch", "--show-current")) || null;
  const trunk = declared ?? ((await ask("rev-parse", "--verify", "--quiet", "refs/heads/main")) !== undefined ? "main" : branch);
  const up = (trunk && (await ask("rev-parse", "--abbrev-ref", `${trunk}@{u}`))) || null;
  let ahead = 0;
  let behind = 0;
  if (up && trunk) {
    const n = ((await ask("rev-list", "--left-right", "--count", `${trunk}...${up}`)) ?? "").split(/\s+/).map(Number);
    ahead = n[0] ?? 0;
    behind = n[1] ?? 0;
  }
  return { branch, trunk, upstream: up, ahead, behind };
}

async function portrait(call: Call) {
  const ctx = await call.context();
  const trunk = trunkOf(ctx.root, ctx.config.land?.trunk); // git answers while the files are read (NS-943)
  // What the domains will want, which a first run waits for longest of all: begun beside the history.
  const D = await import("../../domains.ts");
  const pick = D.pickBoundary(ctx.config.boundary ?? {}, undefined);
  if (pick) void (await import("../../churn.ts")).touched(ctx.root, D.CHURN_DAYS);
  const { askedAll, report } = await import("../../asking.ts");
  const days = one(call.o, "days") ? Number(one(call.o, "days")) : 30;
  const FILES = { sql: "select path, kind, lines from file where kind in ('code', 'test') order by lines desc, path" };
  // Without history (not a git repository, or --pure) the files still answer.
  const answers = (await askedAll(ctx, [FILES, report(ctx, "hot-files", { days }), report(ctx, "code-risk")])) ?? (await askedAll(ctx, [FILES]))!;
  const [files, hotspots = [], risk = []] = answers.map((a) => a.rows) as [{ path: string; kind: string; lines: number }[], { path: string; commits: number; defects_fixed: number }[]?, { component: string; mean_rank: number }[]?];
  const [code, tests] = ["code", "test"].map((k) => files.filter((f) => f.kind === k)) as [typeof files, typeof files];
  // Of the status the tables were filled from: asking again for tracked files alone walked them a second time.
  const dirty = statusLines(statusZ(ctx.root) ?? "").filter((l) => !l.startsWith("??")).length;
  const head = headOf(ctx.root);
  let domains: { module: string; risk: number; class: string }[] = [];
  const boundaries: { name: string; status: string; violations: number; judged: number; imports: number }[] = [];
  const all = ctx.config.boundary ?? {};
  if (pick) {
    const facts = await readRegister(ctx.root, ctx.config.register);
    const rep = await D.domainReport(ctx.root, pick.name, pick.chosen, all[pick.name]!, facts.items, { sized: false });
    domains = rep.domains.map((d) => ({ module: d.module, risk: d.risk, class: d.class }));
  }
  const B = await import("../../boundaries.ts");
  for (const [name, b] of Object.entries(all)) {
    const br = await B.boundaryOnce(ctx.root, name, b);
    boundaries.push({ name, status: br.status, violations: br.violations.length, judged: br.edges - br.unjudged.imports, imports: br.edges });
  }
  const t = await trunk;
  return {
    project: { name: basename(ctx.root), branch: t.branch, head, dirty },
    code: { source_files: code.length, lines: code.reduce((n, f) => n + f.lines, 0) },
    tests: { files: tests.length, source_files: code.length, ratio: code.length ? +(tests.length / code.length).toFixed(2) : 0 },
    largest: files.slice(0, 3).map(({ path, lines }) => ({ path, lines })),
    hotspots: hotspots.slice(0, 8).map(({ path, commits, defects_fixed }) => ({ path, commits, defects_fixed })),
    window_days: days,
    risk: risk.map((r) => ({ component: r.component, mean_rank: r.mean_rank })),
    domains,
    boundaries,
    trunk: t,
  };
}

type Portrait = Awaited<ReturnType<typeof portrait>>;

function frame(p: Portrait): Frame {
  const aspects: Aspect[] = [
    { name: "code", value: [`${p.code.source_files} source files, ${p.code.lines} lines`, `tests ${p.tests.files} files (${p.tests.ratio} to source)`] },
    { name: "largest", value: p.largest.map((l) => `${l.path} ${l.lines}`) },
    { name: "hotspots", value: [...p.hotspots.slice(0, 3).map((h) => `${h.path} ×${h.commits}${h.defects_fixed ? ` (${h.defects_fixed} defect${h.defects_fixed === 1 ? "" : "s"} fixed)` : ""}`), `last ${p.window_days}d`] },
  ];
  if (!p.largest.length) aspects[1]!.value = "none";
  if (!p.hotspots.length) aspects[2]!.value = `none (last ${p.window_days}d)`;
  if (p.risk.length > 1) aspects.push({ name: "riskiest", value: p.risk.slice(0, 3).map((r) => r.component) });
  if (p.domains.length) aspects.push({ name: "domains", value: p.domains.slice(0, 2).map((d) => `${d.module} ${d.class === "ok" ? "ok" : `pressure ${d.risk}`}`) });
  // One that reads no files names parts and judges none.
  const judging = p.boundaries.filter((b) => b.imports);
  if (judging.length) {
    const v = p.boundaries.reduce((n, b) => n + b.violations, 0);
    const bad = p.boundaries.some((b) => b.status === "regressed");
    aspects.push({ name: "boundaries", mark: bad ? "✗" : "✓", value: `${judging.map((b) => (b.judged < b.imports ? `${b.name} (judges ${Math.floor((100 * b.judged) / b.imports)}% of imports)` : b.name)).join(", ")}${bad ? ": new violations" : v ? ` (${v} known, none new)` : ""}` });
  }
  const t = p.trunk;
  aspects.push({ name: "trunk", value: t.upstream ? `${t.trunk} ${t.ahead} ahead, ${t.behind} behind ${t.upstream}` : `${t.trunk ?? "no trunk"}: no upstream` });
  return { name: "REPO", about: `${p.project.name} · ${p.project.branch ?? "no branch"} @ ${p.project.head ?? "no commits"}${p.project.dirty ? ` (+${p.project.dirty} uncommitted)` : ""}`, wide: "boundaries".length, aspects };
}

async function push(call: Call): Promise<number> {
  const ctx = await call.context();
  const t = await trunkOf(ctx.root, ctx.config.land?.trunk);
  const refuse = (why: string) => {
    console.error(`hs repo push: ${why}`);
    return 1;
  };
  if (!t.trunk || t.branch !== t.trunk) return refuse(`not on trunk (on ${t.branch ?? "no branch"}, trunk is ${t.trunk ?? "unknown"})`);
  if (git(ctx.root, "status", "--porcelain", "--untracked-files=no").out) return refuse("the worktree is dirty: commit or discard first");
  if (!t.upstream) return refuse(`${t.trunk} has no upstream (git branch --set-upstream-to)`);
  const commits = git(ctx.root, "log", "--format=%h %s", `${t.upstream}..${t.trunk}`).out.split("\n").filter(Boolean);
  if (!commits.length) {
    console.log(`nothing to push: ${t.trunk} is level with ${t.upstream}`);
    return 0;
  }
  if (!call.o.flags.has("apply")) {
    console.log([`dry run: ${commits.length} commit${commits.length === 1 ? "" : "s"} ahead of ${t.upstream} would be pushed`, ...commits.slice(0, 10).map((c) => `  ${c}`), ...(commits.length > 10 ? [`  … ${commits.length - 10} more`] : []), "re-run with --apply"].join("\n"));
    return 0;
  }
  const r = Bun.spawnSync(["git", "push"], { cwd: ctx.root, stdout: "inherit", stderr: "inherit", timeout: 600_000 });
  if (r.exitedDueToTimeout) return refuse(`git push did not finish in 10 minutes; look at ${t.upstream} before trying again`);
  if (r.exitCode !== 0) return refuse(`git push failed (exit ${r.exitCode})`);
  console.log(`pushed ${commits.length} commit${commits.length === 1 ? "" : "s"} to ${t.upstream}`);
  return 0;
}

/** Every other word only reads, so git is asked each thing once and the parts see one checkout: at-stake started git status five times. */
async function repoRun(call: Call): Promise<number | undefined> {
  if (call.action === "push" || (call.action && (await call.context()).config.support?.[call.action])) return repoWords(call);
  return snapshotScope(() => memoScope(() => repoWords(call)));
}

async function repoWords(call: Call): Promise<number | undefined> {
  const { action, json, o } = call;
  // A support task of the repository's own wins over a word of the report.
  if (!action || (command.aspects![action] === "here" && !(await call.context()).config.support?.[action])) {
    const p = await portrait(call);
    if (json) console.log(JSON.stringify({ schema: REPO_SCHEMA, ...p }, null, 2));
    else return show(frame(p), command, action);
    return 0;
  }
  const ctx = await call.context();
  const tasks = Object.entries(ctx.config.support ?? {});
  if (action === "push") return push(call);
  if (action === "tasks") {
    if (json) console.log(JSON.stringify({ schema: REPO_SCHEMA, tasks: tasks.map(([name, t]) => ({ name, description: t.description ?? "", ...(t.script ? { script: t.script } : {}) })) }, null, 2));
    else if (!tasks.length) console.log("no tasks declared: [support.NAME] command = \"…\" in .haystack names one");
    else for (const [n, t] of tasks) console.log(`${n}\t${t.description ?? ""}${t.script ? `  (from ${t.script})` : ""}`.trimEnd());
    return 0;
  }
  if (action === "nightly" && !ctx.config.support?.nightly) {
    const { askPlan } = await import("../../asking.ts");
    const { nightly, renderNightly } = await import("../../views/nightly.ts");
    const number = (flag: string, usual: number) => {
      const n = Number(one(o, flag) ?? usual);
      return n > 0 && (flag === "seconds" || Number.isInteger(n)) ? n : undefined;
    };
    const [runs, seconds] = [number("runs", 3), number("seconds", 5)];
    if (!runs || !seconds || o.words.length > 3) return (console.error("hs repo nightly: takes a workflow's file name, --runs N and --seconds N"), 2);
    const found = await nightly((plan, params) => askPlan(ctx, plan, params), { workflow: o.words[2] ?? "nightly.yml", runs, seconds });
    if (!found) return (console.error("hs repo nightly: not a git repository, so hs keeps no history here"), 1);
    console.log(json ? JSON.stringify({ schema: REPO_SCHEMA, ...found }, null, 2) : renderNightly(found));
    return 0;
  }
  if (action === "at-stake" && !ctx.config.support?.[action]) {
    if (o.words.length > 2) return (console.error("hs repo at-stake: takes no words: it is about what is changed here"), 2);
    const { askPlan } = await import("../../asking.ts");
    const { stake, stakeFrame, within, withinFrame } = await import("../../views/stake.ts");
    const { askOfTrunk, noBase } = await import("../../git-trunk.ts");
    const no = noBase(ctx.root, await askOfTrunk(ctx.root, ctx.config.land?.trunk));
    if (no) return (console.error(`hs repo at-stake: ${no}`), 2);
    const time = one(o, "within");
    if (time !== undefined) {
      const seconds = Number(time);
      if (!(seconds > 0)) return (console.error(`hs repo at-stake: --within takes a number of seconds, not "${time}"`), 2);
      const w = await within((plan, params) => askPlan(ctx, plan, params), seconds, (spec) => existsSync(join(ctx.root, spec)));
      if (!w) return (console.error("hs repo at-stake: not a git repository, so hs cannot tell what is changed"), 1);
      if (w.untimed && !w.timed) return (console.error('hs repo at-stake --within: no time is kept for any spec it reaches, so hs cannot say what fits. Name the file that keeps them:\n  [assess] timings = "test/timings.json"   as bun test --timings=test/timings.json --update-timings writes it, or a JSON map of spec to seconds'), 1);
      if (json) console.log(JSON.stringify({ schema: REPO_SCHEMA, ...w }, null, 2));
      else show(withinFrame(w));
      return 0;
    }
    const { gatherTimed, KNOWN } = await import("../../assess.ts");
    const { costOf, costSays, proofWorkers } = await import("../../check.ts");
    const { change, found, cost } = await waiting("reading what the change reaches, and what holds it", async () => {
      const { change, ms } = await gatherTimed(ctx);
      const found = await stake((plan, params) => askPlan(ctx, plan, params), { must_run: change.must_run, judged: KNOWN(change.known) });
      return { change, found, cost: costOf(found?.must_run ?? [], ms, proofWorkers()) };
    });
    if (!found) return (console.error("hs repo at-stake: not a git repository, so hs cannot tell what is changed"), 1);
    // What a record says was read stands without the feature map; what the change reaches of its promises does not (NS-940).
    for (const u of change.unread ?? []) console.error(`hs repo at-stake: the feature map was not read, so what the change reaches of its promises is not known: ${u}`);
    if (json) console.log(JSON.stringify({ schema: REPO_SCHEMA, ...found, cost, ...(change.unread ? { unread: change.unread } : {}) }, null, 2));
    else show(stakeFrame({ ...found, judged: KNOWN(change.known, !!costSays(cost)) }, costSays(cost), change.known.recorded));
    return 0;
  }
  if (ctx.config.support?.[action]) return runCapability(ctx, `repo:${action}`, o, o.words.slice(2));
  if (action === "hotspots") {
    const days = counted(o, "days") ?? 30;
    const { askedAll, report } = await import("../../asking.ts");
    const hot = (await askedAll(ctx, [report(ctx, "hot-files", { days })]))?.[0];
    console.log(hot ? (await import("../../fact-reports.ts")).table(hot, 20).join("\n") : "no history here");
    return 0;
  }
  console.error(`hs repo: no section or task "${action}": ${[...SECTIONS, "push", ...tasks.map(([n]) => n)].join(", ")}`);
  return 2;
}

export const command: Command = {
  name: "repo",
  ids: { "at-stake": "must_run" },
  group: "core",
  family: "repo",
  order: 25,
  // The most it does: run a named support task, or push trunk with --apply (a dry run otherwise).
  mode: "run",
  booleans: ["apply"],
  summary: "the code: size, tests, largest, hotspots, domains, boundaries, trunk; repo tasks; push",
  usage: ["repo [--days N] [--json]         the code in a few lines: size, tests to source, largest, hotspots, domains, boundaries, trunk", "repo tasks | domains | boundaries | hotspots | areas | authorship", "                                      the repo: support tasks listed, or one section in full", "repo nightly [WORKFLOW.yml] [--runs N] [--seconds N] [--json]   spec files red and slow in each of the last 3 scheduled runs: confirmed, or cannot tell and why;", "                                      with what they prove now, and what those runs could not show (hs facts refresh github WORKFLOW.yml first)", "repo at-stake [--json | --ids]        what your changes since the trunk reach: the specs recorded as reading them, what those prove, and what no record", "                                      can say (--ids: the specs that must run, for hs proofs run -)", "repo at-stake --within SECONDS [--json | --ids]   what to run first: the specs nearest your changes by import, cheapest first, while their kept", "                                      times ([assess] timings) fit; --ids gives the names to your own test command", "repo TASK [ARGS]                      run a declared repo: support task (hs repo test is hs run repo:test)", "repo push [--apply]                   push trunk to its upstream (git push, nothing else); a dry run unless --apply"],
  plumbing: { schema: REPO_SCHEMA, json: "object", exits: { 0: "the portrait, list or dry run was written, or the push succeeded", 1: "push refused (dirty worktree, not on trunk, no upstream) or failed, or nightly or at-stake asked where hs keeps no history", 2: "no such section or task, or a value it does not take (a message on stderr)" } },
  reads: ["config", "items"],
  asks: ["file", "file_change", "item", "item_commit", "pin", "spec", "reads", "changed", "leads", "spec_time", "ci_run", "test_file"],
  facts: ["trunk_commit", "import"],
  acts: ["run what .haystack declares", "move branches"],
  examples: ["repo nightly", "repo at-stake", "repo at-stake --within 60"],
  aspects: { tasks: "", code: "here", largest: "here", hotspots: "", riskiest: "facts report code-risk", domains: "domains", boundaries: "boundaries", areas: "", authorship: "", trunk: "here", nightly: "", "at-stake": "", push: "" },
  see: ["domains", "boundaries"],
  run: repoRun,
};
