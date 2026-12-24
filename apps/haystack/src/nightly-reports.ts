// The Kyrie lead's question, exactly (NS-740, docs/decisions/2026-12-23-silver-is-the-reference.md): the spec files that were red, and cost over five
// seconds, in each of the last three nightly runs. Gold: SQL over silver's tables, and nothing here collects, opens or reads anything.

import type { Gold } from "./gold.ts";

/** The runs a report over nights is about, and the ones its coverage speaks of (fact-reports.ts `caveats`): the newest $runs of one workflow, event and branch, each by its latest attempt. */
export const NIGHTS = `tried as (select *, row_number() over (partition by run order by attempt desc) k from ci_run where event = $event and path in ($workflow, '.github/workflows/' || $workflow)),
night as (select key, run, at, sha, conclusion, reports, observed_at from tried where k = 1 and branch = coalesce(nullif($branch, ''), (select branch from tried where k = 1 order by at desc, run desc limit 1)) order by at desc, run desc limit $runs)`;

export const NIGHTLY_REPORTS = {
  /**
   * The runs are chosen first, before anything is known of their tests: the newest $runs of one workflow, event and branch, each by its latest attempt.
   * Then each file has, for each of them, one of three answers: slow and red, not, or not known. One "not" rules it out; all "yes" confirm it.
   * What makes an answer not known: no results of that run, or none of that file; a time that is not the file's own, or two that disagree about the
   * limit; a report from before the attempt it is listed with. A `run` line for each chosen run says which they were and what it could not show.
   */
  "slow-reds": {
    description: "spec files red and over $seconds seconds in each of the last $runs runs of a workflow: confirmed, or cannot tell and why; then the runs asked ($branch: the newest one's unless given)",
    returns: { verdict: ["confirmed", "cannot tell", "run"], file: "text", took_s: "text", runs: "text", commits: "text", why: "text" },
    params: { workflow: "nightly.yml", event: "schedule", branch: "", runs: 3, seconds: 5 },
    sql: `with ${NIGHTS},
seen as (select n.key, f.file, max(f.failed > 0) red, max(f.earlier) earlier, sum(f.timed is not 'suite') untimed, min(f.ms) low, max(f.ms) high from night n join test_file f on f.run = n.key group by n.key, f.file),
asked as (select c.file, n.key, n.at, n.run, n.sha, n.reports, s.high, s.file is not null here, s.earlier, case when s.earlier = 0 then s.red end red,
  case when s.earlier <> 0 or s.untimed > 0 then null when s.low > $seconds * 1000 then 1 when s.high <= $seconds * 1000 then 0 end slow
  from (select distinct file from seen where red and not earlier) c cross join night n left join seen s on s.key = n.key and s.file = c.file),
said as (select *, case when red = 0 or slow = 0 then 0 when red = 1 and slow = 1 then 1 end yes, case when red = 0 or slow = 0 or (red = 1 and slow = 1) then null
  when not here and reports <> 'kept' then 'no results of ' when not here then 'not in the results of ' when earlier then 'only an earlier attempt''s report in ' else 'its own time is not known in ' end || key gap from asked order by file, at desc, run desc),
judged as (select file, sum(yes) yes, group_concat(coalesce(round(high / 1000, 1), '?'), ' ') took_s, group_concat(key, ' ') runs, group_concat(substr(sha, 1, 9), ' ') commits, group_concat(gap, '; ') why, max(at) at from said group by file having coalesce(sum(yes = 0), 0) = 0)
select verdict, file, took_s, runs, commits, why from (
select case when yes = $runs then 0 else 1 end o, case when yes = $runs then 'confirmed' else 'cannot tell' end verdict, file, took_s, runs, commits,
  coalesce(why, '') || case when (select count(*) from night) < $runs then case when why is null then '' else '; ' end || 'only ' || (select count(*) from night) || ' of ' || $runs || ' runs are mirrored' else '' end why, at from judged
union all select 2, 'run', '', '', key, substr(sha, 1, 9), case when reports <> 'kept' then 'no results: ' || reports
  when conclusion = 'failure' and not exists (select 1 from seen s where s.key = night.key and s.red) then 'failed, with every published test passing: what failed published no report' else '' end, at from night)
order by o, file, at desc`,
  },
  "proves-now": {
    description: "the pins that spec files prove in this checkout now, with the unclosed items of their capability ($files: a JSON list of paths)",
    returns: { spec: "text", pin: "text", claim: "text", capability: "text", items: "text" },
    // The items are gathered once for all capabilities: a look through the register for each pin was 42 ms of hs repo at-stake's 380 (NS-787).
    sql: `with undone as materialized (select capability, group_concat(id, ' ') items from (select capability, id from item where state <> 'closed' order by capability, id) group by capability)
select distinct p.spec, p.id pin, p.claim, p.capability, coalesce(u.items, '') items from pin p left join undone u on u.capability = p.capability
where p.spec in (select value from json_each($files)) order by p.spec, p.id`,
  },
} as const satisfies Record<string, Gold>;
