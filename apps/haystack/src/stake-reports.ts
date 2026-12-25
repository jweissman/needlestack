// What the changes of this checkout reach (NS-709, NS-772). Gold: SQL over silver's tables, and nothing here collects, opens or reads anything.

import type { Gold } from "./gold.ts";

/**
 * Each spec recorded as reading a changed file, or as looking through names that one of them adds to or takes from.
 * `cross join` keeps the order: the changed files first, each looked up in what was read. SQLite would write out every pair of a spec and a file it read
 * first, two million of them in a real adopter, and took 280 ms for what takes 3 (NS-774).
 */
const HIT = `hit as (select r.spec, c.path from changed c cross join reads r on r.path = c.path where r.how = 'file'
union select r.spec, c.path from changed c cross join reads r on c.path glob r.path where r.how = 'list' and c.how <> 'M'`;

/**
 * Those, and each spec whose whole record no longer holds for something that is no changed file (NS-884): what git says, the environment, a file that came with
 * a merge, a run that failed on these files. It has no path; `why` says what it was. Left out, it would be taken for proved.
 */
export const DUE = `${HIT}), due as (select spec, path, null why from hit union all
select file, null, case when state = 'failed' then 'its last run, on these files, failed' else substr(why, 10) || ' changed' end
from spec where record = 'whole' and (state = 'failed' or why glob 'changed: *') and file not in (select spec from hit)`;

/** What is recorded of each spec, and which of these changes it is due for ($changed: each path, and how), or what else: hs assess, given a base of its own. */
export const RECORDED = `with changed as materialized (select key path, value how from json_each($changed)), ${DUE}), first as (select spec, min(path) path, min(why) apart from due group by spec)
select s.file, s.state, s.record, s.why, f.path because, f.apart from spec s left join first f on f.spec = s.file`;

/** A spec by its name, as the test runners find them. */
const SPEC = (path: string) => `(${path} glob '*[._]test.[a-z]*' or ${path} glob '*[._]spec.[a-z]*' or ${path} glob '*_test.py' or '/' || ${path} glob '*/test_*.py')`;

export const STAKE_REPORTS = {
  "at-stake": {
    description: "what your changes since the trunk reach: each spec recorded as reading a changed file, or whose record fails to hold for another reason (why), and the pins it proves",
    returns: { spec: "text", state: "text?", capability: "text?", claim: "text?", because: "text?", files: "number", why: "text?" },
    sql: `with ${DUE})
select h.spec, s.state, p.capability, p.claim, min(h.path) because, count(distinct h.path) files, min(h.why) why from due h
left join spec s on s.file = h.spec left join pin p on p.spec = h.spec group by h.spec, p.id order by p.id is null, p.capability, h.spec`,
  },
  reached: {
    description: "each spec your changes since the trunk reach: those recorded as reading a changed file, changed specs themselves, and those whose record fails to hold for another reason (why); and whether it must run",
    returns: { spec: "text", state: ["proved", "failed", "must run"], because: "text?", files: "number", why: "text?" },
    sql: `with ${DUE} union all select path, path, null from changed where how <> 'D' and ${SPEC("path")})
select h.spec, coalesce(s.state, 'must run') state, min(h.path) because, count(distinct h.path) files, case when min(h.path) is null then min(h.why) end why from due h left join spec s on s.file = h.spec
where h.spec not in (select path from changed where how = 'D') group by h.spec order by files desc, h.spec`,
  },
  near: {
    description: "each spec by how few imports it stands from what you changed ($reach at most), then by its kept time: 0 is a changed spec, 1 one that imports a changed file, names it by its path or is recorded as reading it",
    returns: { spec: "text", far: "number", ms: "number?", state: ["proved", "failed", "must run"], lane: "text?" },
    params: { reach: 8 },
    sql: `with recursive ${HIT}), walk(path, far) as (select path, 0 from changed where how <> 'D' union select spec, 1 from hit
union select l.from_path, w.far + 1 from walk w cross join leads l on l.to_path = w.path where l.how <> 'types' and w.far < $reach),
best as (select path, min(far) far from walk group by path)
select b.path spec, b.far, coalesce(t.ms, s.ms) ms, coalesce(s.state, 'must run') state, t.lane from best b left join spec_time t on t.file = b.path left join spec s on s.file = b.path
where ${SPEC("b.path")} and b.path not in (select path from changed where how = 'D') order by b.far, coalesce(t.ms, s.ms) is null, 3, b.path`,
  },
  "changed-files": {
    description: "each file changed since the trunk, and how many specs are recorded as reading it: none means that no record says what it reaches",
    returns: { path: "text", how: "text", specs: "number" },
    sql: `select c.path, c.how, (select count(distinct r.spec) from reads r where r.how = 'file' and r.path = c.path) specs from changed c order by specs, c.path`,
  },
} as const satisfies Record<string, Gold>;
