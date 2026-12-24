// How old the open work is, and how fast work moves (NS-745, NS-67). Gold: SQL over silver's tables, and nothing here collects, opens or reads anything.

import type { Gold } from "./gold.ts";

export const FLOW_REPORTS = {
  /**
   * An item was filed on the day the register's history saw it appear. Two things are bounds and not days (NS-751): being there when that history begins
   * (a register just adopted, moved, or cut short by a shallow clone), and a commit on the trunk that names the item before it was filed, or where
   * no filing is known. There `opened` is the latest day it can have been, and the age is at least that.
   * `around` is a guess, and no bound: the first sign of a higher number of its series. Numbers can be handed out in blocks (hs lease ids).
   */
  "item-ages": {
    description: "open items, oldest first: the day each was opened (how: filed), or the latest day it can have been: it was there when the register's history begins (present), or a commit names it (named). around: a guess from the higher numbers of its series, where nothing else is known",
    returns: { id: "text", pri: "text?", opened: "text?", how: ["filed", "present", "named", "unknown"], days: "number?", around: "text?", what: "text" },
    params: {},
    sql: `with start as (select sha from item_event where change in ('created', 'there') order by datetime(at), change desc, rowid limit 1),
born as (select item, min(datetime(at)) at, min(sha = (select sha from start)) there from item_event where change in ('created', 'there') group by item),
named as (select item, min(at) at from (select item, datetime(at) at from item_commit union all select item, datetime(at) from item_event) group by item),
one as (select i.id, i.pri, i.kind, i.state, i.what, b.at filed, b.there, min(coalesce(n.at, b.at), coalesce(b.at, n.at)) at, rtrim(i.id, '0123456789') series, cast(substr(i.id, length(rtrim(i.id, '0123456789')) + 1) as int) number
  from item i left join born b on b.item = i.id left join named n on n.item = i.id),
dated as (select *, min(at) over (partition by series order by number desc rows between unbounded preceding and current row) later from one)
select id, pri, date(at) opened, case when at is null then 'unknown' when filed is null or date(at) < date(filed) then 'named' when there then 'present' else 'filed' end how,
  cast(julianday('now') - julianday(at) as int) days, case when at is null then date(later) end around, what
from dated where state not in ('closed', 'held') and kind <> 'initiative' order by at is null, at, later is null, later, id`,
  },
  /**
   * Open here is not closed, so held work is in it, and `held` says how much of it that is: opened - closed is then what open changed by (NS-751).
   * An item reopened is opened again. What was there when the register's history begins was not opened then, nor closed.
   * A week that history does not reach has no openings or closings (null, never 0); in the one where it begins they are at least so many.
   * What was open at a week's end is counted back from what is open now. `in_commits` needs only git: the items that a commit's subject led with.
   * `ids`, a JSON list, asks it of those items alone, as a mission does of its scope (NS-756); `days` is how much of the week the history covers.
   */
  "weekly-flow": {
    description: "the last $weeks weeks, newest first: items (or those of $ids) opened (reopened among them) and closed, those not closed at the week's end and how many of them were held, the median days from filed to closed, and items that a commit led with (known: whole, part or none of the week is in the register's history, and days: how many of them are)",
    returns: { week: "text", known: ["whole", "part", "none"], days: "number?", opened: "number?", reopened: "number?", closed: "number?", unclosed_at_end: "number?", held_at_end: "number?", median_days_to_close: "number?", in_commits: "number" },
    params: { weeks: 6, ids: "" },
    sql: `with recursive week(k, a, b) as (select 0, date('now', '-6 days'), date('now', '+1 day') union all select k + 1, date(a, '-7 days'), a from week where k + 1 < $weeks),
start as (select sha from item_event where change in ('created', 'there') order by datetime(at), change desc, rowid limit 1),
moved as materialized (select item, change, from_state, to_state, datetime(at) at, change in ('created', 'there') and sha = (select sha from start) there from item_event where kind <> 'initiative' and change in ('created', 'there', 'state') and ($ids = '' or item in (select value from json_each(nullif($ids, ''))))),
began as (select date(min(datetime(at))) d from item_event where kind <> 'initiative' and change in ('created', 'there', 'state')),
born as materialized (select item, min(at) at from moved where change = 'created' group by item having max(there) = 0),
shut as materialized (select m.item, m.at, julianday(m.at) - julianday(b.at) days from moved m left join born b on b.item = m.item where not m.there and m.to_state = 'closed' and coalesce(m.from_state, '') <> 'closed'),
now_open as (select count(*) n, coalesce(sum(state = 'held'), 0) held from item where state <> 'closed' and kind <> 'initiative' and ($ids = '' or id in (select value from json_each(nullif($ids, ''))))),
said as (select w.*, case when w.a > d then 'whole' when w.b > d then 'part' else 'none' end known from week w cross join began)
select a week, known, case when known <> 'none' then cast(julianday(b) - julianday(max(a, (select d from began))) as int) end days, case when known <> 'none' then (select count(*) from moved where not there and at >= a and at < b and (change = 'created' or from_state = 'closed')) end opened,
  case when known <> 'none' then (select count(*) from moved where not there and at >= a and at < b and change = 'state' and from_state = 'closed') end reopened,
  case when known <> 'none' then (select count(*) from shut where at >= a and at < b) end closed,
  case when known <> 'none' then (select n from now_open) - (select coalesce(sum((to_state <> 'closed') - coalesce(from_state <> 'closed', 0)), 0) from moved where at >= b) end unclosed_at_end,
  case when known <> 'none' then (select held from now_open) - (select coalesce(sum((to_state = 'held') - coalesce(from_state = 'held', 0)), 0) from moved where at >= b) end held_at_end,
  (select round(avg(days), 1) from (select days, row_number() over (order by days) n, count(*) over () all_of from shut where at >= a and at < b and days is not null) where n in ((all_of + 1) / 2, (all_of + 2) / 2)) median_days_to_close,
  (select count(distinct item) from item_commit where leads and datetime(at) >= a and datetime(at) < b and ($ids = '' or item in (select value from json_each(nullif($ids, ''))))) in_commits
from said order by k`,
  },
  /**
   * What reached the trunk since a moment (NS-807), whoever landed it. The commits are git's, so they are whole. What was closed is the register's
   * history: a provider's is what was kept of it, so there, and where the history begins later, `exact` is 0 and the count is at least so many.
   */
  "trunk-since": {
    description: "since $since (an ISO time): commits on the trunk, items their subjects name, and items closed (exact 0: at least so many, since the register's history does not reach all of it)",
    returns: { commits: "number", named: "number", closed: "number", ids: "text", exact: "number" },
    params: { since: "" },
    sql: `with shut as (select item, max(datetime(at)) at from item_event where kind <> 'initiative' and change = 'state' and to_state = 'closed' and coalesce(from_state, '') <> 'closed' and datetime(at) >= datetime($since) group by item)
select (select count(*) from trunk_commit where datetime(at) >= datetime($since)) commits,
  (select count(distinct item) from item_commit where datetime(at) >= datetime($since)) named,
  (select count(*) from shut) closed, (select json_group_array(item) from (select item from shut order by at desc, 1 limit 6)) ids,
  (select coalesce(min(source) = 'git:register' and max(source) = 'git:register' and min(datetime(at)) <= max(datetime($since), (select min(datetime(at)) from trunk_commit)), 0) from item_event) exact`,
  },
} as const satisfies Record<string, Gold>;
