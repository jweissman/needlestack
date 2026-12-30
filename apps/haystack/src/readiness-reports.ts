// What the feature map can be held to (NS-764, docs/design/2026-12-23-readiness.md). The rule for a capability's state is
// here and nowhere else: hs readiness puts these rows into words. Gold: SQL over silver's tables.

import type { ReportConfig } from "../../../packages/protocol/src/index.ts";

/** Asked for: the features facet as [health] maps kinds, and a direction no facet claims. Held and refused work is not asked for. */
const ASKED = `(facet = 'features' or (facet is null and kind = 'direction')) and state <> 'held' and (state <> 'closed' or coalesce(disposition, 'delivered') = 'delivered')`;
const DEFECT = `facet = 'defects' and state not in ('closed', 'held')`;
/** Ids in the order a person would take them, in one text. */
const IDS = (from: string, where = "1") => `(select capability, group_concat(id, ' ') ids from (select capability, id from ${from} where ${where} order by capability, pri, length(id), id) group by capability)`;

/** A claim is held by the least of what its proofs are held by (a name, a provider, a run), and by nothing where one of them fails (NS-1017). */
const HELD_BY = "case when min(holds) = 1 then min(held_by) end";

export const READINESS_REPORTS: Record<string, ReportConfig> = {
  readiness: {
    description: "each capability of the feature map in one state (failing, urgent, retired, quiet, unstarted, partial, untested or ready, the first that fits), with the counts and ids behind it, the worst first",
    sql: `with asked as (select capability, id, state, coalesce(nullif(upper(pri), ''), 'P9') pri from item where ${ASKED}),
defect as (select capability, id, coalesce(nullif(upper(pri), ''), 'P9') pri from item where ${DEFECT}),
one as (select capability, id, min(holds) holds, ${HELD_BY} held_by from pin group by capability, id),
work as (select capability, count(*) asked, sum(state = 'closed') delivered, sum(state <> 'closed') open, min(case when state <> 'closed' then pri end) open_pri from asked group by capability),
ill as (select capability, sum(pri in ('P0', 'P1')) urgent, sum(pri = 'P0') p0, sum(pri not in ('P0', 'P1')) lesser from defect group by capability),
held as (select capability, count(*) pins, sum(holds = 0) failing, sum(holds is null) unknown, sum(held_by = 'run') ran, sum(held_by = 'provider') vouched from one group by capability),
judged as (select k.id, k.title, k.section,
  case when coalesce(h.failing, 0) > 0 then 'failing' when coalesce(i.urgent, 0) > 0 then 'urgent' when k.status = 'retired' and coalesce(w.open, 0) = 0 then 'retired' when coalesce(w.asked, 0) = 0 then 'quiet' when w.delivered = 0 then 'unstarted'
    when w.open > 0 then 'partial' when coalesce(h.pins, 0) = 0 or h.unknown > 0 then 'untested' else 'ready' end state,
  coalesce(w.asked, 0) asked, coalesce(w.delivered, 0) delivered, coalesce(w.open, 0) open, coalesce(i.urgent, 0) urgent, coalesce(i.p0, 0) p0, coalesce(i.lesser, 0) lesser_defects,
  coalesce(h.pins, 0) pins, coalesce(h.failing, 0) failing, coalesce(h.unknown, 0) unknown, coalesce(h.ran, 0) ran, coalesce(h.vouched, 0) vouched, coalesce(w.open_pri, 'P9') open_pri
  from capability k left join work w on w.capability = k.id left join ill i on i.capability = k.id left join held h on h.capability = k.id)
select j.id, title, section, state, asked, delivered, open, urgent, lesser_defects, pins, failing, unknown, ran, vouched, u.ids urgent_ids, f.ids failing_ids, o.ids open_ids
from judged j left join ${IDS("defect", "pri in ('P0', 'P1')")} u on u.capability = j.id left join ${IDS("(select capability, id, '' pri from one where holds = 0)")} f on f.capability = j.id
left join ${IDS("asked", "state <> 'closed'")} o on o.capability = j.id
order by instr('failing urgent partial unstarted untested ready quiet retired', state), p0 desc, urgent desc, failing desc, open_pri, open desc, asked desc, j.id`,
  },
  "readiness-unplaced": {
    description: "what would count toward readiness if a capability claimed it: items asked for, and open defects, that name none the feature map has",
    sql: `select id, pri, state, kind, what from item where coalesce(capability, '') not in (select id from capability) and ((${ASKED}) or (${DEFECT}))
order by state = 'closed', coalesce(nullif(upper(pri), ''), 'P9'), length(id), id`,
  },
  "readiness-count": {
    description: "how many defects are open, and of what was asked for how much is open and how much delivered",
    sql: `select (select count(*) from item where ${DEFECT}) defects, count(case when state <> 'closed' then 1 end) features, count(case when state = 'closed' then 1 end) delivered from item where ${ASKED}`,
  },
  "readiness-open": {
    description: "what is open of one facet ($facet: defects or features), as readiness counts it, the most pressing first",
    params: { facet: "defects" },
    sql: `select id, pri, state, kind, what from item where state <> 'closed' and (($facet = 'defects' and ${DEFECT}) or ($facet = 'features' and ${ASKED}))
order by coalesce(nullif(upper(pri), ''), 'P9'), length(id), id`,
  },
  "readiness-debt": {
    description: "the items of the debt facet, the open ones first",
    sql: `select id, pri, state, what, state not in ('closed', 'held') open from item where facet = 'debt' order by open desc, coalesce(nullif(upper(pri), ''), 'P9'), length(id), id`,
  },
  "readiness-items": {
    description: "what is open in one capability ($id): defects first",
    sql: `select id, pri, state, kind, facet, what from item where capability = $id and state <> 'closed' and kind <> 'initiative'
order by coalesce(facet = 'defects', 0) desc, state = 'held', coalesce(nullif(upper(pri), ''), 'P9'), length(id), id`,
  },
  "readiness-pins": {
    description: "the pins of one capability ($id), and by what each holds; the failing first",
    sql: `select id, claim, min(holds) holds, ${HELD_BY} held_by, max(fault) fault, group_concat(spec || ' › ' || test, ' · ') proofs from pin where capability = $id group by id order by coalesce(min(holds), 0.5), id`,
  },
};
