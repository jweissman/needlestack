// The capabilities and gate rules that belong above core (NS-308). Core (execute.ts, gate.ts) runs checks, verify and
// receipts and dispatches by name; it never imports workflow or experience. The layers above register what they own
// here, and every process that dispatches (hs, hs serve, MCP) loads this module once. This is the seed of one command
// registry (NS-295): a name, and the handler that answers it.

import { readNeedleConfig } from "../../../packages/protocol/src/index.ts";
import { handle } from "./execute.ts";
import { rule } from "./gate.ts";
import { readRegister, select } from "./register.ts";

let loaded = false;

/** Registers every handler and rule. Idempotent: an entry point may call it as often as it likes. */
export function loadHandlers(): void {
  if (loaded) return;
  loaded = true;

  handle("register", async ({ ctx, req, receipt }) => {
    const facts = await readRegister(ctx.root, ctx.config.register);
    const items = select(facts.items, { ...req.inputs });
    // The running sprint travels with the items, so needle's plan lifts it without reaching into Haystack.
    const { currentSprint } = await import("./sprint.ts");
    const sprint = currentSprint(ctx.root, ctx.config);
    return receipt("passed", { items, faults: facts.faults, count: items.length, ...(sprint ? { sprint: { id: sprint.id, ids: sprint.streams.flatMap((x) => x.ids) } } : {}) });
  });

  handle("punchlist", async ({ ctx, req, receipt }) => {
    const { readAtlas } = await import("./facts.ts");
    const { punchlist } = await import("./punchlist.ts");
    const { registerVersions, transitions } = await import("./history.ts");
    const facts = await readRegister(ctx.root, ctx.config.register);
    const history = transitions(await registerVersions(ctx.root, ctx.config.register)).items;
    const list = punchlist(facts.items, {
      kinds: req.inputs?.kind ? [req.inputs.kind] : ctx.config.punchlist?.kinds,
      atlas: (await readAtlas(ctx.root, ctx.config, facts.items)).atlas,
      firstSeen: new Map([...history].map(([id, h]) => [id, h.firstSeen])),
    });
    return receipt("passed", { punchlist: list.map((p) => ({ ...p, item: { id: p.item.id, what: p.item.what, pri: p.item.pri, kind: p.item.kind, capability: p.item.capability } })) });
  });

  handle("publish", async ({ ctx, req, event, receipt }) => {
    const { publishReports, projectSlug, TOPICS } = await import("./publish.ts");
    const id = await readNeedleConfig(ctx.root).then((c) => c.repository.id).catch(() => undefined);
    const topics = (req.inputs?.topics?.split(",").map((t) => t.trim()) ?? [...TOPICS]) as (typeof TOPICS)[number][];
    const done = await publishReports(ctx, projectSlug(ctx.root, id), topics);
    for (const d of done) event("finding", `published ${d.topic}: ${d.summary}`);
    return receipt("passed", { published: done });
  });

  handle("recon", async ({ ctx, req, receipt }) => {
    const { recon } = await import("./recon.ts");
    return receipt("passed", { ...(await recon(ctx.root, req.inputs?.days ? Number(req.inputs.days) : undefined)) });
  });

  // What needs a person now (NS-322): the same feed for MCP, the steward and the pals.
  handle("attention", async ({ ctx, receipt }) => {
    const { gatherAttention } = await import("./attention.ts");
    return receipt("passed", { ...(await gatherAttention(ctx)) });
  });

  handle("stats", async ({ ctx, req, receipt }) => {
    const { stats } = await import("./stats.ts");
    const s = await stats(ctx, { windowDays: req.inputs?.days ? Number(req.inputs.days) : undefined });
    return receipt("passed", { ...s });
  });

  // The same path as hs register: in place, or through the repository's adapter (NS-274).
  const change = (op: "add" | "set") =>
    handle(`register-${op}`, async ({ ctx, req, event, receipt }) => {
      const i = req.inputs ?? {};
      const { planChange } = await import("./adapters.ts");
      const { shell } = await import("./execute.ts");
      let plan;
      try {
        plan = await planChange(
          ctx.root,
          ctx.config,
          op === "add"
            ? { op: "add", item: { id: i.id ?? "", what: i.what ?? "", kind: i.kind, pri: i.pri, capability: i.capability, section: i.section, initiative: i.initiative, needs: i.needs, owner: i.owner } }
            : { op: "set", id: i.id ?? "", fields: { state: i.state ?? "" } },
          (command, env, timeout) => shell(command, ctx.root, env, undefined, undefined, timeout),
        );
      } catch (e) {
        return receipt("refused", { reason: (e as Error).message });
      }
      for (const f of plan.files) await Bun.write(`${ctx.root}/${f.path}`, f.next);
      event("finding", plan.description);
      return receipt("passed", { changed: plan.files.map((f) => f.path).join(", "), description: plan.description, ...(plan.adapter ? { adapter: plan.adapter } : {}) });
    });
  change("add");
  change("set");

  // Cold tests (cold.ts): `cold >= 0.8` or `cold: NAME >= 0.8`: at least two of each regime's last three runs at the
  // bar, and all three current.
  rule({
    match: /^cold\b/,
    judge: async (ctx, req) => {
      const { coldRule } = await import("./cold.ts");
      const r = coldRule(req, ctx.root, ctx.config);
      if (!r) return { passed: false, detail: [`cannot read "${req}" (cold >= 0.8, or cold: NAME >= 0.8)`] };
      return { passed: r.ok, detail: [r.detail] };
    },
  });
  // The meter itself: `health >= 70`, which counts cold tests as a fifth.
  rule({
    match: /^health\s*>=\s*(\d+)$/,
    judge: async (ctx, _req, m) => {
      const { projectHealth } = await import("./health.ts");
      const h = await projectHealth(ctx.root, ctx.config);
      return { passed: h.word !== "unknown" && h.score >= Number(m[1]), detail: [`health ${h.score} (${h.word})`] };
    },
  });
}
