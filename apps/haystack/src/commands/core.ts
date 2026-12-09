// hs commands, core: the evidence: register, atlas, pins, ratchets, measures, gates, boundaries, CI (NS-295).
// Each is a plain object in the registry (./registry.ts); the bodies moved here from cli.ts unchanged.

import { join } from "node:path";
import { tightenRatchets } from "../execute.ts";
import { readRegister } from "../register.ts";
import { one, runCapability, patchFile, register, check } from "./kit.ts";
import type { Call, Command } from "./registry.ts";

/** The intrinsic gate is a capability like any other; it is a command so that it has a page. */
async function verifyRun(call: Call): Promise<number | undefined> {
  return runCapability(await call.context(), "verify", call.o, call.o.words.slice(1));
}

async function initRun(call: Call): Promise<number | undefined> {
  const { init } = await import("../init.ts");
  return init(call.root, call.o.flags.has("apply"), call.o.values.get("register") ?? []);
}

async function statsRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { stats, render } = await import("../stats.ts");
  const { projectHealth, healthLine } = await import("../health.ts");
  const s = await stats(ctx, { windowDays: one(o, "days") ? Number(one(o, "days")) : undefined });
  const { phase } = await import("../phase.ts");
  const { items: _, ...health } = await phase("reading health: pins, notes, cold reports", () => projectHealth(ctx.root, ctx.config));
  if (json) console.log(JSON.stringify({ ...s, health }, null, 2));
  else {
    const lines = render(s).split("\n");
    // The meter goes under the title: the first thing to know is how the project is.
    lines.splice(1, 0, `  health     ${healthLine(health)} — hs health`);
    // And the sprint, if one runs: how far each stream has got.
    const S = await import("../sprint.ts");
    const sp = S.currentSprint(ctx.root, ctx.config);
    if (sp) {
      const facts = await readRegister(ctx.root, ctx.config.register);
      const prog = S.progress(sp, facts.items);
      lines.splice(2, 0, `  sprint     ${sp.id} to ${sp.end} · ${prog.map((p) => `${p.stream} ${p.done}/${p.total}`).join(" · ")} — hs sprint`);
    }
    console.log(lines.join("\n"));
  }
  return 0;
}

async function registerRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  if (call.action === "merge") {
    // The git merge driver (NS-95): plumbing, no repository needed, and it writes its answer to OURS.
    const [, , base, ours, theirs] = o.words;
    if (!base || !ours || !theirs) throw new Error("hs register merge BASE OURS THEIRS (git passes %O %A %B)");
    return (await import("../register-merge.ts")).registerMerge(base, ours, theirs);
  }
  const ctx = await call.context();
  return register(ctx, o);
}

async function lintRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { renderLint } = await import("../lint.ts");
  const { lintFacts } = await import("../execute.ts");
  const r = await lintFacts(ctx);
  console.log(json ? JSON.stringify(r, null, 2) : renderLint(r));
  return r.errors.length || (o.flags.has("strict") && r.warnings.length) ? 1 : 0;
}

async function atlasRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const { atlasView, renderAtlas } = await import("../atlas.ts");
  const { readAtlas } = await import("../facts.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  // Read-only: the accepted provider results, their capabilities and pins, and a word when they are stale (NS-317).
  const read = await readAtlas(ctx.root, ctx.config, facts.items);
  const view = { ...atlasView(read.atlas, facts.items, ctx.config.atlas?.aliases), ...(read.stale ? { stale: read.stale } : {}) };
  console.log(json ? JSON.stringify(view, null, 2) : renderAtlas(view, { items: o.flags.has("items"), open: o.flags.has("open"), depth: one(o, "depth") ? Number(one(o, "depth")) : undefined }));
  return 0;
}

async function pinsRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  const ctx = await call.context();
  if (o.flags.has("run")) o.values.set("input", [...(o.values.get("input") ?? []), "run=true"]);
  return runCapability(ctx, "pins", o);
}

async function pinlikeRun(call: Call): Promise<number | undefined> {
  const { o, subject, action, name } = call;
  const ctx = await call.context();
  const kind = subject === "metric" ? "measure" : (subject as "pin" | "ratchet");
  if (action === "add" && name) return check(ctx, kind, name, o, "define");
  if (!action) return undefined;
  const verb = one(o, "command") ? "define" : o.flags.has("update") ? "tighten" : o.flags.has("run") ? "run" : "show";
  return check(ctx, kind, action, o, verb);
}

async function ratchetsRun(call: Call): Promise<number | undefined> {
  const { o } = call;
  const ctx = await call.context();
  if (o.flags.has("update")) {
    const changed = await tightenRatchets(ctx);
    console.log(changed.length ? changed.join("\n") : "no baseline improved");
    return 0;
  }
  return runCapability(ctx, "ratchets", o);
}

async function measureRun(call: Call): Promise<number | undefined> {
  const { o, json, action, name } = call;
  const ctx = await call.context();
  if (action === "add" && name) return check(ctx, "measure", name, o, "define");
  if (action) {
    const { sectionOf } = await import("../checks.ts");
    return check(ctx, sectionOf(ctx.config, action) ?? "measure", action, o, one(o, "command") ? "define" : "run");
  }
  if (json) return runCapability(ctx, "measure", o);
  const { checkPins, measureRatchets, takeMeasures } = await import("../execute.ts");
  const { readings, series, sparkline } = await import("../measure.ts");
  const trend = (kind: "ratchet" | "measure", name: string) => {
    const s = series(readings(ctx.root, { kind, name }));
    return s.length > 1 ? `${sparkline(s.map((x) => x.value))} over ${s.length} revisions` : "";
  };
  const tag = (hit?: boolean) => (hit ? " (cached)" : "");
  const pins = await checkPins(ctx);
  for (const p of pins) console.log(`${p.holds ? "✓" : "✗"} pin      ${p.name.padEnd(16)} ${p.holds ? "holds" : "does not hold"}${tag(p.cached)}`);
  const ratchets = await measureRatchets(ctx);
  for (const r of ratchets)
    console.log(`${r.status === "regressed" || r.status === "error" ? "✗" : "✓"} ratchet  ${r.name.padEnd(16)} ${String(r.reading ?? "?").padStart(6)} ${r.compare.includes("non-decreasing") || r.compare.includes("nondecreasing") ? "≥" : "≤"} ${String(r.baseline ?? "—").padEnd(6)} ${r.status.padEnd(11)} ${r.existence ? "existence " : ""}${trend("ratchet", r.name)}${tag(r.cached)}`);
  const measures = await takeMeasures(ctx);
  for (const m of measures) {
    const delta = m.value !== undefined && m.previous !== undefined && m.value !== m.previous ? ` (${m.value > m.previous ? "+" : ""}${+(m.value - m.previous).toFixed(3)})` : "";
    console.log(`· measure  ${m.name.padEnd(16)} ${String(m.value ?? "?").padStart(6)} ${(m.unit ?? "").padEnd(8)}${delta.padEnd(10)} ${m.error ?? trend("measure", m.name)}${tag(m.cached)}`);
  }
  if (!pins.length && !ratchets.length && !measures.length) console.log("no pins, ratchets or measures; add one with `hs measure add NAME --command ...`");
  const bad = !pins.every((p) => p.holds) || ratchets.some((r) => r.status === "regressed" || r.status === "error");
  return bad ? 1 : 0;
}

async function trendRun(call: Call): Promise<number | undefined> {
  const { json, action } = call;
  const ctx = await call.context();
  if (!action) return undefined;
  const { readings, series, sparkline } = await import("../measure.ts");
  const s = series(readings(ctx.root, { name: action }).filter((r) => r.kind !== "pin"), 30);
  if (!s.length) {
    console.log(`no readings for ${action} yet — run hs measure`);
    return 0;
  }
  if (json) console.log(JSON.stringify(s, null, 2));
  else {
    console.log(`${action}  ${sparkline(s.map((x) => x.value))}  min ${Math.min(...s.map((x) => x.value))} · max ${Math.max(...s.map((x) => x.value))} · now ${s.at(-1)!.value}`);
    for (const x of s.slice(-10)) console.log(`  ${x.revision.padEnd(16)} ${String(x.value).padStart(8)}  ${x.at.slice(0, 16).replace("T", " ")}`);
  }
  return 0;
}

async function validateRun(call: Call): Promise<number | undefined> {
  const { json, action } = call;
  const ctx = await call.context();
  // Dynamic truth (the gists): run the proofs one item, capability or aspect claims, and record the results,
  // which the next quasi-static hs verify reads back. hs validate NS-12 · hs validate pins · hs validate I · all.
  if (!action) throw new Error("hs validate ITEM|CAPABILITY|ASPECT|all");
  const { pinsFor, runAtlasPins } = await import("../pins.ts");
  const facts = await readRegister(ctx.root, ctx.config.register);
  const atlas = (await (await import("../facts.ts")).readAtlas(ctx.root, ctx.config, facts.items)).atlas;
  const only = pinsFor(atlas, action, facts.items);
  if (typeof only === "string") throw new Error(only);
  const results = await runAtlasPins(ctx.root, atlas, ctx.revision, only, (ctx.config as { pins?: { quarantine?: string } }).pins?.quarantine);
  if (json) console.log(JSON.stringify(results, null, 2));
  else {
    if (!results.length) console.log(`no pins claim anything about ${action}: write one under its capability in the atlas`);
    for (const r of results) console.log(`${r.holds ? "✓" : "✗"} ${r.name}${r.holds ? "" : `  ${r.detail.join("; ")}`}`);
    if (results.length) console.log(`\n${results.filter((r) => r.holds).length} of ${results.length} claim(s) about ${action} hold · recorded for hs verify`);
  }
  return results.every((r) => r.holds) ? 0 : 1;
}

async function gateRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  const name = o.words[1];
  if (name) return runCapability(ctx, "gate", { ...o, values: new Map([...o.values, ["input", [`name=${name}`]]]) });
  const { gates } = await import("../gate.ts");
  const all = gates(ctx.config);
  if (o.flags.has("json")) console.log(JSON.stringify(all, null, 2));
  else for (const [n, g] of Object.entries(all)) console.log(`${n.padEnd(12)} ${g.requires.join(", ")}${g.description ? ` · ${g.description}` : ""}`);
  return 0;
}

async function boundariesRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  // The architecture as a check (boundaries.ts): which imports cross a line, and which files knot together.
  const { checkBoundary, renderBoundary, updateBaseline } = await import("../boundaries.ts");
  const all = Object.entries(ctx.config.boundary ?? {}).filter(([n]) => !action || n === action);
  if (!all.length) {
    console.log(action ? `no boundary ${action} (.haystack [boundary.${action}])` : "no boundaries declared: add [boundary.NAME] modules = {…} allow = {…} to .haystack (docs/ontology.md#boundaries)");
    return action ? 2 : 0;
  }
  let code = 0;
  const results = [];
  for (const [n, b] of all) {
    const r = await checkBoundary(ctx.root, n, b);
    if (o.flags.has("update") || o.flags.has("adopt")) {
      const next = updateBaseline(ctx.root, b, r, o.flags.has("adopt"));
      console.error(`${n}: baseline now ${next.violations.length} known violation(s), knot ${next.knot} → ${b.baseline}`);
    }
    if (r.status === "regressed" && !o.flags.has("adopt")) code = 1;
    results.push(r);
    if (!json) console.log(renderBoundary(r, { all: o.flags.has("all") }));
  }
  if (json) console.log(JSON.stringify(results, null, 2));
  return code;
}

async function ciRun(call: Call): Promise<number | undefined> {
  const { o, root, json, name } = call;
  const ctx = await call.context();
  const ci = await import("../ci.ts");
  if (o.flags.has("workflow")) {
    const hs = (await Bun.file(`${root}/bin/hs`).exists()) ? "bun bin/hs" : "bunx hs";
    if (!o.flags.has("apply")) {
      console.log(`${ci.workflow(hs, (await import("../version.ts")).pinnable())}\n# dry run: re-run with --apply to write .github/workflows/haystack.yml`);
      return 0;
    }
    return patchFile(root,".github/workflows/haystack.yml", ci.workflow(hs, (await import("../version.ts")).pinnable()), "wrote .github/workflows/haystack.yml", o.flags.has("apply"));
  }
  const { readAtlas } = await import("../facts.ts");
  const { checkAtlasPins } = await import("../pins.ts");
  const { measureRatchets } = await import("../execute.ts");
  const { asPins } = await import("../providers.ts");
  const base = ci.mergeBase(root, one(o, "base") ?? process.env.HAYSTACK_CI_BASE ?? "origin/main");
  const changed = ci.changedFiles(root, base);
  const items = (await readRegister(root, ctx.config.register)).items;
  // Provided pins count too (NS-317, once NS-311): touched by the proof locations their manifests name.
  const read = await readAtlas(root, ctx.config, items);
  const atlas = read.atlas;
  const atlasChanged = !!ctx.config.atlas?.source && changed.includes(ctx.config.atlas.source);
  const report = {
    base,
    changed,
    pins: ci.touchedPins(atlas, [...(await checkAtlasPins(root, atlas)), ...asPins(read.providers)], changed, atlasChanged),
    ratchets: await measureRatchets(ctx),
    items: ci.registerChanges(ci.registerAt(root, ctx.config.register ?? {}, base), items, ci.commitMessages(root, base)),
    unclaimed: (await (await import("../assess.ts")).gather(ctx, { base })).unclaimed,
  };
  console.log(json ? JSON.stringify(report, null, 2) : ci.renderComment(report));
  return ci.failed(report) ? 1 : 0;
}

async function baselinesRun(call: Call): Promise<number | undefined> {
  const { json } = call;
  const ctx = await call.context();
  // Held numbers the repository already checks in (the gists: every JSON baseline, ratchet and census file is
  // bronze evidence), read whether or not hs gates on them; each says whether a [ratchet.*] names it.
  const { discover } = await import("../init.ts");
  const d = await discover(ctx.root);
  const named = new Set([...Object.values(ctx.config.ratchet ?? {}), ...Object.values(ctx.config.boundary ?? {})].map((r) => r.baseline).filter(Boolean));
  const numbers = (v: unknown, at = ""): [string, number][] =>
    typeof v === "number" ? [[at || "value", v]] : v && typeof v === "object" ? Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => numbers(x, at ? `${at}.${k}` : k)) : [];
  const rows = [];
  for (const path of d.baselines) {
    let held: [string, number][] = [];
    let valid = true;
    try {
      held = numbers(await Bun.file(join(ctx.root, path)).json());
    } catch {
      valid = false;
    }
    rows.push({ path, valid, gated: named.has(path), held });
  }
  if (json) return console.log(JSON.stringify(rows, null, 2)), 0;
  if (!rows.length) return console.log("no baseline, ratchet or census files found (**/*{baseline,ratchet,census}*.json)"), 0;
  for (const r of rows)
    console.log(`${r.valid ? (r.gated ? "✓" : "·") : "✗"} ${r.path}${r.valid ? `  ${r.held.slice(0, 4).map(([k, v]) => `${k} ${v}`).join(" · ")}${r.held.length > 4 ? ` · +${r.held.length - 4} more` : ""}` : "  not valid JSON"}${r.gated ? "  (a ratchet gates it)" : ""}`);
  console.log("\n✓ gated by a [ratchet.*] · held but not gated: hs ratchet add NAME --command CMD --apply adopts one");
  return rows.every((r) => r.valid) ? 0 : 1;
}

async function assessRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // NS-321: four questions about a change, in plain words; --run runs only the proofs that matter.
  const { gather, renderAssessment } = await import("../assess.ts");
  const a = await gather(ctx, { base: one(o, "base"), run: o.flags.has("run") });
  console.log(json ? JSON.stringify(a, null, 2) : renderAssessment(a));
  return a.affected.some((x) => x.state === "failed") ? 1 : 0;
}

async function providerRun(call: Call): Promise<number | undefined> {
  const { o, json, action, root } = call;
  if (action !== "check") return undefined;
  // NS-351: a provider is checked by its command, or by its name in .haystack.
  let command = one(o, "command");
  const name = one(o, "name");
  if (!command && name) {
    const ctx = await call.context();
    command = ctx.config.provider?.[name]?.command;
    if (!command) return console.error(`hs: no [provider.${name}] with a command in .haystack`), 2;
  }
  if (!command) return undefined;
  const { checkProvider, renderCheck } = await import("../providercheck.ts");
  const r = await checkProvider(root, command, { timeout: one(o, "timeout") ? Number(one(o, "timeout")) : undefined, worktree: !o.flags.has("no-worktree"), name });
  console.log(json ? JSON.stringify(r, null, 2) : renderCheck(r));
  return r.outcome === "holds" ? 0 : 1;
}

async function adoptRun(call: Call): Promise<number | undefined> {
  const { o, json, action, root } = call;
  const A = await import("../adopt.ts");
  if (action === "provider") {
    // NS-353: every file adoption would write, and why; --apply writes only those.
    const inputs = one(o, "inputs")?.split(/\s+/).filter(Boolean);
    const plan = A.planAdoption(root, { command: one(o, "command"), name: one(o, "name"), oracle: one(o, "oracle"), inputs });
    if (o.flags.has("apply")) {
      const written = A.applyAdoption(root, plan);
      if (json) return console.log(JSON.stringify({ ...plan, written }, null, 2)), 0;
      console.log(A.renderPlan({ ...plan, files: plan.files.filter((f) => written.includes(f.path) || f.action === "keep") }, true));
      return 0;
    }
    console.log(json ? JSON.stringify(plan, null, 2) : A.renderPlan(plan));
    return 0;
  }
  const ctx = await call.context();
  if (action === "parity") {
    // NS-354: the native gate and hs verify over the same mutations, in a throwaway worktree.
    const r = await A.adoptParity(ctx.root, ctx.config);
    console.log(json ? JSON.stringify(r, null, 2) : A.renderParity(r));
    return r.disagreements ? 1 : 0;
  }
  if (action === "promote") {
    // NS-357: refused until readiness holds; never touches a census.
    const sh = await import("../shadow.ts");
    const days = one(o, "days") ? Number(one(o, "days")) : 14;
    const trunk = Bun.spawnSync(["git", "rev-list", "--first-parent", `--since=${days} days ago`, "HEAD"], { cwd: ctx.root, stdout: "pipe", stderr: "ignore" }).stdout.toString().trim().split("\n").filter(Boolean);
    const r = sh.gateReadiness(sh.shadowObservations(ctx.root), A.parityRuns(ctx.root), { days, need: ctx.config.adopt?.revisions ?? 5, trunk, explained: ctx.config.adopt?.explained });
    const p = A.planPromotion(ctx.root, r, { keepOracle: o.flags.has("keep-oracle") });
    if (p.ready && o.flags.has("apply")) A.applyAdoption(ctx.root, p);
    console.log(json ? JSON.stringify(p, null, 2) : A.renderPromotion(p, p.ready && o.flags.has("apply")));
    return p.ready ? 0 : 1;
  }
  return undefined;
}

async function shadowRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  // NS-323: observe without changing anything; the report proposes the smallest first gate.
  const sh = await import("../shadow.ts");
  if (action === "report" && o.flags.has("gate-readiness")) {
    // NS-356: whether the adoption evidence is enough to promote hs verify; a disposition, not a score.
    const { parityRuns } = await import("../adopt.ts");
    const days = one(o, "days") ? Number(one(o, "days")) : 14;
    const trunk = Bun.spawnSync(["git", "rev-list", "--first-parent", `--since=${days} days ago`, "HEAD"], { cwd: ctx.root, stdout: "pipe", stderr: "ignore" }).stdout.toString().trim().split("\n").filter(Boolean);
    const r = sh.gateReadiness(sh.shadowObservations(ctx.root), parityRuns(ctx.root), { days, need: one(o, "need") ? Number(one(o, "need")) : (ctx.config.adopt?.revisions ?? 5), trunk, explained: ctx.config.adopt?.explained });
    console.log(json ? JSON.stringify(r, null, 2) : sh.renderReadiness(r));
    return r.blockers.length ? 1 : 0;
  }
  if (action === "report") {
    const r = sh.shadowReport(sh.shadowObservations(ctx.root), new Date(), one(o, "days") ? Number(one(o, "days")) : 7);
    if (o.flags.has("apply")) {
      if (!r.observations) return console.log(sh.renderShadow(r)), 1;
      const { discover, propose } = await import("../init.ts");
      const next = sh.proposedConfig(propose(await discover(ctx.root)), r.gate);
      if (await Bun.file(`${ctx.root}/.haystack`).exists()) return console.log("a .haystack is already here: hs shadow report --json shows the proposed gate to merge by hand"), 1;
      return patchFile(ctx.root, ".haystack", next, `wrote .haystack with the first gate: ${r.gate.requires.join(" + ") || "nothing yet"}`, true);
    }
    console.log(json ? JSON.stringify(r, null, 2) : sh.renderShadow(r));
    return 0;
  }
  const configured = await Bun.file(`${ctx.root}/.haystack`).exists();
  const obs = await sh.observe(ctx, { run: o.flags.has("run"), configured });
  if (o.flags.has("adoption")) obs.adoption = await sh.observeAdoption(ctx);
  sh.recordShadow(ctx.root, obs);
  if (json) return console.log(JSON.stringify(obs, null, 2)), 0;
  if (obs.adoption) {
    const a = obs.adoption;
    console.log(`adoption at ${obs.revision.slice(0, 7)}: hs ${a.hs.fails ? `fails (${a.hs.families.join(", ")})` : "passes"}${a.oracle ? `, native ${a.oracle.fails ? "fails" : "passes"}${a.oracle.fails !== a.hs.fails ? " — they disagree" : ""}` : ""}; provider ${a.provider.holds ? "holds" : `fails ${a.provider.failed.join(", ")}`}${a.accepted ? "; snapshot accepted" : ""}`);
  }
  console.log(`observed ${obs.revision}: ${obs.findings.length} finding${obs.findings.length === 1 ? "" : "s"}, ${obs.unread.length} unread${obs.checks.length ? `, ${obs.checks.map((c) => `${c.name} ${c.passed ? "✓" : "✗"} ${c.seconds}s`).join(", ")}` : ""}`);
  console.log(`kept in ${sh.shadowPath(ctx.root)}; nothing in this repository changed. hs shadow report says what the window shows.`);
  return 0;
}

async function upkeepRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // NS-306: the maintenance Haystack itself costs, from history already there.
  const U = await import("../upkeep.ts");
  const u = U.upkeep(ctx.root, ctx.config, one(o, "days") ? Number(one(o, "days")) : 90);
  const n = one(o, "number"); // one reading, for a [measure.*]
  const numbers: Record<string, number> = { "haystack-only": u.haystackOnly.share, "pin-churn": u.pinChurn.count, "false-failures": u.gate.falseFailures };
  if (n && !(n in numbers)) throw new Error(`--number is ${Object.keys(numbers).join(", ")}`);
  console.log(n ? numbers[n] : json ? JSON.stringify(u, null, 2) : U.renderUpkeep(u));
  return 0;
}

async function offboardRun(call: Call): Promise<number | undefined> {
  const { o, json } = call;
  const ctx = await call.context();
  // NS-306: leaving is a command too. Only the working tree changes; committing is the person's.
  const U = await import("../upkeep.ts");
  const plan = U.offboardPlan(ctx.root, ctx.config);
  const apply = o.flags.has("apply");
  if (apply) U.offboard(ctx.root, plan);
  console.log(json ? JSON.stringify(plan, null, 2) : U.renderOffboard(plan, apply));
  return 0;
}

export const CORE: Command[] = [
  {
    name: "verify",
    group: "core",
    mode: "check",
    summary: "the cheap first gate: register, pins, ratchets, boundaries (CI runs it first, with --pure)",
    usage: ["verify [--pure] [--json]"],
    reads: ["verify"],
    run: verifyRun,
  },
  {
    name: "stats",
    group: "core",
    mode: "show",
    summary: "where things stand: open work, flow, plan, blockers, the last gates",
    usage: ["stats [--days N] [--json]             what is happening: register, flow, plan, blockers, gates (reads only: never runs a gate;", "                                      a slow step says so on stderr, HS_PHASES=all shows every step)"],
    reads: ["summary", "items", "sprint"],
    beyond: ["history", "receipts", "health"],
    run: statsRun,
  },
  {
    name: "register",
    group: "core",
    mode: "plan",
    summary: "the register: list, show one, add or set (dry run unless --apply)",
    usage: ["register [--state S] [--kind K] [--pri P] [--capability C] [--json]", "register show ID [--json]", "register add --id ID --what TEXT [--kind K] [--pri P] [--capability C] [--section S]", "             [--initiative I] [--needs \"A B\"] [--owner agent|human] [--apply]", "register set ID [--state S [--reason WHY]] [--duplicate-of ID] [--pri P] [--capability C] [--owner O] [--what TEXT] [--apply]", "register merge BASE OURS THEIRS       git merge driver: merge a register by row id into OURS; exit 1 on a row both sides changed (docs/haystack/register.md)"],
    reads: ["items", "item"],
    beyond: ["register writes"],
    run: registerRun,
  },
  {
    name: "lint",
    group: "core",
    mode: "check",
    summary: "can every downstream tool read the register and atlas?",
    usage: ["lint [--strict] [--json]              can every downstream tool read the register and atlas?"],
    reads: ["items", "atlas"],
    beyond: ["lint"],
    run: lintRun,
  },
  {
    name: "atlas",
    group: "core",
    mode: "show",
    summary: "the feature map with the register rolled up onto it",
    usage: ["atlas [--items] [--open] [--depth N] [--json]", "                                      the feature map with the register rolled up onto it"],
    reads: ["atlas", "items"],
    run: atlasRun,
  },
  {
    name: "pins",
    group: "core",
    mode: "check",
    summary: "the atlas pins: whether each claim's proof holds (--run runs them)",
    usage: ["pins [--run] [--json]"],
    reads: ["pins"],
    beyond: ["proof runs"],
    run: pinsRun,
  },
  {
    name: "pin",
    group: "core",
    mode: "plan",
    summary: "one pin: its definition and last reading; add, run",
    usage: ["pin NAME [--json]", "pin NAME --run", "pin add NAME --command C [--description D] [--inputs \"glob,glob\"] [--apply]"],
    reads: ["config", "readings"],
    beyond: ["check runs"],
    run: pinlikeRun,
  },
  {
    name: "ratchets",
    group: "core",
    mode: "check",
    summary: "numbers that may only get better; --update tightens improved baselines",
    usage: ["ratchets [--update] [--json]"],
    reads: ["verify", "readings"],
    beyond: ["baseline writes"],
    run: ratchetsRun,
  },
  {
    name: "ratchet",
    group: "core",
    mode: "plan",
    summary: "one ratchet: its definition, baseline and last reading; add, run, --update",
    usage: ["ratchet NAME [--json]", "ratchet NAME --run", "ratchet NAME --update", "ratchet add NAME --command C [--compare nonincreasing|nondecreasing] [--apply]"],
    reads: ["config", "readings"],
    beyond: ["check runs"],
    run: pinlikeRun,
  },
  {
    name: "measure",
    group: "core",
    mode: "run",
    summary: "pins, ratchets and measures with trends (cached by inputs)",
    usage: ["measure [--fresh] [--json]", "measure NAME", "measure add NAME --command C [--unit U] [--apply]"],
    reads: ["pins", "readings"],
    beyond: ["check runs"],
    run: measureRun,
  },
  {
    name: "metric",
    group: "core",
    mode: "plan",
    summary: "the old name for measure NAME: [metric.NAME] and metric add still work",
    usage: ["metric NAME ...", "metric add NAME --command C [--apply]"],
    reads: ["config", "readings"],
    hidden: true,
    run: pinlikeRun,
  },
  {
    name: "trend",
    group: "core",
    mode: "show",
    summary: "one ratchet's or measure's readings by revision",
    usage: ["trend NAME                            one ratchet's or measure's readings by revision"],
    reads: ["readings"],
    run: trendRun,
  },
  {
    name: "validate",
    group: "core",
    mode: "check",
    summary: "run the proofs the pins about an item, capability or aspect claim, and record them",
    usage: ["validate ITEM|CAPABILITY|ASPECT|all [--json]", "                                      run the proofs those pins claim (dynamic truth) and record the results,", "                                      which the next hs verify reads; a quarantined spec's proofs do not hold"],
    reads: ["pins"],
    beyond: ["proof runs"],
    run: validateRun,
  },
  {
    name: "gate",
    group: "core",
    mode: "check",
    summary: "list the gates, or run one (verify is the default gate)",
    usage: ["gate [NAME] [--json]                  list the gates, or run [gate.NAME] (verify is the default gate)"],
    reads: ["verify", "config"],
    run: gateRun,
  },
  {
    name: "boundaries",
    aliases: ["boundary"],
    group: "core",
    mode: "check",
    summary: "module boundaries: imports crossing a line, cycles, the largest knot",
    usage: ["boundaries [NAME] [--all] [--update|--adopt] [--json]", "                                      module boundaries: imports crossing a line, module cycles, the largest knot", "                                      of files; a ratchet over the set of violations (--adopt writes the first baseline)"],
    beyond: ["import graph"],
    run: boundariesRun,
  },
  {
    name: "ci",
    group: "core",
    mode: "check",
    summary: "the pull request comment: touched pins, ratchet deltas, items since a base",
    usage: ["ci [--base REF] [--json]              PR comment: touched pins, ratchet deltas, register items since REF", "ci --workflow [--apply]               a GitHub Action that gates on verify and posts that comment"],
    reads: ["atlas", "items", "pins", "readings"],
    beyond: ["git diff"],
    run: ciRun,
  },
  {
    name: "baselines",
    group: "core",
    mode: "show",
    summary: "held numbers already checked in, and whether a ratchet gates each",
    usage: ["baselines [--json]                    held numbers already checked in (JSON baseline, ratchet and census files),", "                                      whether a ratchet gates each; not valid JSON exits 1"],
    beyond: ["files"],
    run: baselinesRun,
  },
  {
    name: "assess",
    group: "core",
    mode: "check",
    summary: "what this change may affect, what proves it, what ran, what nothing covers",
    usage: ["assess [--base REF] [--run] [--json]  what this change may affect, what proves it, what ran here, what nothing covers"],
    reads: ["atlas", "pins"],
    beyond: ["git diff", "receipts"],
    run: assessRun,
  },
  {
    name: "init",
    group: "core",
    mode: "plan",
    summary: "what hs found here: one register, your tasks, CI (--apply keeps it)",
    usage: ["init [--apply] [--register PATH]"],
    beyond: ["files"],
    context: false,
    run: initRun,
  },
  {
    name: "adopt",
    group: "core",
    mode: "plan",
    summary: "adopt a repository's own control plane through a provider: the plan, parity with its gate, and promotion",
    usage: [
      "adopt provider --command CMD [--oracle CMD] [--name N] [--inputs \"GLOB …\"] [--apply] [--json]",
      "                                      the files a provider-backed gate needs, and why; --apply writes only those",
      "adopt parity [--json]                 hs verify and the native gate over the same mutations, in a throwaway worktree",
      "adopt promote [--keep-oracle] [--apply]   once readiness holds, the change that makes hs verify the first gate",
    ],
    beyond: ["check runs", "git worktree", "files"],
    run: adoptRun,
  },
  {
    name: "provider",
    group: "core",
    mode: "check",
    summary: "check a provider before adopting it: its manifest, its process, two runs alike, a linked worktree; keeps nothing",
    usage: [
      "provider check --command CMD | --name NAME [--timeout S] [--no-worktree] [--json]",
      "                                      run a provider as hs will and say everything wrong with it; accepts nothing, writes no census",
    ],
    beyond: ["check runs", "git worktree"],
    run: providerRun,
  },
  {
    name: "shadow",
    group: "core",
    mode: "plan",
    summary: "watch a repository without changing it, then propose the smallest first gate",
    usage: [
      "shadow [--run] · shadow report [--days N] [--apply]   watch a repository without changing it, then propose the smallest first gate",
      "shadow --adoption · shadow report --gate-readiness [--days N] [--need N]   hs verify beside the native gate, per revision; when promotion has no known blocker",
    ],
    beyond: ["observations"],
    run: shadowRun,
  },
  {
    name: "upkeep",
    group: "core",
    mode: "show",
    summary: "what Haystack costs to keep: haystack-only edits, pin churn, false failures",
    usage: ["upkeep [--days N] [--json] [--number haystack-only|pin-churn|false-failures]", "                                      what Haystack costs to keep: haystack-only edits (%), pin churn, false gate failures"],
    beyond: ["git history"],
    run: upkeepRun,
  },
  {
    name: "offboard",
    group: "core",
    mode: "plan",
    summary: "what to remove so plain Markdown and tests remain (--apply removes it)",
    usage: ["offboard [--apply] [--json]           what to remove so plain Markdown and tests remain; --apply removes it (no commit)"],
    beyond: ["files"],
    run: offboardRun,
  },
];
