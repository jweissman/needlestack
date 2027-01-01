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

/** What is recorded of each spec, which of these changes it is due for ($changed: each path, and how), or what else, and all of them that it opened: hs assess, given a base of its own. */
export const RECORDED = `with changed as materialized (select key path, value how from json_each($changed)), ${DUE}), first as (select spec, min(path) path, min(why) apart from due group by spec),
opened as (select r.spec, json_group_array(c.path) files from changed c cross join reads r on r.path = c.path where r.how = 'file' group by r.spec)
select s.file, s.state, s.record, s.why, f.path because, f.apart, o.files opened, s.ms from spec s left join first f on f.spec = s.file left join opened o on o.spec = s.file`;

/** A spec by its name, as the test runners find them: source-reads.ts isTestFile, which source-reads.test.ts holds it to. */
export const SPEC = (path: string) => {
  const name = `replace(${path}, rtrim(${path}, replace(${path}, '/', '')), '')`; // what follows the last slash: a glob's * runs across one
  return `(${name} glob '*[._]test.?*' or ${name} glob '*[._]spec.?*' or ${name} glob 'test_?*.py')`;
};

/** The path of what a test is named for, beside it: a.test.ts, a_spec.rb and test_a.py are the tests of a.ts, a.rb and a.py. */
export const TESTED = (path: string) => [[".test.", "."], [".spec.", "."], ["_test.", "."], ["_spec.", "."], ["/test_", "/"]].reduce((p, [mark, plain]) => `replace(${p}, '${mark}', '${plain}')`, path);

/** A test's name with one separator, as test-ends.ts plainName has it: a run, a map and a provider each join a describe and its test their own way, and unittest a class and its method by a dot. */
const PLAIN = (name: string) => `case when instr(${name}, ' ') = 0 and ${name} glob '?*.test*' then replace(${name}, '.test', ' test') else replace(replace(${name}, ' > ', ' '), ' › ', ' ') end`;

/** Whether the pinned name `pin` is the test `test`: the same, or a template (\`works on \${x}\`) that begins, and with one blank ends, as it does. */
const IS_TEST = (pin: string, test: string) => `(${pin} = ${test} or (instr(${pin}, '${"$"}{') > 0 and substr(${test}, 1, instr(${pin}, '${"$"}{') - 1) = substr(${pin}, 1, instr(${pin}, '${"$"}{') - 1)
  and (length(${pin}) - length(replace(${pin}, '${"$"}{', '')) > 2 or ${test} like '%' || replace(replace(substr(${pin}, instr(${pin}, '}') + 1), '%', '_'), '\\', '_'))))`;

export const STAKE_REPORTS = {
  "behind-failures": {
    description: "what else is known of tests that failed ($tests: a JSON list of {spec, test}): each claim they prove, with its capability and items; and how often the test failed before $before, as CI, the landings and the runs here keep it, with the branches CI saw it on, the newest first",
    returns: { spec: "text", test: "text", part: ["claim", "before"], says: "text", about: "text", items: "text", times: "number", at: "text", branches: "text" },
    params: { before: "9999-12-31" },
    sql: `with asked as materialized (select distinct value ->> 'spec' spec, value ->> 'test' test, ${PLAIN("value ->> 'test'")} plain from json_each($tests)),
red as (select a.spec, a.test, r.at, 'in CI' place, r.branch from asked a join test_file f on f.file = a.spec join test_case c on c.test_file = f.id and c.status = 'failed' and ${PLAIN("c.name")} = a.plain join ci_run r on r.key = f.run
union select a.spec, a.test, l.at, 'in a landing, and passed alone', '' from asked a join landing_flake f on f.file = a.spec and ${PLAIN("f.test")} = a.plain join landing l on l.key = f.landing
union select a.spec, a.test, r.at, 'here', '' from asked a join reading r on r.kind in ('pin', 'test') and r.holds = 0 and substr(r.name, 1, length(a.spec) + 3) = a.spec || ' › ' and ${PLAIN("substr(r.name, length(a.spec) + 4)")} = a.plain
union select a.spec, a.test, r.at, 'here', '' from receipt r join json_each(r.digest, '$.failed') j join asked a on a.spec = j.value ->> 'spec' and a.plain = ${PLAIN("j.value ->> 'test'")} where r.status = 'failed' and r.capability glob 'repo:*'),
earlier as (select *, count(*) over (partition by spec, test) times, row_number() over (partition by spec, test order by julianday(at) desc) n from red where julianday(at) < julianday($before)),
wheres as (select spec, test, group_concat(branch, ' ') branches from (select spec, test, branch from earlier where branch <> '' group by spec, test, branch order by max(julianday(at)) desc) group by spec, test)
select spec, test, part, says, about, items, times, at, branches from (
select distinct 1 o, a.spec, a.test, 'claim' part, p.claim says, p.capability about, coalesce((select group_concat(item, ' ') from (select distinct item from proves v where v.pin = p.id order by item)), '') items, 1 times, '' at, '' branches
  from asked a join pin p on p.spec = a.spec and ${IS_TEST(PLAIN("p.test"), "a.plain")}
union all select 2, e.spec, e.test, 'before', e.place, '', '', e.times, e.at, coalesce(w.branches, '') from earlier e left join wheres w on w.spec = e.spec and w.test = e.test where e.n = 1) order by spec, test, o, about, says`,
  },
  "test-runs": {
    description: "how tests ($tests: a JSON list of {spec, test}) ended in each branch's CI runs, from $days before $before on, or before the newest run kept if that is older: the newest run of each branch that failed, before $before, and the newest that passed",
    returns: { spec: "text", test: "text", branch: "text", sha: "text", run: "number", at: "text", status: ["failed", "passed"] },
    params: { before: "9999-12-31", days: 1 },
    sql: `with asked as materialized (select distinct value ->> 'spec' spec, value ->> 'test' test, ${PLAIN("value ->> 'test'")} plain from json_each($tests)),
ran as (select a.spec, a.test, r.branch, r.sha, r.run, r.at, min(c.status) status from asked a join test_file f on f.file = a.spec join ci_run r on r.key = f.run
  join test_case c on c.test_file = f.id and c.status in ('failed', 'passed') and ${PLAIN("c.name")} = a.plain
  where coalesce(f.earlier, 0) = 0 and julianday(r.at) >= min(julianday($before), (select max(julianday(at)) from ci_run)) - $days group by a.spec, a.test, r.key),
newest as (select *, row_number() over (partition by spec, test, branch, status order by julianday(at) desc, run desc) n from ran where status = 'passed' or julianday(at) < julianday($before))
select spec, test, branch, sha, run, at, status from newest where n = 1 order by spec, test, status, julianday(at) desc, branch`,
  },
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
  "lately-red": {
    description: "each spec file that failed in a CI run mirrored here: in how many, the last of them, and its weight: each failure counts 1, and less by its age before the newest run ($days days: a half)",
    returns: { spec: "text", times: "number", at: "text", weight: "number", ms: "number?", state: ["proved", "failed", "must run"], lane: "text?" },
    params: { days: 1 },
    sql: `with newest as materialized (select max(julianday(at)) t from ci_run),
red as (select f.file, f.run, r.at, max(f.ms) ms from test_file f join ci_run r on r.key = f.run where f.failed > 0 group by f.file, f.run)
select r.file spec, count(*) times, max(r.at) at, sum(1 / (1 + (n.t - julianday(r.at)) / $days)) weight, coalesce(t.ms, s.ms, max(r.ms)) ms, coalesce(s.state, 'must run') state, t.lane
from red r cross join newest n left join spec_time t on t.file = r.file left join spec s on s.file = r.file group by r.file order by weight desc, spec`,
  },
  "changed-files": {
    description: "each file changed since the trunk, and how many specs are recorded as reading it: none means that no record says what it reaches",
    returns: { path: "text", how: "text", specs: "number" },
    sql: `select c.path, c.how, (select count(distinct r.spec) from reads r where r.how = 'file' and r.path = c.path) specs from changed c order by specs, c.path`,
  },
} as const satisfies Record<string, Gold>;
