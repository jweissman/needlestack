#!/usr/bin/env bun
// needle — the project front door: orient, inquire, direct, communicate.

import { userInfo } from "node:os";
import { basename, join, resolve } from "node:path";
import { findRoot, readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { readNeedleConfig } from "./config.ts";
import {
  agentResult, applyAgentPatch, cancelJob, clearAttempts, currentPlan, dispatchAgent, dispatchItem, rejectAgentPatch, runCapability, runTask, steer,
  type Coordinator, type Progress,
} from "./coordinator.ts";
import { GRANTS, serveMcp, type Grant } from "./mcp.ts";
import { refreshGitHub } from "./github.ts";
import { ingestSpool } from "./ingest.ts";
import { ago, orient, render } from "./orient.ts";
import { runSchedule, schedules, tick } from "./schedules.ts";
import { gap, matches, paint, who } from "./agents.ts";
import { Store, type Job } from "./store.ts";

const HELP = `needle — project front door

  needle [--root PATH] [--json]              orient: what is happening here?
  needle task GOAL [--pilot P] [--allow PERMS] [--steps N]
                                             a durable job a pilot directs
  needle ask QUESTION [--pilot P]            a read-only task that answers
  needle run CAPABILITY [--input k=v]... [--allow PERMS]
  needle jobs | job ID [--follow]            durable jobs and their traces
  needle report [--days N] [--pilot P] [--post] [--publish] [--json]
                                             a short brief: shipped, agents, movement, plan, watch
  needle sessions [--json]                   who is using needle's MCP or hs right now; agents at work
  needle agents [--json]                     the named agents (model sessions) and workers (runners, pilots): record, what each is doing
  needle agent NAME [--follow [--until-idle]]
                                             one agent's card; follow it across jobs (NAME: fox, brisk-fox, 🦊)
  needle support [NAME [--input k=v]... [--allow PERMS]]
                                             list or trigger the repository's support tasks
  needle plan [--json]                       initiatives, progress, what is ready / blocked
  needle next [--json]                       the next best items, with reasons
  needle wake-up [--no-start] [--no-work]   the morning: services up, sheets published, the pals huddle and
                                             share any news, then needle puts free staff to work
  needle steer [--agent claude] [--dry-run] [--focus defects|features|debt]
                                             dispatch the next best agent-owned item, if there is room
  needle fleet [--focus F] [--json]          your repositories side by side: health, next work, posture, agents at work
  needle fleet work [--focus F] [--dry-run] [--max N]
                                             put agents on the most urgent items across the fleet, where each
                                             repository's posture is dispatch (elsewhere: what it would do)
  needle dispatch GOAL | --item ID [--agent claude]
                                             queue a coding agent (needs a listening actor)
  needle patch ID                            review an agent job's patch
  needle apply ID [--close] [--commit] [--force]
                                             apply it; close its register item; commit it
  needle reject ID --reason TEXT
  needle cancel ID
  needle clear ITEM... | --all [--reason TEXT]
                                             clear failed or rejected attempts (e.g. a broken harness) so agents may retry
  needle mcp [--grant read,message,...]      Space Needle as an MCP server (stdio)
  needle message TEXT [--to job:N] [--as NAME] | messages [--to job:N] [--follow]
  needle schedule list | schedule run NAME   Needlefile schedules
  needle tick [--now ISO]                    run whatever schedules are due
  needle ingest                              take in Haystack telemetry now
  needle observe github                      observe open PRs, checks, reviews (GITHUB_TOKEN)
  needle serve [--port N] [--no-schedules] [--actor]
                                             daemon: schedules, telemetry, page;
                                             --actor also starts a local hs listen
  needle inspect                             configuration as Space Needle sees it
  needle drydock [--from PATH] [--json]      a disposable git copy of a repo to try things on (default: the widget fixture)
  needle init                                write a minimal Needlefile and .haystack

Pilots come from the Needlefile; "test" is always the deterministic pilot.
Exit status: 0 done · 1 failed · 2 usage · 3 needs a decision.`;

interface Options {
  values: Map<string, string[]>;
  flags: Set<string>;
  words: string[];
}

const BOOLEAN = new Set(["json", "help", "no-schedules", "quiet", "actor", "follow", "force", "close", "commit", "dry-run", "post", "until-idle", "publish", "all"]);

function options(args: string[]): Options {
  const values = new Map<string, string[]>();
  const flags = new Set<string>();
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("--")) {
      words.push(a);
      continue;
    }
    const [key, inline] = a.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
    // Reject keys that are not a valid CLI option name. This catches cases
    // where the shell (e.g., zsh) has combined a flag and its value into one
    // word, such as "--needs X" becoming "--needs X".
    if (!/^[a-z][a-z0-9-]*$/.test(key)) {
      throw new Error(`mangled option "--${key}": write options as --name value (a shell may have joined them into one word)`);
    }
    const push = (v: string) => values.set(key, [...(values.get(key) ?? []), v]);
    if (inline !== undefined) push(inline);
    else if (!BOOLEAN.has(key) && args[i + 1] !== undefined && !args[i + 1]!.startsWith("--")) push(args[++i]!);
    else flags.add(key);
  }
  return { values, flags, words };
}

const one = (o: Options, key: string) => o.values.get(key)?.at(-1);
const list = (o: Options, key: string) => (o.values.get(key) ?? []).flatMap((v) => v.split(",")).filter(Boolean);

function exitFor(job: Job): number {
  return job.status === "done" || job.status === "queued" ? 0 : job.status === "needs-decision" ? 3 : 1;
}

/** Follows an agent across jobs: its trace, its events, and what it says in the room. */
async function followAgent(c: Coordinator, agentId: number, untilIdle: boolean): Promise<number> {
  const agent = c.store.agent(agentId)!;
  const seenTrace = new Set<number>();
  const seenEvents = new Set<string>();
  let lastMessage = c.store.messages(1).at(-1)?.id ?? 0;
  const startedAt = new Date().toISOString();
  console.log(`following ${paint(agent)} — Ctrl-C to stop`);
  for (;;) {
    for (const job of c.store.jobsOf(agentId, 20).reverse()) {
      if (job.updated_at < startedAt && !["queued", "running"].includes(job.status)) continue;
      for (const t of c.store.traceOf(job.id))
        if (!seenTrace.has(t.id)) {
          seenTrace.add(t.id);
          console.log(`  ${t.at.slice(11, 19)} job ${job.id} ${t.kind.padEnd(8)} ${t.body.split("\n")[0]!.slice(0, 110)}`);
        }
      if (job.kind === "agent")
        for (const e of c.store.agentEvents(job.id)) {
          const key = `${e.run}:${e.seq}`;
          if (seenEvents.has(key) || e.kind === "output") continue;
          seenEvents.add(key);
          console.log(`  ${e.at.slice(11, 19)} job ${job.id} ${e.kind === "finding" ? "•" : "›"} ${(e.message ?? e.kind).split("\n")[0]!.slice(0, 110)}`);
        }
    }
    for (const m of c.store.messages(50).filter((m) => m.id > lastMessage)) {
      lastMessage = m.id;
      if (m.author.includes(agent.name)) console.log(`  ${m.at.slice(11, 19)} 💬 ${m.body.split("\n")[0]!.slice(0, 110)}`);
    }
    if (untilIdle && c.store.agent(agentId)!.status === "idle") return 0;
    await Bun.sleep(1000);
  }
}

async function follow(c: Coordinator, id: number): Promise<number> {
  let seq = 0;
  for (;;) {
    for (const e of c.store.agentEvents(id, seq)) {
      seq = Math.max(seq, e.seq);
      if (e.kind !== "output") console.log(`  ${e.at.slice(11, 19)} ${e.kind === "finding" ? "•" : "›"} ${e.message ?? e.kind}`);
    }
    const job = c.store.job(id)!;
    if (!["queued", "running"].includes(job.status)) {
      console.log(`${job.status}: ${job.summary ?? ""}`);
      return exitFor(job);
    }
    await Bun.sleep(1000);
  }
}

function printer(store: Store, json: boolean, quiet: boolean) {
  return (p: Progress) => {
    if (json) return;
    switch (p.type) {
      case "job": {
        const agent = store.agent(p.job.agent_id);
        console.log(`job ${p.job.id} · ${p.job.kind} · ${agent ? paint(agent) : "no agent"}${p.job.pilot ? ` (${p.job.pilot})` : ""} · "${p.job.goal.split("\n")[0]}"`);
        break;
      }
      case "decision":
        console.log(`  → ${p.text}`);
        break;
      case "event":
        if (quiet) break;
        if (p.event.kind === "output") console.log(`    │ ${p.event.message}`);
        else if (p.event.kind !== "started") console.log(`    • ${p.event.message}`);
        break;
      case "receipt":
        console.log(`  ${p.receipt.status === "passed" ? "✓" : "✗"} ${p.receipt.capability.name} ${p.receipt.status} at ${p.receipt.revision} on ${p.receipt.runner}`);
        break;
      case "held":
        console.log(`  ⏸ held: ${p.text}`);
        break;
      case "finish":
        console.log(`${p.job.status === "done" ? "done" : p.job.status}: ${p.job.summary ?? ""}`);
        break;
    }
  };
}

function printJob(c: Coordinator, id: number, json: boolean): number {
  const job = c.store.job(id);
  if (!job) {
    console.error(`no job ${id}`);
    return 1;
  }
  const trace = c.store.traceOf(id);
  const runs = c.store.runs({ jobId: id, limit: 100 }).reverse();
  if (json) {
    console.log(JSON.stringify({ job, agent: c.store.agent(job.agent_id), trace, runs: runs.map((r) => ({ ...r, events: c.store.events(r.id) })) }, null, 2));
    return 0;
  }
  const agent = c.store.agent(job.agent_id);
  console.log(`job ${job.id} · ${job.kind} · ${job.status} · ${agent ? paint(agent) : "no agent"}${job.pilot ? ` (${job.pilot})` : ""} · ${job.runner ?? "no runner"} · ${job.origin}`);
  console.log(`goal: ${job.goal}`);
  if (job.summary) console.log(`summary: ${job.summary}`);
  console.log("");
  for (const t of trace) console.log(`  ${t.at.slice(11, 19)}  ${t.actor.padEnd(28)} ${t.kind.padEnd(8)} ${t.body}`);
  for (const r of runs) console.log(`  receipt ${r.id}  ${r.capability} ${r.status} at ${r.revision} (${r.receipt.capability.version})`);
  return 0;
}

// Minimal configuration for a new repository; existing files are left alone.
async function init(root: string): Promise<number> {
  const files = {
    Needlefile: `[repository]\nid = "${basename(resolve(root))}"\n\n[runner.local]\nkind = "local"\ncommand = "hs serve --stdio"\n\n[pilot.test]\nkind = "deterministic"\n`,
    ".haystack": `[support.test]\ndescription = "Run the repository's ordinary test suite"\ncommand = "bun test"\npermissions = ["repository:read"]\n`,
  };
  for (const [name, text] of Object.entries(files)) {
    const file = Bun.file(join(root, name));
    if (await file.exists()) console.log(`${name} exists; left alone`);
    else {
      await Bun.write(file, text);
      console.log(`wrote ${name}`);
    }
  }
  return 0;
}

async function main(argv: string[]): Promise<number> {
  let root = findRoot(process.cwd(), "Needlefile");
  if (argv[0] === "--root") {
    root = argv[1] ?? root;
    argv = argv.slice(2);
  }
  const o = options(argv);
  if (o.flags.has("help") || o.words[0] === "help") {
    console.log(HELP);
    return 0;
  }
  const [command = "orient", ...rest] = o.words;
  const json = o.flags.has("json");
  if (command === "init") return init(root);
  if (command === "drydock") {
    const { launch, launchNote } = await import("./drydock.ts");
    const dock = launch(one(o, "from"));
    const configured = (await Bun.file(`${dock}/Needlefile`).exists()) && (await Bun.file(`${dock}/.haystack`).exists());
    console.log(json ? JSON.stringify({ dock, configured }) : launchNote(dock, configured));
    return 0;
  }
  const config = await readNeedleConfig(root);

  if (command === "inspect") {
    const haystack = await readHaystackConfig(root);
    console.log(
      JSON.stringify(
        {
          repository: config.repository,
          mode: config.space_needle?.mode ?? "local",
          posture: config.space_needle?.posture ?? "observe",
          runners: config.runner ?? {},
          pilots: config.pilot ?? {},
          schedules: config.schedule ?? {},
          haystack: {
            profile: haystack.repository?.profile ?? "default",
            support: Object.keys(haystack.support ?? {}),
            pins: Object.keys(haystack.pin ?? {}),
            ratchets: Object.keys(haystack.ratchet ?? {}),
            register: haystack.register?.sources ?? [],
          },
        },
        null,
        2,
      ),
    );
    return 0;
  }

  const store = Store.at(root);
  const c: Coordinator = { root, config, store };
  try {
    const ingested = await ingestSpool(root, store);
    if (ingested.rejected) console.error(`needle: ${ingested.rejected} malformed telemetry records were dropped`);
    const progress = printer(store, json, o.flags.has("quiet"));
    const common = { pilot: one(o, "pilot"), runner: one(o, "runner"), allow: list(o, "allow"), onProgress: progress };
    const steps = one(o, "steps");

    switch (command) {
      case "orient": {
        const view = orient(c);
        console.log(json ? JSON.stringify(view, null, 2) : render(view));
        return 0;
      }
      case "task":
      case "ask": {
        const goal = rest.join(" ").trim();
        if (!goal) break;
        const job = await runTask(c, goal, { ...common, kind: command, maxSteps: steps ? Number(steps) : undefined });
        if (json) printJob(c, job.id, true);
        return exitFor(job);
      }
      case "run": {
        const [capability] = rest;
        if (!capability) break;
        const inputs = Object.fromEntries(list(o, "input").map((p) => p.split(/=(.*)/s, 2) as [string, string]));
        const job = await runCapability(c, capability, inputs, common);
        if (json) printJob(c, job.id, true);
        return exitFor(job);
      }
      case "jobs": {
        const jobs = store.jobs(Number(one(o, "limit") ?? 20));
        if (json) console.log(JSON.stringify(jobs, null, 2));
        else
          for (const j of jobs) {
            const agent = store.agent(j.agent_id);
            const name = agent ? who(agent) : "—";
            console.log(`job ${String(j.id).padEnd(4)} ${j.status.padEnd(15)} ${j.kind.padEnd(5)} ${(agent ? paint(agent) : "—") + gap(agent!, 20)}${ago(j.updated_at).padEnd(8)} ${j.goal.length > 80 ? `${j.goal.slice(0, 79)}…` : j.goal}`);
          }
        return 0;
      }
      case "job": {
        const id = Number(rest[0]);
        if (!Number.isInteger(id)) break;
        if (o.flags.has("follow")) {
          printJob(c, id, false);
          return await follow(c, id);
        }
        return printJob(c, id, json);
      }
      case "report": {
        const { buildReport, renderReport } = await import("./report.ts");
        const report = await buildReport(c, Number(one(o, "days") ?? 7));
        const pilot = one(o, "pilot");
        if (pilot) {
          const { narrate } = await import("./pilots.ts");
          try {
            report.summary = await narrate(pilot, config.pilot, { ...report, plan: { ...report.plan, initiatives: report.plan.initiatives.map(({ id, what, closed, total }) => ({ id, what, closed, total })) } },
              "In at most four sentences: what moved this period, what is stuck and why, and the single most useful next step.");
          } catch (e) {
            report.summary = { by: `pilot:${pilot}`, text: `(no summary: ${(e as Error).message})` };
          }
        }
        const text = renderReport(report);
        if (o.flags.has("post")) store.postMessage(text, "needle:report", "report");
        if (o.flags.has("publish") || config.postbox?.publish_reports) {
          const { publishReport } = await import("./report.ts");
          const path = await publishReport(report, text);
          if (!json) console.error(`(on the shelf: ${path})`);
        }
        console.log(json ? JSON.stringify(report, null, 2) : text);
        return 0;
      }
      case "sessions": {
        const sessions = store.sessions();
        const agents = store.jobs(200).filter((j) => j.kind === "agent" && (j.status === "queued" || j.status === "running"));
        if (json) {
          console.log(JSON.stringify({ sessions, agents: agents.map((j) => ({ ...j, doing: store.latestEvent(j.id) })) }, null, 2));
          return 0;
        }
        console.log("AGENTS AT WORK");
        if (!agents.length) console.log("  none");
        for (const j of agents) {
          const doing = store.latestEvent(j.id);
          const agent = store.agent(j.agent_id);
          console.log(`  ${agent ? paint(agent) + gap(agent, 22) : "".padEnd(22)}job ${String(j.id).padEnd(4)} ${j.status.padEnd(8)} ${(j.subject ?? "").padEnd(7)} ${j.pilot ?? ""} on ${j.runner ?? "no runner yet"}`);
          if (doing?.message) console.log(`           ↳ ${doing.message.split("\n")[0]!.slice(0, 100)} (${ago(doing.at)})`);
        }
        console.log("\nSESSIONS     MCP clients and hs runs that identified themselves");
        if (!sessions.length) console.log("  none yet");
        for (const s of sessions)
          console.log(`  ${s.active ? "●" : "○"} ${s.kind.padEnd(4)} ${s.name.padEnd(28)} ${(s.client ?? "").padEnd(20)} ${String(s.calls).padStart(4)} calls · last ${s.last_call ?? "—"} ${ago(s.last_seen)}${s.ended_at ? " · ended" : ""}`);
        return 0;
      }
      case "support": {
        const [name] = rest;
        if (!name) {
          const { readHaystackConfig: readHs } = await import("../../../packages/protocol/src/index.ts");
          for (const [n, t] of Object.entries((await readHs(root)).support ?? {})) console.log(`${n.padEnd(14)} ${(t.permissions ?? ["unknown"]).join(",").padEnd(36)} ${t.description ?? ""}`);
          return 0;
        }
        const inputs = Object.fromEntries(list(o, "input").map((p) => p.split(/=(.*)/s, 2) as [string, string]));
        const job = await runCapability(c, name.includes(":") ? name : `repo:${name}`, inputs, common);
        if (json) printJob(c, job.id, true);
        return exitFor(job);
      }
      case "plan":
      case "next": {
        const { plan: p, faults, observed_at } = await currentPlan(c);
        if (json) {
          console.log(JSON.stringify(command === "next" ? p.next : { ...p, faults, observed_at }, null, 2));
          return 0;
        }
        for (const f of faults) console.log(`fault: ${f}`);
        if (command === "plan") {
          for (const i of p.initiatives) {
            const bar = i.total ? "█".repeat(Math.round((i.closed / i.total) * 10)).padEnd(10, "·") : "··········";
            console.log(`\n${i.id} ${i.pri} ${i.state.padEnd(7)} ${bar} ${i.closed}/${i.total}  ${i.what}${i.waitingOn.length ? `  (waits on ${i.waitingOn.join(" ")})` : ""}`);
            for (const id of i.inProgress) {
              const w = p.inProgress.find((x) => x.item.id === id)!;
              console.log(`   ▶ ${id.padEnd(6)} job ${w.work.job} ${w.work.awaitingReview ? "awaiting review" : w.work.status}  ${w.item.what}`);
            }
            for (const id of i.ready) {
              const n = p.next.find((x) => x.item.id === id)!;
              console.log(`   ○ ${id.padEnd(6)} ready for ${n.for.padEnd(5)} ${n.item.what}`);
            }
            for (const b of i.blocked) console.log(`   · ${b.id.padEnd(6)} blocked on ${b.on.join(" ")}`);
          }
          if (p.unassigned.length) console.log(`\nno initiative: ${p.unassigned.join(" ")}`);
          console.log("");
        }
        console.log("NEXT BEST");
        for (const [n, x] of p.next.slice(0, command === "next" ? 10 : 5).entries())
          console.log(`  ${n + 1}. ${x.item.id.padEnd(6)} ${x.for.padEnd(5)} ${String(x.score).padStart(4)}  ${x.item.what}\n           ${x.reasons.join(" · ")}`);
        return 0;
      }
      case "wake-up":
      case "wake": {
        // The morning routine: services, sheets, the pals' huddle, the news, then work (apps/needle/src/wake.ts).
        const { wakeUp } = await import("./wake.ts");
        const { ink, palColor, thinking } = await import("../../pals/src/tui.ts");
        const { createPals } = await import("../../pals/src/pals.ts");
        const i = ink();
        const all = createPals().list();
        const color = (name: string) => palColor(all.find((p) => p.name === name) ?? { name });
        const icons: Record<string, string> = { services: "🪡", sheets: "📋", huddle: "🛋️ ", news: "📣", work: "🧰" };
        const titles: Record<string, string> = { services: "services", sheets: "sheets on the shelf", huddle: "the huddle", news: "news", work: "work" };
        if (!json) console.log(`${i.bold(`🌅 wake-up`)} ${i.dim(c.config.repository.id)}`);
        const steps = await wakeUp(c, {
          start: !o.flags.has("no-start"),
          work: !o.flags.has("no-work"),
          you: userInfo().username,
          busy: (label) => (json ? () => {} : thinking(label, [120, 140, 220])),
          onStep: (s) => {
            if (json) return;
            console.log(`\n${icons[s.step]} ${i.bold(titles[s.step]!)}${s.ok ? "" : i.dim("  (not ok)")}`);
            for (const l of s.lines) {
              const who = /^\S+ ([a-z]+-[a-z]+) › /.exec(l)?.[1];
              console.log(`   ${who ? i.fg(color(who), l) : l}`);
            }
          },
        });
        if (json) console.log(JSON.stringify(steps, null, 2));
        return steps.every((s) => s.ok) ? 0 : 1;
      }
      case "fleet": {
        // Across repositories: hs fleet reads them; needle acts, where each one's posture allows (fleet.ts).
        const { fleet, fleetWork, renderFleetWork } = await import("./fleet.ts");
        const { renderFleet } = await import("../../haystack/src/fleet.ts");
        const focus = one(o, "focus") as "defects" | "features" | "debt" | undefined;
        if (focus && !["defects", "features", "debt"].includes(focus)) throw new Error("--focus is defects, features or debt");
        if (rest[0] === "work") {
          const r = await fleetWork(root, { focus, agent: one(o, "agent"), dryRun: o.flags.has("dry-run"), max: one(o, "max") ? Number(one(o, "max")) : undefined });
          console.log(json ? JSON.stringify(r, null, 2) : renderFleetWork(r));
          return 0;
        }
        const view = await fleet(root, { focus });
        if (json) console.log(JSON.stringify(view, null, 2));
        else {
          console.log(renderFleet(view, { focus }).replace(/\n\n {2}hs fleet add[^\n]*$/, ""));
          console.log("\nOPERATOR");
          for (const p of view) console.log(`  ${p.name.padEnd(14)} posture ${p.posture.padEnd(10)} ${p.working} agent${p.working === 1 ? "" : "s"} working · ${p.review} awaiting review`);
          console.log("\n  needle fleet work [--focus defects|features|debt] [--dry-run] puts agents on the most urgent, where posture allows");
        }
        return 0;
      }
      case "steer": {
        const focus = one(o, "focus") as "defects" | "features" | "debt" | undefined;
        const r = await steer(c, { focus, agent: one(o, "agent") ?? "claude", maxInFlight: Number(one(o, "max-in-flight") ?? 1), maxReview: Number(one(o, "max-review") ?? 2), dryRun: o.flags.has("dry-run") });
        if (json) console.log(JSON.stringify(r, null, 2));
        else if (r.dispatched) console.log(`dispatched ${r.candidate} as job ${r.dispatched.id} → ${r.dispatched.pilot}`);
        else if (r.held) console.log(`held: ${r.held}${r.candidate ? ` (next: ${r.candidate})` : ""}`);
        else console.log(`would dispatch ${r.candidate}`);
        if (r.dispatched && o.flags.has("follow")) return await follow(c, r.dispatched.id);
        return 0;
      }
      case "reject": {
        const reason = one(o, "reason");
        if (!reason) throw new Error("--reason is required");
        rejectAgentPatch(c, Number(rest[0]), { by: userInfo().username, reason });
        console.log(`job ${rest[0]} rejected`);
        return 0;
      }
      case "agents": {
        const roster = store.agents().map((a) => {
          const jobs = store.jobsOf(a.id, 500);
          const done = jobs.filter((j) => j.status === "done").length;
          const applied = jobs.filter((j) => store.traceOf(j.id).some((t) => t.kind === "apply")).length;
          const current = a.job_id ? store.job(a.job_id) : null;
          return { ...a, jobs: jobs.length, done, applied, failed: jobs.filter((j) => j.status === "failed").length, current };
        });
        if (json) {
          console.log(JSON.stringify(roster, null, 2));
          return 0;
        }
        if (!roster.length) console.log("no agents or workers yet: every job gets one");
        for (const role of ["agent", "worker"] as const) {
          const group = roster.filter((a) => a.role === role);
          if (!group.length) continue;
          console.log(role === "agent" ? "AGENTS      model sessions" : `${roster.some((a) => a.role === "agent") ? "\n" : ""}WORKERS     runners and pilots`);
          for (const a of group) {
            const pad = gap(a, 22);
            const record = `${a.jobs} job${a.jobs === 1 ? "" : "s"} · ${a.done} done${a.applied ? ` · ${a.applied} applied` : ""}${a.failed ? ` · ${a.failed} failed` : ""}`;
            const status = a.current
              ? `working on job ${a.current.id}${a.current.subject ? ` (${a.current.subject})` : ""}: ${store.latestEvent(a.current.id)?.message?.split("\n")[0]?.slice(0, 60) ?? a.current.goal.split("\n")[0]!.slice(0, 60)}`
              : `idle since ${ago(a.last_seen)}`;
            console.log(`  ${paint(a)}${pad}${a.profile.padEnd(18)} ${record.padEnd(36)} ${status}`);
          }
        }
        return 0;
      }
      case "agent": {
        const query = rest[0];
        if (!query) break;
        const found = store.agents().filter((a) => matches(a, query));
        if (found.length !== 1) {
          console.error(found.length ? `"${query}" matches ${found.map(who).join(", ")}` : `no agent matches "${query}" (needle agents lists them)`);
          return 2;
        }
        const agent = found[0]!;
        const jobs = store.jobsOf(agent.id);
        if (json) {
          console.log(JSON.stringify({ agent, jobs }, null, 2));
          return 0;
        }
        console.log(`${paint(agent)} · ${agent.role} · ${agent.profile} · since ${agent.created_at.slice(0, 10)} · ${agent.status === "working" ? `working on job ${agent.job_id}` : "idle"}`);
        for (const j of jobs.slice(0, 8))
          console.log(`  job ${String(j.id).padEnd(4)} ${j.status.padEnd(15)} ${(j.subject ?? "").padEnd(7)} ${(j.summary ?? j.goal).split("\n")[0]!.slice(0, 90)}`);
        if (o.flags.has("follow")) return await followAgent(c, agent.id, o.flags.has("until-idle"));
        return 0;
      }
      case "dispatch": {
        const item = one(o, "item");
        const goal = rest.join(" ").trim();
        if (!goal && !item) break;
        const job = item
          ? await dispatchItem(c, item, { agent: one(o, "agent") ?? "claude", origin: "cli" })
          : await dispatchAgent(c, goal, { agent: one(o, "agent") ?? "claude", origin: "cli" });
        if (json) console.log(JSON.stringify(job, null, 2));
        else console.log(`job ${job.id} queued for agent ${job.pilot}; a listening actor will claim it (needle serve --actor). Follow: needle job ${job.id} --follow`);
        if (o.flags.has("follow")) return await follow(c, job.id);
        return 0;
      }
      case "cancel": {
        const job = cancelJob(c, Number(rest[0]), userInfo().username);
        console.log(`job ${job.id} cancelled`);
        return 0;
      }
      case "clear": {
        if (!rest.length && !o.flags.has("all")) break;
        const cleared = clearAttempts(c, rest, { by: userInfo().username, reason: one(o, "reason") });
        if (json) console.log(JSON.stringify(cleared, null, 2));
        else console.log(cleared.length ? `cleared ${cleared.map((x) => `${x.item} (job ${x.job})`).join(", ")}` : "no failed attempts to clear");
        return 0;
      }
      case "patch": {
        const r = agentResult(c, Number(rest[0]));
        if (!r) {
          console.error(`job ${rest[0]} has no agent result yet`);
          return 1;
        }
        if (json) console.log(JSON.stringify({ ...r, run: r.run.id }, null, 2));
        else {
          console.log(`summary: ${r.summary ?? "—"}\ngates: ${r.gates.map((g) => `${g.name} ${g.status}`).join(", ") || "none"}${r.gates.filter((g) => g.status !== "passed" && (g as { why?: string }).why).map((g) => `\n  ${g.name}: ${(g as { why?: string }).why}`).join("")}\nworkspace: ${r.workspace}\n\n${r.stat}\n`);
          console.log(r.patch ?? "(no patch)");
        }
        return 0;
      }
      case "apply": {
        const stat = await applyAgentPatch(c, Number(rest[0]), { by: userInfo().username, force: o.flags.has("force"), close: o.flags.has("close"), commit: o.flags.has("commit") });
        console.log(`applied job ${rest[0]}:\n${stat}`);
        return 0;
      }
      case "mcp": {
        const grants = (list(o, "grant").length ? list(o, "grant") : ["read", "message"]) as Grant[];
        const bad = grants.filter((g) => !(GRANTS as readonly string[]).includes(g));
        if (bad.length) throw new Error(`unknown grant ${bad.join(", ")} (grants: ${GRANTS.join(", ")})`);
        await serveMcp(c, { grants, author: one(o, "as") ?? "mcp", version: "0.1.0", job: one(o, "job") ? Number(one(o, "job")) : undefined });
        return 0;
      }
      case "message": {
        const body = rest.join(" ").trim();
        if (!body) break;
        const m = store.postMessage(body, one(o, "as") ?? userInfo().username, one(o, "to"));
        console.log(json ? JSON.stringify(m) : `message ${m.id}${m.subject ? ` → ${m.subject}` : ""}`);
        return 0;
      }
      case "messages": {
        const show = (m: { at: string; author: string; subject: string | null; body: string }) =>
          console.log(`${m.at.slice(0, 16).replace("T", " ")}  ${m.author.padEnd(22)} ${m.subject ? `[${m.subject}] ` : ""}${m.body}`);
        const ms = store.messages(Number(one(o, "limit") ?? 20), one(o, "to"));
        if (json) console.log(JSON.stringify(ms, null, 2));
        else ms.forEach(show);
        if (!o.flags.has("follow")) return 0;
        // Tail the room until interrupted.
        let last = ms.at(-1)?.id ?? 0;
        for (;;) {
          await Bun.sleep(1000);
          for (const m of store.messages(50, one(o, "to")).filter((m) => m.id > last)) {
            show(m);
            last = m.id;
          }
        }
      }
      case "schedule": {
        const [action, name] = rest;
        if (action === "list" || !action) {
          const all = schedules(c);
          if (json) console.log(JSON.stringify(all, null, 2));
          else for (const s of all) console.log(`${s.name.padEnd(16)} ${s.cron.padEnd(14)} ${s.action.padEnd(24)} last ${ago(s.last_run_at)} · next ${s.next_at ?? "—"}${s.due ? " · DUE" : ""}${s.error ? ` · ${s.error}` : ""}`);
          return 0;
        }
        if (action === "run" && name) {
          const job = await runSchedule(c, name, new Date(), common);
          if (!job) console.log(`${name} held: ${store.messages(1).at(-1)?.body ?? ""}`);
          return job ? exitFor(job) : 0;
        }
        break;
      }
      case "tick": {
        const now = one(o, "now") ? new Date(one(o, "now")!) : new Date();
        const ran = await tick(c, now, common);
        if (json) console.log(JSON.stringify(ran, null, 2));
        else if (!ran.length) console.log("nothing due");
        else for (const r of ran) console.log(r.job ? `${r.name} → job ${r.job.id} ${r.job.status}` : `${r.name} → held (see needle messages)`);
        return ran.every((r) => !r.job || r.job.status === "done" || r.job.status === "queued") ? 0 : 1;
      }
      case "observe": {
        if (rest[0] !== "github") break;
        const snap = await refreshGitHub(store, config.repository.id, { token: process.env.GITHUB_TOKEN });
        console.log(json ? JSON.stringify(snap, null, 2) : `${snap.source}: ${snap.pulls.length} open PRs observed at ${snap.observed_at}`);
        return 0;
      }
      case "ingest": {
        console.log(JSON.stringify(ingested));
        return 0;
      }
      case "serve": {
        const { serve } = await import("./server.ts");
        const schedules = !o.flags.has("no-schedules");
        const actor = o.flags.has("actor");
        // When its source changes (NS-312), the server stops judging and this process hands over to a fresh one with
        // the same arguments: the port is released first, the actor stops with this process, and the new one starts its own.
        const restart = () => {
          console.log("needle: restarting with the new code");
          server.stop(true);
          Bun.spawn([process.execPath, ...process.argv.slice(1)], { stdio: ["inherit", "inherit", "inherit"], env: process.env }).unref();
          process.exit(0);
        };
        const server = await serve(c, { port: Number(one(o, "port") ?? process.env.NEEDLE_PORT ?? 7427), schedules, actor, onStale: () => setTimeout(restart, 100) });
        // The lobby: say what this process is and why, so `pals lobby` (and any pal) can tell.
        const { enterLobby } = await import("../../../packages/postbox/src/lobby.ts");
        const { Postbox } = await import("../../../packages/postbox/src/postbox.ts");
        // With [postbox] pals, needle also hosts the pals page, so a notification always has somewhere to open.
        if (c.config.postbox?.pals && schedules) {
          try {
            const { servePals } = await import("../../pals/src/serve.ts");
            const page = servePals({ port: Number(process.env.PALS_PORT ?? 7428), you: userInfo().username });
            console.log(`  pals: ${page.url}`);
            enterLobby(new Postbox(), { id: `pals-page-${process.pid}`, kind: "service", name: "pals page", emoji: "🪟", what: "needle serve (pals page)", intent: "chat with your pals; where notifications open", url: page.url.toString() });
          } catch (e) {
            console.log(`  pals: not hosted here (${(e as Error).message.split("\n")[0]}); is pals view already running?`);
          }
        }
        enterLobby(new Postbox(), {
          kind: "service", name: "needle serve", emoji: "🪡", what: "needle serve", url: server.url.href,
          intent: `orchestrating ${c.config.repository.id}: dashboard${actor ? ", agent actor" : ""}${schedules ? ", schedules" : ""}`,
          detail: { repository: c.config.repository.id },
        });
        return await new Promise<number>(() => {}); // run until killed
      }
    }
    console.error(HELP);
    return 2;
  } finally {
    if (command !== "serve") store.close();
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`needle: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
}
