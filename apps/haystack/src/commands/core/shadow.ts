// hs shadow (NS-295: one file per command, NS-382: the directory is the registry).

import { one, patchFile } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function shadowRun(call: Call): Promise<number | undefined> {
  const { o, json, action } = call;
  const ctx = await call.context();
  // NS-323: observe without changing anything; the report proposes the smallest first gate.
  const sh = await import("../../shadow.ts");
  if (action === "report" && o.flags.has("gate-readiness")) {
    // NS-356: whether the adoption evidence is enough to promote hs verify; a disposition, not a score.
    const { parityRuns } = await import("../../adopt.ts");
    const days = one(o, "days") ? Number(one(o, "days")) : 14;
    const trunk = Bun.spawnSync(["git", "rev-list", "--first-parent", `--since=${days} days ago`, "HEAD"], { cwd: ctx.root, stdout: "pipe", stderr: "ignore" }).stdout.toString().trim().split("\n").filter(Boolean);
    const r = sh.gateReadiness(sh.shadowObservations(ctx.root), parityRuns(ctx.root), { days, need: one(o, "need") ? Number(one(o, "need")) : (ctx.config.adopt?.revisions ?? 5), trunk, explained: ctx.config.adopt?.explained });
    const rs = sh.responsibilitiesOf(r, ctx.config);
    console.log(json ? JSON.stringify({ ...r, responsibilities: rs }, null, 2) : sh.renderReadiness(r, rs));
    return r.blockers.length ? 1 : 0;
  }
  if (action === "report") {
    const r = sh.shadowReport(sh.shadowObservations(ctx.root), new Date(), one(o, "days") ? Number(one(o, "days")) : 7);
    if (o.flags.has("apply")) {
      if (!r.observations) return console.log(sh.renderShadow(r)), 1;
      const { discover, propose } = await import("../../init.ts");
      const next = sh.proposedConfig(propose(await discover(ctx.root), true), r.gate);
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

export const command: Command = {
  name: "shadow",
  group: "core",
  order: 220,
  mode: "plan",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["run", "adoption", "gate-readiness"],
  hidden: true, // moved (NS-500): kept one release as an alias
  summary: "watch a repository without changing it, then propose the smallest first gate",
  usage: [
    "shadow [--run] · shadow report [--days N] [--apply]   watch a repository without changing it, then propose the smallest first gate",
    "shadow --adoption · shadow report --gate-readiness [--days N] [--need N]   hs verify beside the native gate, per revision; when promotion has no known blocker",
  ],
  beyond: ["observations"],
  run: shadowRun,
};
