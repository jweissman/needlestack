// The capabilities and gate rules that the runner does not import (NS-308). Core (execute.ts) runs checks and receipts
// and dispatches by name; it never imports workflow or experience, nor gate.ts, which runs on it. What those own is
// registered here, and every process that dispatches (hs, hs serve, MCP) loads this module once. This is the seed of one command
// registry (NS-295): a name, and the handler that answers it.

import { closeProblem, noteText } from "./close-note.ts";
import { handle } from "./execute.ts";
import { holdsIf, misconfigured, rule } from "./gate-rules.ts";
import { asReported } from "./effective.ts";

let loaded = false;

/** Registers every handler and rule. Idempotent: an entry point may call it as often as it likes. */
export function loadHandlers(): void {
  if (loaded) return;
  loaded = true;

  // gate.ts and every check it judges are loaded when a gate runs, not at startup.
  handle("gate", async (kit) => (await import("./gate.ts")).gateHandlers.gate(kit));
  handle("verify", async (kit) => (await import("./gate.ts")).gateHandlers.verify(kit));

  handle("register", async ({ ctx, req, receipt }) => {
    const facts = await (await import("./register.ts")).readRegister(ctx.root, ctx.config.register);
    const items = (await import("./register-item.ts")).select(asReported(facts.items), { ...req.inputs });
    // The running sprint travels with the items, so needle's plan lifts it without reaching into Haystack.
    const { currentSprint } = await import("./sprint.ts");
    const sprint = currentSprint(ctx.root, ctx.config);
    return receipt("passed", { items, faults: facts.faults, count: items.length, ...(sprint ? { sprint: { id: sprint.id, ids: sprint.streams.flatMap((x) => x.ids) } } : {}) });
  });

  handle("punchlist", async ({ ctx, req, receipt }) => {
    const { readAtlas } = await import("./facts.ts");
    const { punchlist } = await import("./punchlist.ts");
    const { transitions } = await import("./history.ts");
    const { pastOf } = await import("./item-history.ts");
    const facts = await (await import("./register.ts")).readRegister(ctx.root, ctx.config.register);
    const history = transitions(await pastOf(ctx.root, ctx.config)).items;
    const list = punchlist(facts.items, {
      kinds: req.inputs?.kind ? [req.inputs.kind] : ctx.config.punchlist?.kinds,
      atlas: (await readAtlas(ctx.root, ctx.config, facts.items)).atlas,
      firstSeen: new Map([...history].map(([id, h]) => [id, h.firstSeen])),
    });
    return receipt("passed", { punchlist: list.map((p) => ({ ...p, item: { id: p.item.id, what: p.item.what, pri: p.item.pri, kind: p.item.kind, capability: p.item.capability } })) });
  });

  handle("recon", async ({ ctx, req, receipt }) => {
    const { recon } = await import("./recon.ts");
    return receipt("passed", { ...(await recon(ctx, req.inputs?.days ? Number(req.inputs.days) : undefined)) });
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
      const { shell } = await import("./shell.ts");
      let plan;
      try {
        const wrong = op === "set" && closeProblem(ctx.root, ctx.config, await (await import("./register.ts")).readRegister(ctx.root, ctx.config.register), { id: i.id ?? "", state: i.state }, { shown: i.shown, left: i.left });
        const unshown = op === "set" && i.shown && (await (await import("./pins.ts")).shownProblem(ctx.root, i.shown));
        if (wrong || unshown) throw new Error(wrong || `${i.id}: ${unshown}`);
        plan = await planChange(
          ctx.root,
          ctx.config,
          op === "add"
            ? { op: "add", item: { id: i.id ?? "", what: i.what ?? "", kind: i.kind, pri: i.pri, capability: i.capability, section: i.section, initiative: i.initiative, needs: i.needs, owner: i.owner } }
            : { op: "set", id: i.id ?? "", fields: { state: i.state ?? "", reason: noteText({ shown: i.shown, left: i.left }) } },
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
      return r ? holdsIf(r.ok, { over: { n: r.regimes, of: "regime" }, detail: [r.detail] }) : misconfigured(`cannot read "${req}" (cold >= 0.8, or cold: NAME >= 0.8)`);
    },
  });
  // The share of asked-for capabilities that are ready (readiness.ts): `readiness >= 60`.
  rule({
    match: /^readiness\s*>=\s*(\d+)$/,
    judge: async (ctx, _req, m) => {
      const { headline, readiness } = await import("./readiness.ts");
      const r = await readiness(ctx);
      return holdsIf(r.share !== undefined && r.share >= Number(m[1]), { over: { n: r.asked_for, of: "capability" }, detail: [r.share === undefined ? headline(r) : `readiness ${r.share}: ${headline(r)}`] });
    },
  });
  // NS-764: the score it judged is gone, and readiness's number is not it: a gate that asks for one fails and says so.
  rule({
    match: /^health\s*>=/,
    judge: async (_ctx, req) => ({ outcome: "fails", detail: [`"${req}": the health score is gone (hs readiness replaced it). Write readiness >= N, the share in percent of asked-for capabilities that are ready`] }),
  });
}
