import { collecting } from "../../observation.ts";
import { context, one, runCapability } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function landRun(call: Call): Promise<number | undefined> {
  // The land gate says what it runs as it runs it, on stderr (NS-518).
  (await import("../../gate.ts")).showGateProgress();
  const { o, json } = call;
  let { root, action } = call;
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
  for (const f of await landing.firstRuns(ctx, names)) console.error(`hs: ${f}`);
  // Lanes and branches land here; anything else goes to the repository's own [land] support, if it has one.
  const dry = o.flags.has("dry-run");
  const done = (await import("../../announce.ts")).announce(root, dry ? "land --dry-run" : "land", `land ${names.join(", ")} ${dry ? "predicts the landing: it stacks the lanes on trunk in a throwaway worktree and runs the land gate there" : "stacks the lanes on trunk in a worktree, runs the land gate once, then fast-forwards trunk"}`);
  try {
    if (!ctx.config.land?.support || names.length > 1 || (await (await import("../../land-batch.ts")).findChange(root, action))) {
      const l = await landing.land(ctx, names, { into: one(o, "into"), strategy: one(o, "strategy"), dryRun: o.flags.has("dry-run"), acceptConfig: o.flags.has("accept-config"), acceptReason: one(o, "reason"), allowReverts: one(o, "allow-reverts") });
      console.log(json ? JSON.stringify(l, null, 2) : (await import("../../landing-record.ts")).renderLanding(l));
      return l.status === "landed" || l.status === "dry-run" ? 0 : l.status === "reverts-refused" ? 5 : 1;
    }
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
  booleans: ["dry-run", "accept-config"],
  summary: "stack lanes on trunk, gate the batch once, fast-forward, receipt",
  usage: ["land [LANE]... [--into T] [--strategy rebase-ff|squash|merge] [--dry-run] [--accept-config [--reason R]] [--allow-reverts WHY] [--json]", "                                      stack lanes (or branches) on trunk, gate the batch once, fast-forward, receipt",
    "                                      exit 5: the batch deletes files trunk touched in the last [land] reverts_days (default 3); --allow-reverts WHY names it",
    "land --dry-run                        in a lane: the landing gate's exact checks on this lane stacked on trunk; moves, closes and records nothing", "land CHANGE                           else, with [land] support, the repository's own landing procedure"],
  facts: ["lane", "landing"],
  acts: ["write files", "run what .haystack declares", "make worktrees", "move branches"],
  examples: ["land --dry-run", "land --dry-run --json"],
  see: ["lane", "landing", "gate"],
  run: landRun,
};
