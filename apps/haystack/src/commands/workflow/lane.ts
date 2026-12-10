// hs lane (NS-295: one file per command, NS-382: the directory is the registry).

import { one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function laneRun(call: Call): Promise<number | undefined> {
  const { o, root, json, action, name } = call;
  const ctx = await call.context();
  const lanes = await import("../../lanes.ts");
  const opts = { trunk: ctx.config.land?.trunk, cloneUnderMb: ctx.config.land?.clone_under_mb, lanesRoot: ctx.config.lanes?.root };
  const show = (l: { id: string; kind: string; branch: string; path: string }) =>
    console.log(json ? JSON.stringify(l, null, 2) : `${l.id}: ${l.kind} on ${l.branch}\n${l.path}`);
  if (!action || action === "list") {
    const { readRegister } = await import("../../register.ts");
    const facts = await readRegister(root, ctx.config.register).catch(() => ({ items: [] }));
    const all = lanes.annotateLanes(await lanes.listLanes(root, opts), new Map(facts.items.map((i) => [i.id, i.state])));
    console.log(json ? JSON.stringify(all, null, 2) : lanes.renderLanes(all));
    return 0;
  }
  if (action === "new" && name) {
    // NS-449: the funnel, checked where it is cheapest: before anything is built. A lane without --item is not checked.
    const item = one(o, "item");
    if (item) {
      const S = await import("../../sprint.ts");
      S.enforceFunnel(await S.funnel(root, ctx.config, [item]));
    }
    show(await lanes.newLane(root, name, { ...opts, from: one(o, "from"), item: one(o, "item") ?? name, path: one(o, "path") }));
    return 0;
  }
  if (action === "adopt" && name) {
    show(await lanes.adoptLane(root, name, { ...opts, item: one(o, "item"), id: one(o, "id") }));
    return 0;
  }
  if (action === "rm" && name) {
    const l = await lanes.removeLane(root, name, { deleteBranch: o.flags.has("delete-branch"), force: o.flags.has("force"), discard: o.flags.has("discard"), trunk: opts.trunk });
    console.log(`removed lane ${l.id}${l.kind === "adopted" ? " (released; the worktree stays)" : ""}${o.flags.has("delete-branch") && l.kind !== "adopted" ? ` and branch ${l.branch}` : ""}`);
    return 0;
  }
  return undefined;
}

export const command: Command = {
  name: "lane",
  group: "workflow",
  order: 120,
  mode: "write",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["force", "delete-branch", "discard"],
  summary: "working copies for work in flight: list, new, adopt, rm",
  usage: ["lane list [--json]                    every lane: item and its state, ahead/behind trunk, and \"done\" for the ones lane rm can take", "lane new ID [--from REF] [--item I] [--path P]", "                                      branch lane/ID + a working copy: a clone under [land] clone_under_mb, else a worktree", "lane adopt PATH [--item I] [--id ID]  claim an existing worktree as a lane", "lane rm ID [--delete-branch] [--force] [--discard]", "                                      remove the working copy (an adopted one is only released); keeps the branch.", "                                      --force: even with uncommitted changes. --delete-branch is refused while the branch holds work no landing took; --discard deletes it anyway"],
  beyond: ["git worktrees"],
  run: laneRun,
};
