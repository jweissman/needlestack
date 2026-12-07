// hs commands, people: where things stand, for a person (NS-295).
// Each is a plain object in the registry (./registry.ts); the bodies moved here from cli.ts unchanged.

import { basename } from "node:path";
import { readRegister } from "../register.ts";
import { one, need } from "./kit.ts";
import type { Call, Command } from "./registry.ts";
import { IDEAS } from "./texts.ts";

async function healthRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { projectHealth, renderHealth } = await import("../health.ts");
  const { items: _, ...h } = await projectHealth(ctx.root, ctx.config);
  const { renderHealthColor } = await import("../health.ts");
  // Each reading is kept (one per revision), so the meter has a trend.
  const { readings, recordReading, series } = await import("../measure.ts");
  if (h.word !== "unknown") recordReading(ctx.root, { kind: "measure", name: "health", at: new Date().toISOString(), revision: ctx.revision, value: h.score, cached: false });
  const trend = series(readings(ctx.root, { kind: "measure", name: "health" }), 16).map((x) => x.value);
  const color = process.stdout.isTTY && !process.env.NO_COLOR;
  console.log(
    json
      ? JSON.stringify({ ...h, trend }, null, 2)
      : color
        ? renderHealthColor(h, basename(ctx.root), { trend, explain: o.flags.has("explain"), width: process.stdout.columns })
        : `${renderHealth(h, basename(ctx.root))}\n\n  defects: defect and friction items by priority · features: delivered, and proven by pins · debt: debt items, slipped ratchets, untriaged notes · cold: newcomer journeys`,
  );
  return 0;
}

async function doctorRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // The health manager (doctor.ts): checks on this Haystack and the project; a question gets an answer from them.
  const { consult, examine, mindOf, renderFindings } = await import("../doctor.ts");
  const { renderHealthColor, renderHealth } = await import("../health.ts");
  const { findings, health } = await examine(ctx);
  const question = o.words.slice(1).join(" ").trim();
  if (json) return console.log(JSON.stringify({ findings, health }, null, 2)), findings.some((f) => f.verdict === "fail") ? 1 : 0;
  const color = !!process.stdout.isTTY && !process.env.NO_COLOR;
  if (!question) console.log(color ? renderHealthColor(health, basename(ctx.root)) : renderHealth(health, basename(ctx.root)));
  console.log(`\n${renderFindings(findings, color)}`);
  if (question) {
    const mind = mindOf(ctx.config);
    try {
      console.log(`\n  🩺 ${(await consult(question, findings, health, mind)).split("\n").join("\n     ")}`);
    } catch (e) {
      console.log(`\n  🩺 I can't think just now (${(e as Error).message}); the findings above are what I know. [doctor] endpoint and model in .haystack choose my mind.`);
    }
  }
  return findings.some((f) => f.verdict === "fail") ? 1 : 0;
}

async function tutorRun(call: Call): Promise<number | undefined> {
  const { json, action } = call;
  const ctx = await call.context();
  const { lessons, renderLessons } = await import("../tutor.ts");
  const ls = await lessons(ctx);
  console.log(json ? JSON.stringify(ls, null, 2) : renderLessons(ls, action === "all"));
  return 0;
}

async function guruRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // The project lead (guru.ts): critical paths for free; --sketch asks a frontier model for a plan over them.
  const { criticalPaths, renderPaths, sketch } = await import("../guru.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const paths = criticalPaths(facts.items, Number(one(o, "limit") ?? 5));
  if (json && !o.flags.has("sketch")) return console.log(JSON.stringify(paths, null, 2)), 0;
  if (!o.flags.has("sketch")) return console.log(renderPaths(paths)), 0;
  const { projectHealth } = await import("../health.ts");
  const { plan } = await import("../plan.ts");
  const { readNominations } = await import("../intake.ts");
  const S = await import("../sprint.ts");
  const { items: _, ...health } = await projectHealth(ctx.root, ctx.config);
  const sp = S.currentSprint(ctx.root, ctx.config);
  const next = plan(facts.items, undefined, readNominations(ctx.root), S.sprintLift(ctx.root, ctx.config)).next.slice(0, 8).map((c) => ({ id: c.item.id, what: c.item.what, for: c.for, reasons: c.reasons }));
  console.log(renderPaths(paths));
  let text: string;
  try {
    text = await sketch({ project: basename(ctx.root), paths, health, sprint: sp && { id: sp.id, progress: S.progress(sp, facts.items) }, next, ask: o.words.slice(1).join(" ") || undefined }, { model: one(o, "model") });
  } catch (e) {
    const m = (e as Error).message;
    console.log(`\nSKETCH  not available: ${/authentication|api key|credentials/i.test(m) ? "no Claude credentials here (ANTHROPIC_API_KEY, or ant auth login)" : m}. The paths above need no model.`);
    return 0;
  }
  console.log(`\nSKETCH  inference by ${one(o, "model") ?? "claude-opus-5-5"}: read it, then file what you agree with\n\n${text}`);
  return 0;
}

async function reconRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { recon } = await import("../recon.ts");
  const r = await recon(ctx.root, one(o, "days") ? Number(one(o, "days")) : undefined);
  if (json) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`${r.files.tracked} tracked files · ${r.tests.files} test files for ${r.tests.source_files} source files (${r.tests.ratio}) · ${r.markers.todo} TODO · ${r.markers.fixme} FIXME`);
    console.log(`areas      ${r.files.by_area.map((a) => `${a.area} ${a.files}${a.tests ? `/${a.tests}t` : ""}`).join(" · ")}`);
    console.log(`hotspots   ${r.hotspots.map((h) => `${h.path} ×${h.commits}`).join(" · ") || "none"}   (last ${r.window_days}d)`);
    console.log(`largest    ${r.largest.map((l) => `${l.path} ${l.lines}`).join(" · ")}`);
    console.log(`authorship ${r.authorship.commits} commits · ${r.authorship.agent} by agents${Object.keys(r.authorship.agents).length ? ` (${Object.entries(r.authorship.agents).map(([a, n]) => `${a} ${n}`).join(", ")})` : ""} · ${r.authorship.human} other`);
  }
  return 0;
}

async function fleetRun(call: Call): Promise<number | undefined> {
  const { o, json, action, name } = call;
  const ctx = await call.context();
  // The repositories you look after, side by side, read-only: health and what is next (fleet.ts).
  const { addToFleet, fleetNext, fleetOf, fleetView, removeFromFleet, renderFleet } = await import("../fleet.ts");
  const focus = one(o, "focus") as import("../health.ts").Facet | undefined;
  if (focus && !["defects", "features", "debt"].includes(focus)) throw new Error("--focus is defects, features or debt");
  if (action === "add") {
    const e = addToFleet(name ?? need(o, "path"), one(o, "name"));
    console.log(`added ${e.name} (${e.path}) to your fleet`);
    return 0;
  }
  if (action === "remove") {
    console.log(removeFromFleet(name ?? need(o, "name")) ? `removed ${name}` : `no ${name} in your fleet`);
    return 0;
  }
  const view = await fleetView(fleetOf(ctx.root, ctx.config), { focus, per: action === "next" ? 10 : 3 });
  if (action === "next") {
    const next = fleetNext(view, Number(one(o, "limit") ?? 10));
    if (json) console.log(JSON.stringify(next, null, 2));
    else for (const n of next) console.log(`${n.project.padEnd(14)} ${n.id.padEnd(8)} ${n.pri.padEnd(3)} ${(n.facet ?? "-").padEnd(8)} ${n.for.padEnd(5)} ${n.what.slice(0, 80)}`);
    return 0;
  }
  console.log(json ? JSON.stringify(view, null, 2) : renderFleet(view, { focus }));
  return 0;
}

async function handoffsRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { readNotes } = await import("../notes.ts");
  const { frictionReport, renderFriction } = await import("../friction.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const report = frictionReport(await readNotes(ctx.root, ctx.config.register ?? {}), Object.fromEntries(facts.items.map((i) => [i.id, i.kind])));
  if (o.flags.has("count")) console.log(report.handoffs.length);
  else console.log(json ? JSON.stringify(report, null, 2) : renderFriction(report));
  return 0;
}

async function ideasRun(call: Call): Promise<number | undefined> {
  console.log(IDEAS);
  return 0;
}

export const PEOPLE: Command[] = [
  {
    name: "health",
    group: "people",
    mode: "show",
    summary: "the meter: defects, features, debt and newcomers, from the register, pins, ratchets, notes",
    usage: ["health [--json]                       the meter: defects, features and debt, from the register, pins, ratchets, notes"],
    reads: ["items", "atlas", "pins"],
    beyond: ["notes", "cold reports", "readings"],
    run: healthRun,
  },
  {
    name: "doctor",
    group: "people",
    mode: "check",
    summary: "checks on this hs and the project; a question is answered from them by a local model",
    usage: ["doctor [QUESTION] [--json]            the health manager: checks on this hs and the project (exit 1 on a failure);", "                                      a question is answered from the findings by a local model ([doctor] endpoint)"],
    reads: ["items"],
    beyond: ["health", "environment"],
    run: doctorRun,
  },
  {
    name: "tutor",
    group: "people",
    mode: "show",
    summary: "which widgets this repository uses, and the next to adopt",
    usage: ["tutor [all] [--json]                  which widgets this repository uses, and the next to adopt, with a snippet"],
    beyond: ["config"],
    run: tutorRun,
  },
  {
    name: "guru",
    group: "people",
    mode: "show",
    summary: "critical paths through the register (--sketch asks a frontier model: experimental)",
    usage: ["guru [--sketch [QUESTION]] [--model M] [--json]", "                                      critical paths through the register; --sketch: a frontier model's plan (inference)"],
    reads: ["items"],
    run: guruRun,
  },
  {
    name: "recon",
    group: "people",
    mode: "show",
    summary: "a repository portrait: areas, tests, hotspots, largest, authorship",
    usage: ["recon [--days N] [--json]             repository portrait: areas, tests, hotspots, largest, authorship"],
    beyond: ["git history", "files"],
    run: reconRun,
  },
  {
    name: "fleet",
    group: "people",
    mode: "write",
    summary: "several repositories side by side: health and next work",
    usage: ["fleet [--focus F] [--json]            several repositories side by side, read-only: health and next work", "fleet next [--focus defects|features|debt] [--limit N] [--json]", "                                      the next work across the fleet, best first", "fleet add PATH [--name N] | fleet remove NAME", "                                      your own list (~/.haystack/fleet.toml); [fleet] projects in .haystack too"],
    beyond: ["other repositories"],
    run: fleetRun,
  },
  {
    name: "handoffs",
    group: "people",
    mode: "show",
    summary: "times a person stepped in on an agent's work, per agent and task kind",
    usage: ["handoffs [--json|--count]             times a person stepped in on an agent's work, per agent and task kind", "                                      (from notes \"Handoff (AGENT, ITEM): …\"), apart from agent friction"],
    reads: ["items"],
    beyond: ["notes"],
    run: handoffsRun,
  },
  {
    name: "ideas",
    aliases: ["concepts"],
    group: "people",
    mode: "show",
    summary: "the ideas: register, pin, ratchet, boundary, measure, gate, task",
    usage: ["ideas"],
    context: false,
    run: ideasRun,
  },
];
