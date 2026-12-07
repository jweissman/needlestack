// hs commands, agents: agents at work (NS-295).
// Each is a plain object in the registry (./registry.ts); the bodies moved here from cli.ts unchanged.

import { join } from "node:path";
import { readRegister } from "../register.ts";
import { listen } from "../listen.ts";
import { self } from "../../../../packages/protocol/src/build.ts";
import { one, need, projectId } from "./kit.ts";
import type { Call, Command } from "./registry.ts";

async function agentsRun(call: Call): Promise<number | undefined> {
  const ctx = await call.context();
  for (const [n, p] of Object.entries(ctx.config.agent ?? {}))
    console.log(`${n.padEnd(10)} ${p.command[0]!.padEnd(8)} gates: ${(p.gates ?? []).join(", ") || "none"} · ${p.description ?? ""}`);
  return 0;
}

async function agentRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  if (action !== "run") return undefined;
  const { agentRun } = await import("../actor.ts");
  const r = await agentRun(ctx, { lane: need(o, "lane"), profile: one(o, "profile"), goal: one(o, "goal") }, {
    emit: (e) => console.error(`${e.kind} ${e.message ?? ""}`),
    cancelled: () => false,
  });
  const out = r.outputs as { lane?: { branch: string; head: string; commits: number }; gates?: { name: string; status: string }[]; reason?: string };
  console.log(json ? JSON.stringify(r, null, 2) : [
    `agent run ${r.status}${out.reason ? `: ${out.reason}` : ""}`,
    out.lane && `${out.lane.commits} commit(s) on ${out.lane.branch} at ${out.lane.head.slice(0, 9)}`,
    ...(out.gates ?? []).map((g) => `gate ${g.name} ${g.status}`),
  ].filter(Boolean).join("\n"));
  return r.status === "passed" ? 0 : 1;
}

async function workRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  const { work, renderWork } = await import("../work.ts");
  const num = (k: string) => (one(o, k) === undefined ? undefined : Number(one(o, k)));
  const w = await work(ctx, { item: action, profile: one(o, "profile"), attempts: num("attempts"), budget: num("budget") }, {
    emit: (e) => console.error(`${e.kind} ${e.message ?? ""}`),
    cancelled: () => false,
  });
  console.log(json ? JSON.stringify(w, null, 2) : renderWork(w));
  return w.status === "escalated" ? 1 : 0;
}

async function coldRun(call: Call): Promise<number | undefined> {
  const { o, json, action, name } = call;
  const ctx = await call.context();
  // Cold tests (cold.ts): a newcomer agent in a fresh copy, judged against criteria; reports in docs/cold.
  const C = await import("../cold.ts");
  const regimes = C.regimesOf(ctx.config);
  const bar = Number(one(o, "bar") ?? 0.8);
  if (action === "add") {
    if (!name) throw new Error('hs cold add NAME --prompt "…" --criteria "file .haystack" --criteria "judge: …" [--fixture PATH] [--profile local] [--apply]');
    const criteria = o.values.get("criteria") ?? [];
    if (!criteria.length) throw new Error('at least one --criteria: "file PATH", "contains PATH TEXT", "hs ARGS" or "judge: QUESTION"');
    const q = (v: string) => JSON.stringify(v);
    const block = [
      "",
      `[cold.${name}]`,
      ...(one(o, "about") ? [`about = ${q(one(o, "about")!)}`] : []),
      ...(one(o, "fixture") ? [`fixture = ${q(one(o, "fixture")!)}`] : []),
      `profile = ${q(one(o, "profile") ?? "local")}`,
      `prompt = ${q(need(o, "prompt"))}`,
      `criteria = [`,
      ...criteria.map((c) => `  ${q(c)},`),
      `]`,
      "",
    ].join("\n");
    if (!o.flags.has("apply")) return console.log(`${block}\n(dry run: --apply adds it to .haystack)`), 0;
    const { appendFileSync } = await import("node:fs");
    appendFileSync(join(ctx.root, ".haystack"), block);
    console.log(`added cold regime ${name} to .haystack · hs cold run ${name}`);
    return 0;
  }
  if (action === "run") {
    const pick = o.flags.has("all") ? regimes : regimes.filter((r) => r.name === name);
    if (!pick.length) throw new Error(name ? `no cold regime ${name} (hs cold)` : "hs cold run NAME, or --all");
    const { mindOf } = await import("../doctor.ts");
    for (const r of pick) {
      console.error(`🧊 ${r.name}: a newcomer (${r.profile ?? "local"}) in a fresh copy of ${r.fixture ?? "this repository"}…`);
      const { report, path } = await C.runCold(ctx, r, { mind: mindOf(ctx.config) });
      if (json) console.log(JSON.stringify(report, null, 2));
      else {
        const judged = C.judgedScore(report);
        console.log(`\n🧊 ${r.name}  ${Math.round(C.gateScore(report) * 100)}%${judged !== undefined ? ` · judges ${Math.round(judged * 100)}% (advisory)` : ""}  in ${report.minutes} min  → ${path}`);
        for (const c of report.criteria) console.log(`  ${c.value === 1 ? "✓" : c.value === 0 ? "✗" : "~"} ${c.criterion}  ${c.why}`);
        console.log(`\n  what it did: ${report.commands.slice(0, 8).join(" · ") || "nothing"}`);
        console.log(`  what it said: ${report.said.split("\n").slice(0, 4).join(" ").slice(0, 300)}`);
      }
    }
    return 0;
  }
  const reports = C.readReports(ctx.root, ctx.config);
  if (action === "report") {
    const last = reports.filter((r) => r.regime === name).at(-1);
    if (!last) throw new Error(`no reports for ${name ?? "?"} (hs cold run ${name ?? "NAME"})`);
    console.log(JSON.stringify(last, null, 2));
    return 0;
  }
  if (json) return console.log(JSON.stringify(regimes.map((r) => ({ ...r, standing: C.standing(r.name, reports, bar) })), null, 2)), 0;
  if (!regimes.length) return console.log('no cold regimes yet: hs cold add NAME --prompt "…" --criteria "…" --apply (docs/haystack/cold.md)'), 0;
  console.log(`COLD TESTS  bar ${bar} · a regime passes when 2 of its last 3 runs reach the bar and all 3 are within ${C.WINDOW_DAYS} days\n`);
  for (const r of regimes) {
    const st = C.standing(r.name, reports, bar);
    const runs = st.last.map((x) => `${Math.round(C.gateScore(x) * 100)}%`).join(" ");
    const advisory = C.advisoryOnly(r);
    console.log(`  ${advisory ? "~" : st.passes ? "✓" : "·"} ${r.name.padEnd(20)} ${runs.padEnd(14)} ${advisory ? "advisory: judged by a model only, so not a gate (NS-305)" : st.why}`);
    if (r.about) console.log(`    ${r.about}`);
  }
  return 0;
}

async function listenRun(call: Call): Promise<number | undefined> {
  const { o, root } = call;
  const ctx = await call.context();
  const { enterLobby } = await import("../../../../packages/postbox/src/lobby.ts");
  const { Postbox } = await import("../../../../packages/postbox/src/postbox.ts");
  const tokenFile = Bun.file(`${root}/.needle/token`);
  const token = process.env.NEEDLE_TOKEN ?? ((await tokenFile.exists()) ? (await tokenFile.text()).trim() : "");
  if (!token) throw new Error("no runner token: start `needle serve` first or set NEEDLE_TOKEN");
  // The token is the listener's credential alone: agents and gates started from here must not inherit it.
  delete process.env.NEEDLE_TOKEN;
  return listen(ctx, {
    needle: one(o, "needle") ?? process.env.NEEDLE_URL ?? "http://127.0.0.1:7427",
    token,
    project: await projectId(root),
    once: o.flags.has("once"),
    lobby: (p) => enterLobby(new Postbox(), p),
  });
}

async function wardenRun(call: Call): Promise<number | undefined> {
  const { o, root, json } = call;
  const ctx = await call.context();
  // The fire warden (warden.ts): one round of what to do next; --apply runs the first safe steps with hs itself.
  const W = await import("../warden.ts");
  const r = await W.round(ctx, { per: one(o, "per") ? Number(one(o, "per")) : undefined, profile: one(o, "profile") });
  if (json) console.log(JSON.stringify(r, null, 2));
  else console.log(W.renderRound(r));
  if (!o.flags.has("apply")) return 0;
  const hs = [...self(join(import.meta.dir, "..", "cli.ts")), "--root", ctx.root];
  let n = 0;
  const { COMMANDS: REGISTRY } = await import("./index.ts");
  for (const s of r.steps.filter((x) => x.auto).slice(0, Number(one(o, "max") ?? 1))) {
    if (!REGISTRY.find(s.argv[0] ?? "")) return console.log(`  stopped: hs has no command ${s.argv[0]}`), 1;
    console.log(`\n▶ hs ${s.argv.join(" ")}`);
    const p = Bun.spawnSync([...hs, ...s.argv], { cwd: ctx.root, stdout: "inherit", stderr: "inherit" });
    n++;
    if (p.exitCode) return console.log(`  stopped: hs ${s.argv[0]} exited ${p.exitCode}`), 1;
  }
  console.log(`\nwarden: ran ${n} step(s)`);
  return 0;
}

async function stewardRun(call: Call): Promise<number | undefined> {
  const { o, action } = call;
  const ctx = await call.context();
  // Haystack's own agent wearing a pal's face (steward.ts): it answers @steward in the rooms by running Haystack's
  // named commands under [steward] grant, and speaks for the household in a daily digest.
  const St = await import("../steward.ts");
  const { Postbox } = await import("../../../../packages/postbox/src/postbox.ts");
  const { mindOf } = await import("../doctor.ts");
  const box = new Postbox();
  if (action === "digest") {
    const { projectHealth, healthLine } = await import("../health.ts");
    const S = await import("../sprint.ts");
    const { items: _, ...h } = await projectHealth(ctx.root, ctx.config);
    const sp = S.currentSprint(ctx.root, ctx.config);
    const facts = await readRegister(ctx.root, ctx.config.register);
    const text = St.digest(box, { health: healthLine(h), sprint: sp ? `${sp.id} · ${S.progress(sp, facts.items).map((p) => `${p.stream} ${p.done}/${p.total}`).join(" · ")}` : undefined });
    console.log(text);
    if (o.flags.has("apply")) {
      box.post({ from: { name: St.STEWARD.name, emoji: St.STEWARD.emoji, kind: "pal" }, board: "room:lounge", body: text });
      const env = (ctx.config as { steward?: { slack_env?: string } }).steward?.slack_env ?? "STEWARD_SLACK_WEBHOOK";
      const slack = await St.toSlack(text, process.env[env]).catch(() => false);
      console.log(`\nposted in the lounge${slack ? " and to Slack" : ` (Slack: set ${env} to a webhook URL)`}`);
    } else console.log("\n(dry run: --apply posts it in the lounge, and to Slack when configured)");
    return 0;
  }
  const hs = self(join(import.meta.dir, "..", "cli.ts"));
  const mind = o.flags.has("no-mind") ? undefined : mindOf(ctx.config);
  const round = async () => {
    const r = await St.steward(ctx, { box, hs, mind });
    for (const a of r.answered) console.log(`${new Date().toISOString().slice(11, 19)} answered ${a.post}: ${a.command ?? "none"}${a.ran ? "" : " (not run)"}`);
  };
  if (o.flags.has("once") || action === "once") return await round(), 0;
  console.log(`🧭 the steward is listening for @steward in the rooms (grants: ${St.grantsOf(ctx.config).join(", ")}) — Ctrl-C to stop`);
  for (;;) {
    await round().catch((e) => console.error(`steward: ${(e as Error).message}`));
    await Bun.sleep(Number(one(o, "every") ?? 10) * 1000);
  }
}

async function evolveRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  // An evolutionary cycle for the brief (evolve.ts): N variants on one item, each in its own lane, scored.
  const E = await import("../evolve.ts");
  if (!action || action === "history") {
    const rows = E.readEvolution(ctx.root);
    if (json) return console.log(JSON.stringify(rows, null, 2)), 0;
    const cycles = [...new Set(rows.map((r) => r.cycle))];
    for (const c of cycles) console.log(`${E.renderEvolution(c, rows.filter((r) => r.cycle === c).sort((a, b) => b.score - a.score))}\n`);
    if (!cycles.length) console.log("no cycles yet: hs evolve ITEM (a judge in .git/haystack/judges/ITEM.test.ts scores them best)");
    return 0;
  }
  const num = (k: string) => (one(o, k) === undefined ? undefined : Number(one(o, k)));
  const parent = one(o, "genes")?.split(",").map((g) => g.trim()).filter(Boolean);
  const r = await E.evolve(ctx, { item: action, n: num("n"), parallel: num("parallel"), profile: one(o, "profile"), timeoutSec: num("timeout"), judgeDir: one(o, "judge-dir"), parent, keepAll: o.flags.has("keep-all") }, {
    emit: (e) => console.error(`${e.kind} ${e.message ?? ""}`),
    cancelled: () => false,
  });
  console.log(json ? JSON.stringify(r, null, 2) : E.renderEvolution(r.cycle, r.ranked));
  return 0;
}

export const AGENTS: Command[] = [
  {
    name: "agents",
    group: "agents",
    mode: "show",
    summary: "the declared agent profiles",
    usage: ["agents                                declared agent profiles"],
    beyond: ["config"],
    run: agentsRun,
  },
  {
    name: "agent",
    group: "agents",
    mode: "dispatch",
    summary: "start an agent profile in a lane, fetch its commits back, gate, receipt",
    usage: ["agent run --lane ID [--profile P] [--goal TEXT]", "                                      start an agent profile in a lane, fetch its commits back, gate, receipt"],
    run: agentRun,
  },
  {
    name: "work",
    group: "agents",
    mode: "dispatch",
    summary: "next item, brief, lane, agent, land; send back on failure, then escalate",
    usage: ["work [ITEM] [--profile P] [--attempts N] [--budget USD]", "                                      next item, brief, lane, agent, land; send back on failure, then escalate"],
    reads: ["items"],
    run: workRun,
  },
  {
    name: "cold",
    group: "agents",
    mode: "dispatch",
    summary: "cold tests: a newcomer agent in a fresh copy, judged by criteria",
    usage: ["cold [run NAME|--all] [report NAME] [--bar 0.8] [--json]", "                                      cold tests: a newcomer agent in a fresh copy, judged by criteria (file, contains,", "                                      hs ARGS, judge: QUESTION); reports in docs/cold; a fifth of hs health", "cold add NAME --prompt P --criteria C... [--fixture PATH] [--profile local] [--about A] [--apply]"],
    beyond: ["cold reports"],
    run: coldRun,
  },
  {
    name: "listen",
    group: "agents",
    mode: "serve",
    summary: "a persistent actor that claims agent jobs from needle serve",
    usage: ["listen [--needle URL] [--once]       persistent actor: claims agent jobs from needle serve"],
    run: listenRun,
  },
  {
    name: "warden",
    group: "agents",
    mode: "dispatch",
    summary: "one round of the fire warden; --apply runs the safe steps",
    usage: ["warden [--per N] [--profile P] [--apply [--max N]] [--json]", "                                      one round of the fire warden: a green base, a running sprint, lanes landed", "                                      in order, a lane per stream from the burnzone; --apply runs the safe steps"],
    reads: ["items", "verify"],
    beyond: ["sprint", "lanes"],
    experimental: true,
    run: wardenRun,
  },
  {
    name: "steward",
    group: "agents",
    mode: "serve",
    summary: "Haystack's agent with a pal's face: answers @steward by running named hs commands",
    usage: ["steward [once] [--every S] [--no-mind]", "                                      Haystack's agent with a pal's face (🧭): answers @steward in the rooms by", "                                      running hs's named commands under [steward] grant (read by default)", "steward digest [--apply]              the day in the household and the meter; --apply posts it (and to Slack)"],
    beyond: ["postbox"],
    experimental: true,
    run: stewardRun,
  },
  {
    name: "evolve",
    group: "agents",
    mode: "dispatch",
    summary: "an evolutionary cycle for the agent brief: variants work one item, scored",
    usage: ["evolve ITEM [--n 10] [--parallel 3] [--profile local] [--timeout S] [--genes a,b] [--keep-all]", "                                      an evolutionary cycle for the agent brief: N variants (genes) work ITEM in", "                                      their own lanes; gates, a hidden judge (.git/haystack/judges/ITEM.test.ts)", "                                      and the diff score them; the next cycle mutates the winner. evolve history"],
    experimental: true,
    run: evolveRun,
  },
];
