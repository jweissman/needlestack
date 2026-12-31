import { basename } from "node:path";
import type { Report } from "../../report.ts";
import { grepOf, matches, one } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function laneRun(call: Call): Promise<Report | number | undefined> {
  const { o, root, json, action, name } = call;
  const ctx = await call.context();
  const lanes = await import("../../lanes.ts");
  const opts = { trunk: ctx.config.land?.trunk, cloneUnderMb: ctx.config.land?.clone_under_mb, lanesRoot: ctx.config.lanes?.root };
  // The path stays the last line: scripts (and the e2e journeys) take it from there, so a hint goes before it.
  const told = (l: { id: string; kind: string; branch: string; path: string }, hint?: string) =>
    console.log(json ? JSON.stringify(l, null, 2) : `${l.id}: ${l.kind} on ${l.branch}\n${hint ? `${hint}\n` : ""}${l.path}`);
  if (!action || action === "list") {
    const { readRegister } = await import("../../register.ts");
    const facts = await readRegister(root, ctx.config.register).catch(() => ({ items: [] }));
    const grep = grepOf(o);
    const all = lanes.annotateLanes(await lanes.listLanes(root, opts), new Map(facts.items.map((i) => [i.id, i.state]))).filter((l) => matches(grep, l.id, l.item, l.branch));
    // A lane whose worktree is gone is a record to clear, not work in flight: counted, and listed with --all.
    const gone = o.flags.has("all") || grep ? [] : all.filter((l) => l.missing);
    const here = all.filter((l) => !gone.includes(l));
    const ids = gone.map((l) => l.id);
    const page = {
      name: "LANES",
      about: `${basename(root)} · ${here.length} here`,
      aspects: [],
      after: [
        ...lanes.renderLanes(here).split("\n"),
        ...(gone.length ? [`${gone.length} more ${gone.length === 1 ? "is" : "are"} recorded and the worktree is gone (--all lists them): hs lane remove ${ids[0]}`] : []),
      ],
    };
    return { data: all, page };
  }
  if (action === "add" && name) {
    // NS-449: the funnel, checked where it is cheapest: before anything is built. A lane without --item is not checked.
    const item = one(o, "item");
    if (item) {
      const S = await import("../../sprint.ts");
      S.enforceFunnel(await S.funnel(root, ctx.config, [item]));
    }
    const made = await lanes.newLane(root, name, { ...opts, from: one(o, "from"), item: one(o, "item") ?? name, path: one(o, "path"), without: o.flags.has("full") ? [] : (o.values.get("without") ?? ctx.config.lanes?.without) });
    if (made.without) console.error(`without ${made.without.join(", ")} (--full has them all)`);
    told(made, "before asking to land: hs land --dry-run (in the lane)");
    return 0;
  }
  if (action === "adopt" && name) {
    told(await lanes.adoptLane(root, name, { ...opts, item: one(o, "item"), id: one(o, "id") }));
    return 0;
  }
  if (action === "onto" && name) {
    const { planOnto, moveOnto, renderOnto } = await import("../../lane-onto.ts");
    const id = o.words[3] ?? (await lanes.laneHere(root));
    if (!id) throw new Error("hs lane onto REF LANE (in a lane's working copy, LANE is that one)");
    const plan = await planOnto(root, name, id);
    const done = o.flags.has("apply") ? await moveOnto(root, ctx.config, plan) : undefined;
    return { exit: done?.some((l) => !l.moved) ? 1 : 0, data: { schema: 1, applied: !!done, ref: plan.ref, onto: plan.onto, lanes: done ?? plan.lanes }, page: renderOnto(plan, done) };
  }
  if (action === "prune") {
    const gone = lanes.pruneIntegration(root);
    console.log(gone.length ? `removed ${gone.length} orphaned integration worktree${gone.length === 1 ? "" : "s"}: ${gone.join(", ")}` : "no orphaned integration worktrees");
    return 0;
  }
  if (action === "remove" && name) {
    const l = await lanes.removeLane(root, name, { deleteBranch: o.flags.has("delete-branch"), force: o.flags.has("force"), discard: o.flags.has("discard"), trunk: opts.trunk });
    const kept = l.landed || o.flags.has("delete-branch") ? 0 : lanes.aheadOf(root, l.branch, opts.trunk);
    console.log(`removed lane ${l.id}${l.kind === "adopted" ? " (released; the worktree stays)" : ""}${o.flags.has("delete-branch") && l.kind !== "adopted" ? ` and branch ${l.branch}` : ""}${kept ? `; branch ${l.branch} is still there, with ${kept} commit${kept === 1 ? "" : "s"} that ${lanes.trunkName(root, opts.trunk)} does not have` : ""}`);
    return 0;
  }
  return undefined;
}

export const command: Command = {
  name: "lane",
  group: "workflow",
  family: "landing",
  order: 120,
  ids: { "": "id", list: "id" },
  mode: "write",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["all", "full", "force", "delete-branch", "discard"],
  summary: "working copies for work in flight: list, add, onto, adopt, remove, prune",
  undo: { add: "lane remove: removes the working copy, keeps the branch", adopt: "lane remove: an adopted worktree is only released" },
  usage: ["lane list [--all] [--grep PATTERN] [--json]            every lane: item and its state, ahead/behind trunk, and \"done\" for the ones lane remove can take", "lane add ID [--from REF] [--item I] [--path P] [--without PATH]... [--full] [--json]   (--json: {id, kind, branch, path}, for scripts)", "                                      branch lane/ID + a working copy: a clone under [land] clone_under_mb, else a worktree.",
    "                                      before asking to land, run hs land --dry-run in the lane: the landing gate's exact checks", "lane ids [list] [--json]              the register ids set aside for each lane, and how many are used", "lane ids --lane L [--count N] [--prefix P] [--apply]   set aside N ids (default 50), so that no other lane gives one out", "lane onto REF [LANE] [--apply] [--json]   move a lane's own commits, and the lanes stacked on it, to a new base; one that does not apply is put back, and named", "lane adopt PATH [--item I] [--id ID]  claim an existing worktree as a lane; one that is a lane takes the item", "lane prune                           remove integration worktrees left by landings that are no longer running", "lane remove ID [--delete-branch] [--force] [--discard]", "                                      remove the working copy (an adopted one is only released); keeps the branch.", "                                      --force: even with uncommitted changes. --delete-branch is refused while the branch holds work no landing took; --discard deletes it anyway"],
  acts: ["make worktrees"],
  examples: ["lane list", "lane list --json"],
  see: ["land", "landing", "register"],
  run: laneRun,
};
