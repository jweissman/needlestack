import { collecting } from "../../observation.ts";
import { behindBlock, context, failedIn, one, runCapability } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function landRun(call: Call): Promise<number | undefined> {
  // The land gate says what it runs as it runs it, on stderr (NS-518).
  (await import("../../gate-times.ts")).showGateProgress();
  const { o, json } = call;
  let { root, action } = call;
  const noGate = o.flags.has("no-gate");
  if (noGate && !o.flags.has("dry-run")) throw new Error("--no-gate goes with --dry-run: nothing lands without its gate");
  let ctx = collecting(await call.context());
  // NS-451: an isolated clone lane has a .git of its own; the prediction reads the main checkout, where trunk and the lanes' state live.
  if (o.flags.has("dry-run")) {
    const parent = (await import("../../leases.ts")).leaseRoot(root);
    if (parent !== root) {
      const here = await (await import("../../lanes.ts")).laneHere(root);
      [root, ctx] = [parent, await context(parent)];
      if (!action && here) action = here;
    }
  }
  let names = o.words.slice(1);
  // NS-451: inside a lane, `hs land --dry-run` predicts that lane's landing. Outside one, a name is still required.
  if (!action && o.flags.has("dry-run")) {
    const here = await (await import("../../lanes.ts")).laneHere(root);
    if (here) action = here;
    else throw new Error("usage: hs land LANE --dry-run (no name: run it inside a lane's working copy to predict that lane)");
  }
  if (!action) throw new Error("usage: hs land LANE... | hs land CHANGE");
  // NS-690: a red run on trunk is named before the batch is gated, a later pass or not. It never blocks: `hs landing run` is what waits.
  if (ctx.config.land?.trunk_status && !o.flags.has("dry-run")) {
    const t = await (await import("../../landing-trunk.ts")).trunkStatus(ctx);
    for (const f of t.failed ?? []) console.error(`hs: CI on trunk failed since the last landing: ${f}`);
    if (t.state === "red" && !t.failed?.length) console.error(`hs: trunk is red: ${t.why}`);
  }
  const landing = await import("../../land.ts");
  if (call.action !== action) names = [action];
  // Lanes and branches land here; anything else goes to the repository's own [land] support, if it has one.
  const dry = o.flags.has("dry-run");
  const done = (await import("../../announce.ts")).announce(root, noGate ? "land --dry-run --no-gate" : dry ? "land --dry-run" : "land", `land ${names.join(", ")} ${noGate ? "stacks the lanes on trunk in a throwaway worktree and says what a landing would refuse, without its gate" : dry ? "predicts the landing: it stacks the lanes on trunk in a throwaway worktree and runs the land gate there" : "stacks the lanes on trunk in a worktree, runs the land gate once, then fast-forwards trunk"}`);
  try {
    if (!ctx.config.land?.support || names.length > 1 || (await (await import("../../land-batch.ts")).findChange(root, action))) {
      const began = new Date().toISOString();
      const landingRecord = await import("../../landing-record.ts");
      const l = await landing.land(ctx, names, { into: one(o, "into"), strategy: one(o, "strategy"), dryRun: dry, noGate, acceptConfig: o.flags.has("accept-config"), acceptReason: one(o, "reason"), allowReverts: one(o, "allow-reverts"), ...(dry ? {} : { say: (s: string) => console.error(`hs: ${s}`) }) });
      // NS-1124: the setting is the queue's; someone who has set it takes a landing for pushed.
      const kept = l.status === "landed" && ctx.config.land?.publish === "push" ? [`  not pushed: ${l.trunk} moved here only; [land] publish is for the queue (hs landing run): git push`] : [];
      console.log(json ? JSON.stringify(l, null, 2) : [landingRecord.renderLanding(l), ...kept, ...(await behindBlock(ctx, failedIn(l.gate?.evidence.verdicts ?? []), began))].join("\n"));
      // A lane that was named and left out is not what was asked, though the others landed (NS-1128).
      if (l.status === "landed" && landingRecord.leftOut(l).length) return 1;
      return ["landed", "dry-run", "ungated"].includes(l.status) ? 0 : l.status === "reverts-refused" ? 5 : 1;
    }
    if (noGate) throw new Error(`--no-gate: ${action} is no lane or branch, and [land] support has no gate of ours to leave out`);
    o.values.set("input", [...(o.values.get("input") ?? []), `change=${action}`]);
    return await runCapability(ctx, "land", o, [action!]);
  } finally {
    done();
  }
}

export const command: Command = {
  name: "land",
  group: "workflow",
  family: "landing",
  order: 130,
  mode: "land",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["dry-run", "no-gate", "accept-config"],
  summary: "stack lanes on trunk, gate the batch once, fast-forward, receipt",
  usage: ["land [LANE]... [--into T] [--strategy rebase-ff|squash|merge] [--dry-run [--no-gate]] [--accept-config [--reason R]] [--allow-reverts WHY] [--json]", "                                      stack lanes (or branches) on trunk, gate the batch once, fast-forward, receipt",
    "                                      exit 5: the batch deletes files trunk touched in the last [land] reverts_days (default 3); --allow-reverts WHY names it",
    "land --dry-run                        in a lane: the landing gate's exact checks on this lane stacked on trunk; moves, closes and records nothing",
    "land --dry-run --no-gate              in a second: what a landing would refuse before its gate (config loosened, identities lost, files deleted), and the gate is not run", "land CHANGE                           else, with [land] support, the repository's own landing procedure"],
  facts: ["lane", "landing"],
  acts: ["write files", "run what .haystack declares", "make worktrees", "move branches"],
  examples: ["land --dry-run", "land --dry-run --no-gate", "land --dry-run --json"],
  see: ["lane", "landing", "gate"],
  run: landRun,
};
