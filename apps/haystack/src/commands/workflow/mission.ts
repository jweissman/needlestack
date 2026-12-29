// hs mission (NS-433). Workflow group: a mission is the unit work is planned and advanced in, beside sprints and
// streams; it reads evidence (gates, the register and its history) and writes only the mission register and briefs.

import { basename } from "node:path";
import { show } from "../../frame.ts";
import { one } from "../kit.ts";
import { collecting, observed } from "../../observation.ts";
import { readRegister } from "../../register.ts";
import type { Call, Command } from "../registry.ts";

const out = (call: Call, value: unknown, text: string) => console.log(call.json ? JSON.stringify(value, null, 2) : text);

async function missionRun(call: Call): Promise<number | undefined> {
  const { o, action } = call;
  // Reads observe (NS-605); `advance` runs the gate for real and says so.
  const ctx = call.action === "advance" ? collecting(await call.context()) : observed(await call.context());
  const M = await import("../../missions.ts");
  const R = await import("../../mission-register.ts");
  const configured = R.missionsOf(ctx.config);
  if (!configured) {
    // Having no mission is not an error (NS-488): say so, and the one line that enables them.
    out(call, { mission: null, configured: false }, 'missions are not configured here; [missions] register = "docs/missions.md" dir = "docs/missions" in .haystack enables them');
    return 0;
  }
  const m = configured;
  const place = basename(ctx.root);
  const items = async () => (await readRegister(ctx.root, ctx.config.register)).items;

  if (!action || (action !== "list" && action in command.aspects!)) {
    const { mission } = await M.missionReport(ctx, await items(), { plan: (await (await import("../../next-plan.ts")).readPlan(ctx)).view });
    if (!mission) {
      // Not configured is an error above; here it is configured and there is no single active mission.
      await M.activeRow(ctx.root, m); // throws the sentence that says why
    }
    if (action === "path") {
      if (o.flags.has("short")) throw new Error("--short is one line and takes no word");
      const all = await items();
      const path = M.pathTo(mission!.targets, all);
      if (call.json) out(call, { mission: mission!.id, holding: mission!.holding, path }, "");
      else return show({ ...M.pathFrame(mission!, path, all), place });
      return 0;
    }
    if (call.json) out(call, { mission }, "");
    else if (action === "brief") console.log((await Bun.file(`${ctx.root}/${mission!.brief}`).text()).trimEnd());
    else {
      if (o.flags.has("short")) {
        if (action) throw new Error("--short is one line and takes no word");
        console.log((await import("../../frame.ts")).short(M.missionParts(mission!).join(" · ")));
        return 0;
      }
      const frame = action ? M.missionFrame(mission!) : M.missionBrief(mission!);
      const scope = action === "scope" && mission!.scope.selector ? frame.aspects.find((a) => a.name === "scope") : undefined;
      if (scope) {
        const inScope = (await import("../../sprint.ts")).itemPicker(mission!.scope.selector!, ctx.config);
        scope.lines = (await items()).filter(inScope).map((i) => `${i.id.padEnd(7)} ${i.state.padEnd(7)} ${i.pri}  ${i.what}`);
      }
      return show({ ...frame, place }, command, action);
    }
    return 0;
  }

  if (action === "list") {
    const { rows } = await R.readMissionRegister(ctx.root, m);
    const all = rows.map((r) => ({ id: r.id, ...(r.name ? { name: r.name } : {}), state: r.state, ...(r.started ? { started: r.started } : {}), ...(r.target ? { target: r.target } : {}), brief: R.briefOf(m, r) }));
    out(call, { missions: all }, all.length ? all.map((r) => `${r.id.padEnd(16)} ${(r.name ?? "").padEnd(16)} ${r.state.padEnd(8)} ${r.started ?? ""}${r.target ? ` → ${r.target}` : ""}`.trimEnd()).join("\n") : `no missions in ${m.register}; hs mission new N --apply starts one`);
    return 0;
  }

  if (action === "show") {
    const id = call.name;
    if (!id) throw new Error("usage: hs mission show ID");
    const row = (await R.readMissionRegister(ctx.root, m)).rows.find((r) => r.id === id);
    if (!row) throw new Error(`no mission ${id} in ${m.register}`);
    const mission = await M.missionView(ctx, await items(), row);
    if (call.json) out(call, { mission }, "");
    else show({ ...M.missionFrame(mission), place }, command);
    return 0;
  }

  if (action === "new") {
    const n = call.name;
    if (!n) throw new Error("usage: hs mission new N [--phase PHASE] [--name adjective-animal (minted when left out)] [--goal TEXT] [--apply]");
    const make = () => M.planNew(ctx, n, { phase: one(o, "phase"), name: one(o, "name"), goal: one(o, "goal") });
    const apply = o.flags.has("apply");
    const plan = apply ? await M.applyPlan(ctx, make) : await make();
    out(call, { id: plan.id, name: plan.name, applied: apply, actions: plan.actions }, `${apply ? "wrote" : "would write"} mission ${plan.id}:\n${plan.actions.map((a) => `  ${a}`).join("\n")}${apply ? "" : "\n(dry run: --apply writes them)"}`);
    return 0;
  }

  if (action === "advance") {
    const force = o.flags.has("force");
    const reason = one(o, "reason");
    if (force && !reason) throw new Error("--force needs --reason: why the mission advances without its gate holding, recorded in the new brief");
    const make = () => M.planAdvance(ctx, { revision: o.flags.has("revision"), reason: force ? reason : undefined });
    const plan = await make();
    // The gate decides, as every gate does: run it for real, here, before anything is written.
    const row = await M.activeRow(ctx.root, m);
    const { brief } = await M.readBrief(ctx.root, m, row);
    const { runGate } = await import("../../gate.ts");
    const gate = await runGate(M.withMissionGate(ctx, row.id, brief), "mission");
    const held = gate.passed;
    if (!held && !force) {
      out(call, { refused: true, from: row.id, to: plan.id, failures: gate.failures }, `refused: the mission gate does not hold for ${row.id}\n${gate.failures.map((f) => `  ${f}`).join("\n")}\n  hs gate mission shows each target; --force --reason TEXT advances anyway, and records why`);
      return 1;
    }
    const apply = o.flags.has("apply");
    const done = apply ? await M.applyPlan(ctx, make) : plan;
    out(
      call,
      { from: row.id, to: done.id, applied: apply, gate: held ? "holds" : "forced", ...(force && !held ? { reason } : {}), actions: done.actions },
      `${apply ? "advanced" : "would advance"} ${row.id} → ${done.id}${held ? "" : ` (forced: ${reason})`}:\n${done.actions.map((a) => `  ${a}`).join("\n")}${apply ? "" : "\n(dry run: --apply writes them)"}`,
    );
    return 0;
  }

  throw new Error(`unknown action "${action}" (hs mission [list | show ID | new N | advance])`);
}

export const command: Command = {
  name: "mission",
  group: "workflow",
  family: "sprint",
  order: 5,
  ids: { list: "missions.id" },
  mode: "plan",
  summary: "the active mission: goal, targets, scope, status and ETA; list, show, new, advance",
  undo: { new: "none: a mission ends when hs mission advance opens the next" },
  usage: [
    "mission [--short | --json]            the active mission: goal, scope, targets, slice, asks and ETA",
    "mission path [--json]                 each target that does not hold, and what is open for it: first those with nothing open",
    "mission list [--json]                 the mission register",
    "mission show ID [--json]              one mission as it stands",
    "mission new N [--phase P] [--name adjective-animal (minted when left out)] [--goal TEXT] [--apply]",
    "                                      a planned mission: its register row and a brief skeleton (dry run without --apply)",
    "mission advance [--revision] [--force --reason R] [--apply]",
    "                                      the next phase (or revision) once `hs gate mission` holds; --force records why it did not",
    "                                      one that is planned already is opened as it stands, with its own brief",
    "                                      it runs that gate, dry run too (the checks its targets name: minutes where one is a test suite)",
  ],
  reads: ["mission"],
  booleans: ["force", "revision", "short"],
  examples: ["mission", "mission path", "mission list"],
  aspects: { path: "", goal: "here", brief: "", forced: "here", targets: "here", scope: "here", slice: "here", asks: "here", epics: "register epics", initiatives: "sprint initiatives", velocity: "stats register", eta: "here", status: "here", list: "" },
  see: ["gate", "sprint", "register"],
  acts: ["write files", "run what .haystack declares"],
  run: missionRun,
};
