// hs publish: Haystack's reports on the postbox shelf, in the standard
// envelope (docs/rfc/0001-postbox.md), so any local reader — a pal, an agent,
// a menu-bar widget — can see what Haystack knows without running it.
//
//   haystack/<project>/stats      register, flow, blockers, next best, gates
//   haystack/<project>/punchlist  open defects and friction in work order
//   haystack/<project>/verify     the gate, with its failures
//   haystack/<project>/atlas      the feature map's aspects with progress
//   haystack/<project>/tidy       tidying to do: look-alike items, no owner, no capability (for the mouse)

import { basename } from "node:path";
import { publish as put } from "../../../../packages/postbox/src/postbox.ts";
import { atlasView, renderAtlas } from "../../../haystack/src/atlas.ts";
import { readAtlas } from "../../../haystack/src/facts.ts";
import { verify, type RunContext } from "../../../haystack/src/execute.ts";
import { registerVersions, transitions } from "../../../haystack/src/history.ts";
import { punchlist, renderPunchlist } from "../../../haystack/src/punchlist.ts";
import { defectsLabel, readRegister } from "../../../haystack/src/register.ts";
import { render as renderStats, stats } from "../../../haystack/src/stats.ts";
import { tidy } from "../../../haystack/src/tidy.ts";
import { plan } from "../../../haystack/src/plan.ts";
import { readNominations } from "../../../haystack/src/nominations.ts";
import { sprintLift } from "../../../haystack/src/sprint.ts";

export const TOPICS = ["attention", "stats", "punchlist", "verify", "atlas", "tidy", "backlog", "health", "items"] as const;
export type Topic = (typeof TOPICS)[number];

const fence = (text: string) => `\`\`\`text\n${text}\n\`\`\`\n`;

export function projectSlug(root: string, id?: string): string {
  return (id ?? basename(root)).replace(/[^A-Za-z0-9._/-]/g, "-").split("/").filter(Boolean).join("/");
}

export async function publishReports(ctx: RunContext, project: string, topics: readonly Topic[] = TOPICS): Promise<{ topic: string; path: string; summary: string }[]> {
  const out: { topic: string; path: string; summary: string }[] = [];
  const source = ctx.root;
  const facts = await readRegister(ctx.root, ctx.config.register);
  const atlas = (await readAtlas(ctx.root, ctx.config, facts.items)).atlas;
  const emit = (topic: Topic, title: string, summary: string, highlights: string[], data: unknown, markdown: string) => {
    const path = put({ publisher: "haystack", topic: `${project}/${topic}`, title, summary, highlights, source, data }, markdown);
    out.push({ topic, path, summary });
  };

  for (const topic of topics) {
    if (topic === "stats") {
      const s = await stats(ctx);
      const open = s.register.total - (s.register.by_state.closed ?? 0);
      const gate = s.gates.find((g) => g.capability === "verify");
      emit(
        "stats",
        `${project} at a glance`,
        `${open} open of ${s.register.total} (${s.register.open_by_priority.P0 ?? 0} P0, ${s.register.open_by_priority.P1 ?? 0} P1); ${s.flow.closed.length} closed in ${s.window_days}d.${s.decisions.waiting ? ` ${s.decisions.waiting} decision(s) wait on a person, holding ${s.decisions.unblock} items.` : ""}${gate ? ` verify ${gate.status} ${gate.behind_head ? "(not at HEAD)" : "at HEAD"}.` : ""}`,
        [
          ...s.blockers.slice(0, 3).map((b) => `${b.id} holds ${b.blocks}: ${b.what}`),
          ...s.next.slice(0, 3).map((n, k) => `next ${k + 1}: ${n.id} (${n.for}) ${n.what}`),
        ],
        s,
        fence(renderStats(s)),
      );
    } else if (topic === "punchlist") {
      const history = transitions(await registerVersions(ctx.root, ctx.config.register)).items;
      const list = punchlist(facts.items, { kinds: ctx.config.punchlist?.kinds, atlas, firstSeen: new Map([...history].map(([id, h]) => [id, h.firstSeen])) });
      const p0 = list.filter((p) => /^P0$/i.test(p.item.pri)).length;
      emit(
        "punchlist",
        `${project} punchlist`,
        list.length ? `${defectsLabel(list.length)}${p0 ? `, ${p0} P0 — stop the line` : ""}; first: ${list[0]!.item.id} ${list[0]!.item.what}.` : "No open defects or friction.",
        list.slice(0, 5).map((p) => `${p.rank}. ${p.item.id} ${p.item.pri} score ${p.score}${p.where ? ` in ${p.where}` : ""}: ${p.item.what}`),
        list.map((p) => ({ rank: p.rank, id: p.item.id, pri: p.item.pri, kind: p.item.kind, what: p.item.what, score: p.score, where: p.where, why: [p.severitySource, ...p.impactSource] })),
        fence(renderPunchlist(list, { why: true })),
      );
    } else if (topic === "verify") {
      const v = await verify(ctx);
      // The envelope's word (NS-296): a pal can tell "could not run" from "false" without rereading anything.
      const { digestOf } = await import("../../../haystack/src/evidence.ts");
      const d = digestOf(v.evidence);
      const word = d.outcome === "holds" ? "passes" : d.outcome === "unknown" ? "cannot say (a check could not run)" : "fails";
      const verdicts = v.evidence.verdicts.map((x) => ({ rule: x.rule, outcome: x.outcome, explanation: x.explanation.slice(0, 6) }));
      emit(
        "verify",
        `${project} verify`,
        v.failures.length ? `verify ${word} at ${ctx.revision}: ${v.failures.length} problem(s).` : `verify passes at ${ctx.revision}.`,
        v.failures.slice(0, 6),
        { revision: ctx.revision, dimensions: v.dimensions, failures: v.failures, stats: v.stats, evidence: { ...d, verdicts } },
        v.failures.length ? `verify ${word} at ${ctx.revision}:\n\n${v.failures.map((f) => `- ${f}`).join("\n")}\n` : `verify passes at ${ctx.revision}.\n`,
      );
    } else if (topic === "backlog") {
      // What could be worked next, for pals reviewing the backlog: they nominate with READY: ID — why (hs intake).
      const p = plan(facts.items, undefined, readNominations(ctx.root), sprintLift(ctx.root, ctx.config));
      const next = p.next.slice(0, 10).map((c) => ({ id: c.item.id, pri: c.item.pri, kind: c.item.kind, what: c.item.what, for: c.for, reasons: c.reasons, needs: c.item.needs }));
      emit(
        "backlog",
        `${project} backlog`,
        next.length ? `${p.next.length} item(s) ready to work, ${p.blocked.length} blocked, ${p.inProgress.length} in progress; first: ${next[0]!.id} ${next[0]!.what.slice(0, 80)}.` : "Nothing is ready to work.",
        next.slice(0, 5).map((n) => `${n.id} ${n.pri}: ${n.what.slice(0, 90)}`),
        { next, blocked: p.blocked.slice(0, 10).map((b) => ({ id: b.item.id, on: b.on })) },
        next.map((n) => `- **${n.id}** ${n.pri} ${n.kind}: ${n.what}\n  - ${n.reasons.join(" · ")}`).join("\n") + "\n",
      );
    } else if (topic === "items") {
      // Every open item with its fields worked out (facet, stream, in the sprint), so a pal that owns an area can
      // read its slice with a selector (packages/lang) without reading the register itself (NS-279).
      const { streamOf, streamsOf } = await import("../../../haystack/src/sprint.ts");
      const { facetOf } = await import("../../../haystack/src/health.ts");
      const which = streamOf(streamsOf(ctx.config), ctx.config.health);
      const running = sprintLift(ctx.root, ctx.config);
      // Each item's place in hs's own plan (next best first), so a pal's "first" is the plan's, not the lowest id.
      const order = plan(facts.items, undefined, readNominations(ctx.root), running).next.map((c) => c.item.id);
      const rankOf = (id: string) => (order.includes(id) ? order.indexOf(id) + 1 : undefined);
      const open = facts.items.filter((i) => i.state !== "closed" && i.kind !== "initiative");
      const items = open.map((i) => ({
        id: i.id, what: i.what, kind: i.kind, state: i.state, pri: i.pri, capability: i.capability ?? "", facet: facetOf(i, ctx.config.health) ?? "",
        stream: which(i), sprint: running?.ids.has(i.id) ? "yes" : "no", tags: i.tags ?? [], needs: i.needs, owner: i.owner ?? "", rank: rankOf(i.id),
      }));
      emit(
        "items",
        `${project} open items`,
        `${items.length} open item(s)${running ? `, ${items.filter((i) => i.sprint === "yes").length} in sprint ${running.id}` : ""}.`,
        [],
        { items, sprint: running?.id },
        items.map((i) => `- ${i.id} ${i.pri} ${i.kind} [${i.facet}${i.capability ? `, ${i.capability}` : ""}]: ${i.what}`).join("\n") + "\n",
      );
    } else if (topic === "tidy") {
      const t = tidy(facts.items);
      const what = (id: string) => facts.items.find((i) => i.id === id)?.what.slice(0, 70) ?? "";
      const parts = [t.lookalikes.length && `${t.lookalikes.length} pair(s) of open items that read alike`, t.ownerless.length && `${t.ownerless.length} with no owner`, t.unplaced.length && `${t.unplaced.length} with no capability`].filter(Boolean);
      emit(
        "tidy",
        `${project} tidying`,
        parts.length ? `Tidying to do: ${parts.join(", ")}. Look-alikes are by shared words: a shortlist to check, not duplicates for sure.` : "Nothing to tidy.",
        [
          ...t.lookalikes.slice(0, 4).map((l) => `${l.a} and ${l.b} read alike (${Math.round(l.overlap * 100)}% shared words): "${what(l.a)}" / "${what(l.b)}"`),
          ...(t.ownerless.length ? [`no owner: ${t.ownerless.slice(0, 8).join(", ")}`] : []),
          ...(t.unplaced.length ? [`no capability: ${t.unplaced.slice(0, 8).join(", ")}`] : []),
        ],
        t,
        `${parts.length ? parts.join("; ") : "Nothing to tidy."}\n\n${t.lookalikes.map((l) => `- ${l.a} ~ ${l.b} (${l.overlap})`).join("\n")}\n`,
      );
    } else if (topic === "attention") {
      // What needs a person now (NS-322), decided by rules: a pal may say it in its own words, never change it.
      const { gatherAttention, renderAttention } = await import("../../../haystack/src/attention.ts");
      const a = await gatherAttention(ctx);
      emit(
        "attention",
        `${project}: what needs you`,
        a.needs.length ? `${a.needs.length} thing${a.needs.length === 1 ? "" : "s"} need${a.needs.length === 1 ? "s" : ""} you: ${a.needs[0]!.says}${a.needs.length > 1 ? " …" : ""}` : "Nothing needs you.",
        a.needs.map((n) => n.says),
        a,
        fence(renderAttention(a)),
      );
    } else if (topic === "health") {
      // The meter, for the pals to read (they cannot change it): defects, features, debt.
      const { projectHealth, renderHealth } = await import("../../../haystack/src/health.ts");
      const h = await projectHealth(ctx.root, ctx.config);
      const f = h.facets;
      emit(
        "health",
        `${project} health`,
        `Health ${h.score}/100, ${h.word}. Defects ${f.defects.score} (${f.defects.says}); features ${f.features.score} (${f.features.says}); debt ${f.debt.score} (${f.debt.says}).`,
        (["defects", "features", "debt"] as const).filter((k) => f[k].top.length).map((k) => `${k}: weighs most ${f[k].top.join(", ")}`),
        { score: h.score, word: h.word, facets: f },
        fence(renderHealth(h, project)),
      );
    } else if (topic === "atlas") {
      const view = atlasView(atlas, facts.items, ctx.config.atlas?.aliases);
      emit(
        "atlas",
        `${project} atlas`,
        `${view.totals.aspects} aspects, ${view.totals.capabilities} capabilities, ${view.totals.open} open items${view.unmapped.length ? `, ${view.unmapped.length} unmapped` : ""}.`,
        view.nodes.map((n) => `${n.label}. ${n.title.toUpperCase()}${n.emoji ? ` ${n.emoji}` : ""}: ${n.rollup.closed}/${n.rollup.items} done, ${n.rollup.open} open${n.rollup.urgent ? `, ${n.rollup.urgent} P0/P1` : ""}`),
        { totals: view.totals, aspects: view.nodes.map((n) => ({ label: n.label, title: n.title, emoji: n.emoji, rollup: n.rollup })) },
        fence(renderAtlas(view)),
      );
    }
  }
  return out;
}
