// hs cold (NS-295: one file per command, NS-382: the directory is the registry).

import { join } from "node:path";
import { one, need } from "../../../../haystack/src/commands/kit.ts";
import type { Call, Command } from "../../../../haystack/src/commands/registry.ts";

async function coldRun(call: Call): Promise<number | undefined> {
  const { o, json, action, name } = call;
  const ctx = await call.context();
  // Cold tests (cold.ts): a newcomer agent in a fresh copy, judged against criteria; reports in docs/cold.
  const C = await import("../../../../haystack/src/cold.ts");
  const R = await import("../cold.ts");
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
    const { mindOf } = await import("../../../../haystack/src/doctor.ts");
    for (const r of pick) {
      console.error(`🧊 ${r.name}: a newcomer (${r.profile ?? "local"}) in a fresh copy of ${r.fixture ?? "this repository"}…`);
      const { report, path } = await R.runCold(ctx, r, { mind: mindOf(ctx.config) });
      if (json) console.log(JSON.stringify(report, null, 2));
      else {
        const judged = R.judgedScore(report);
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

export const command: Command = {
  name: "cold",
  group: "agents",
  order: 40,
  mode: "dispatch",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["all"],
  hidden: true, // frozen (docs/decisions/2026-12-09-haystack-alone.md)
  summary: "cold tests: a newcomer agent in a fresh copy, judged by criteria",
  usage: ["cold [run NAME|--all] [report NAME] [--bar 0.8] [--json]", "                                      cold tests: a newcomer agent in a fresh copy, judged by criteria (file, contains,", "                                      hs ARGS, judge: QUESTION); reports in docs/cold; a fifth of hs health", "cold add NAME --prompt P --criteria C... [--fixture PATH] [--profile local] [--about A] [--apply]"],
  beyond: ["cold reports"],
  run: coldRun,
};
