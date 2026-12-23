// How old the open work is, and how fast work moves (NS-745, NS-67). Gold: SQL over silver's tables, and nothing here collects, opens or reads anything.

import type { ReportConfig } from "../../../packages/protocol/src/index.ts";

export const FLOW_REPORTS: Record<string, ReportConfig> = {
  /**
   * An item was filed on a day the register's history saw it appear. Where that history began later, or a provider keeps the register, a commit on the
   * trunk that names the item shows it was there by then; and so does one that names a higher number of its series, since numbers are given in order.
   * So `opened` is a day only where `how` is filed. Otherwise it is the latest day the item can have been opened on, and the age is at least that.
   */
  "item-ages": {
    description: "open items, oldest first: the day each was opened (how: filed), or the latest day it can have been, from the first commit that names it (named) or a higher number of its series (numbered)",
    params: {},
    sql: `with born as (select item, min(datetime(at)) at from item_event where change = 'created' group by item),
named as (select item, min(at) at from (select item, datetime(at) at from item_commit union all select item, datetime(at) from item_event) group by item),
one as (select i.id, i.pri, i.kind, i.state, i.what, b.at filed, n.at named, rtrim(i.id, '0123456789') series, cast(substr(i.id, length(rtrim(i.id, '0123456789')) + 1) as int) number
  from item i left join born b on b.item = i.id left join named n on n.item = i.id),
dated as (select *, min(coalesce(filed, named)) over (partition by series order by number desc rows between unbounded preceding and current row) numbered from one)
select id, pri, date(coalesce(filed, numbered)) opened, case when filed is not null then 'filed' when numbered is null then 'unknown' when named = numbered then 'named' else 'numbered' end how,
  cast(julianday('now') - julianday(coalesce(filed, numbered)) as int) days, what
from dated where state not in ('closed', 'held') and kind <> 'initiative' order by coalesce(filed, numbered) is null, coalesce(filed, numbered), id`,
  },
  /**
   * A week the register's history does not reach has no openings or closings (null, never 0); in the one where it begins they are at least so many.
   * What was open at a week's end is counted back from what is open now, so it holds where the history began with items already there.
   * `in_commits` needs only git: the items that a commit's subject led with.
   */
  "weekly-flow": {
    description: "the last $weeks weeks, newest first: items opened and closed, open at the week's end, the median days from filed to closed, and items that a commit led with (known: whole, part or none of the week is in the register's history)",
    params: { weeks: 6 },
    sql: `with recursive week(k, a, b) as (select 0, date('now', '-6 days'), date('now', '+1 day') union all select k + 1, date(a, '-7 days'), a from week where k + 1 < $weeks),
moved as materialized (select item, change, from_state, to_state, datetime(at) at from item_event where kind <> 'initiative'),
began as (select date(min(at)) d from moved),
born as materialized (select item, min(at) at from moved where change = 'created' group by item),
shut as materialized (select m.item, m.at, julianday(m.at) - julianday(b.at) days from moved m left join born b on b.item = m.item where m.to_state = 'closed' and m.change in ('created', 'state')),
said as (select w.*, case when w.a >= d then 'whole' when w.b > d then 'part' else 'none' end known from week w cross join began)
select a week, known, case when known <> 'none' then (select count(*) from moved where change = 'created' and at >= a and at < b) end opened,
  case when known <> 'none' then (select count(distinct item) from shut where at >= a and at < b) end closed,
  case when known <> 'none' then (select count(*) from item where state not in ('closed', 'held') and kind <> 'initiative')
    - (select coalesce(sum(coalesce(to_state not in ('closed', 'held'), 0) - coalesce(from_state not in ('closed', 'held'), 0)), 0) from moved where at >= b) end open_at_end,
  (select round(avg(days), 1) from (select days, row_number() over (order by days) n, count(*) over () all_of from shut where at >= a and at < b and days is not null) where n in ((all_of + 1) / 2, (all_of + 2) / 2)) median_days_to_close,
  (select count(distinct item) from item_commit where leads and datetime(at) >= a and datetime(at) < b) in_commits
from said order by k`,
  },
};
