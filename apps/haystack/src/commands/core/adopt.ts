// hs adopt (NS-295: one file per command, NS-382: the directory is the registry).

import { one, check } from "../kit.ts";
import type { Call, Command } from "../registry.ts";

async function adoptRun(call: Call): Promise<number | undefined> {
  const { o, json, action, root } = call;
  const A = await import("../../adopt.ts");
  if (action === "provider") {
    // NS-353: every file adoption would write, and why; --apply writes only those.
    const inputs = one(o, "inputs")?.split(/\s+/).filter(Boolean);
    const plan = A.planAdoption(root, { command: one(o, "command"), name: one(o, "name"), oracle: one(o, "oracle"), inputs, testFile: o.flags.has("test-file") });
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
  if (action === "ids") {
    // NS-539: the identity census and suggested ids, for review. Runs the provider; writes nothing but --patch FILE.
    const I = await import("../../adopt-ids.ts");
    try {
      const p = I.readProvider(ctx.root, one(o, "name"), ctx.config);
      const plan = I.planIds(p.name, p.m, I.retiredOf(ctx.root, p.census, p.m));
      const wrote = one(o, "patch") ? I.writePatch(ctx.root, plan, one(o, "patch")!) : undefined;
      console.log(json ? JSON.stringify({ ...plan, ...(wrote ? { patch: wrote } : {}) }, null, 2) : I.renderIds(plan, wrote));
      return 0;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (action === "parity") {
    // NS-354: the native gate and hs verify over the same mutations, in a throwaway worktree.
    const done = (await import("../../announce.ts")).announce(ctx.root, "adopt parity", "adopt parity creates a throwaway git worktree and runs hs verify and the native gate in it, over each case");
    const r = await A.adoptParity(ctx.root, ctx.config).finally(done);
    console.log(json ? JSON.stringify(r, null, 2) : A.renderParity(r));
    return r.disagreements || r.established === false ? 1 : 0;
  }
  if (action === "mutations") {
    // NS-580: a sample identity of each kind removed where it is declared, in a throwaway worktree; never the checkout.
    if (call.name !== "check") return console.error("hs adopt mutations check [--json]: for each kind, find where a sample identity is declared and confirm removing it fails both gates"), 1;
    const done = (await import("../../announce.ts")).announce(ctx.root, "adopt mutations check", "adopt mutations check creates a throwaway git worktree, removes one declaration of each kind in it, and runs the provider, hs verify and the native gate");
    try {
      const r = await A.adoptMutationsCheck(ctx.root, ctx.config).finally(done);
      console.log(json ? JSON.stringify(r, null, 2) : A.renderMutations(r));
      return r.confirmed ? 0 : 1;
    } catch (e) {
      console.error((e as Error).message);
      return 1;
    }
  }
  if (action === "promote") {
    // NS-357: refused until readiness holds; never touches a census.
    const sh = await import("../../shadow.ts");
    const days = one(o, "days") ? Number(one(o, "days")) : 14;
    const trunk = Bun.spawnSync(["git", "rev-list", "--first-parent", `--since=${days} days ago`, "HEAD"], { cwd: ctx.root, stdout: "pipe", stderr: "ignore" }).stdout.toString().trim().split("\n").filter(Boolean);
    const r = sh.gateReadiness(sh.shadowObservations(ctx.root), A.parityRuns(ctx.root), { days, need: ctx.config.adopt?.revisions ?? 5, trunk, explained: ctx.config.adopt?.explained });
    const p = A.planPromotion(ctx.root, r, { keepOracle: o.flags.has("keep-oracle") });
    if (p.ready && o.flags.has("apply")) A.applyAdoption(ctx.root, p);
    console.log(json ? JSON.stringify(p, null, 2) : A.renderPromotion(p, p.ready && o.flags.has("apply")));
    return p.ready ? 0 : 1;
  }
  if (!action) {
    await (await import("../_bare.ts")).adoptOverview(await call.context());
    return 0;
  }
  return undefined;
}

export const command: Command = {
  name: "adopt",
  group: "core",
  order: 200,
  mode: "plan",
  /** Flags that take no value (NS-407): the parser must know them before it knows the command. */
  booleans: ["keep-oracle", "test-file"],
  summary: "adopt a repository's own control plane through a provider: the plan, parity with its gate, and promotion",
  flags: ["days"],
  usage: [
    "adopt provider --command CMD [--oracle CMD] [--name N] [--inputs \"GLOB …\"] [--test-file] [--apply] [--json]",
    "                                      the files a provider-backed gate needs, and why; --apply writes only those.",
    "                                      With test lane or shard configuration found, no test file is planned (it would change",
    "                                      membership): the workflow validates; --test-file writes it anyway",
    "adopt ids [--name P] [--patch FILE] [--json]   the identity census: claims with and without authored ids, and ids to consider for the",
    "                                      gaps, in the repository's own pattern (suggestions, not identities; --patch writes a list to review)",
    "adopt shadow [...]                   what shadow did (same flags as before: --run, --adoption, --gate-readiness)",
    "adopt offboard [--apply] [--json]     what to remove so plain Markdown and tests remain",
    "adopt parity [--json]                 hs verify and the native gate over the same mutations, in a throwaway worktree",
    "adopt mutations check [--json]       for each identity kind, where a sample is declared (the provider's inputs, proofs excluded), removed in a",
    "                                      throwaway worktree: the provider stops emitting it, hs verify and the native gate fail; prints the [adopt.mutations] to keep",
    "adopt promote [--keep-oracle] [--apply]   once readiness holds, the change that makes hs verify the first gate",
  ],
  beyond: ["check runs", "git worktree", "files"],
  examples: ["adopt provider --command \"bun test\"", "adopt parity", "adopt offboard"],
  see: ["init", "provider", "shadow"],
  antonym: "adopt offboard (undoes what init and adopt wrote)",
  run: adoptRun,
};
