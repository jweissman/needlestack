// Questions of the warehouse (NS-660, docs/decisions/2026-12-21-a-warehouse-of-facts.md point 5): one SELECT, asked on a
// read-only connection. Read-only is not enough by itself: SQLite would still ATTACH another file, VACUUM INTO a new one,
// drop a second statement without a word and read a parameter nobody gave as null. So each is refused here, by name.

import { Database } from "bun:sqlite";
import type { ReportConfig } from "../../../packages/protocol/src/config.ts";
import { CONTEXT_REPORTS } from "./context-reports.ts";
import type { Coverage, Value } from "./gold.ts";
import { NIGHTS } from "./nightly-reports.ts";
import { GOLD } from "./plans.ts";
import { READINESS_REPORTS } from "./readiness-reports.ts";

export class QuestionError extends Error {}

/** The SQL with its strings, quoted names and comments blanked, same length: what is left is the statement itself. */
function bare(sql: string): string {
  return sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, (m) => " ".repeat(m.length));
}

export const parametersOf = (sql: string): string[] => [...new Set([...bare(sql).matchAll(/\$([a-z_]\w*)/gi)].map((m) => m[1]!))];

export type { Value };
export interface Answer { columns: string[]; rows: Record<string, unknown>[] }

/** Refuses what is not one read-only question. The words of a string or a comment are not looked at. */
export function checked(sql: string): void {
  const code = bare(sql).trim().replace(/;\s*$/, "");
  if (!/^(select|with|values)\b/i.test(code)) throw new QuestionError("a question is one SELECT (it may start with WITH or VALUES)");
  if (code.includes(";")) throw new QuestionError("one statement at a time");
  if (/[?@]|(^|[^:]):[a-z_]/i.test(code)) throw new QuestionError("write a parameter as $name");
}

export interface Reader {
  ask(sql: string, params?: Record<string, Value>): Answer;
  /** More tables of what is so now, beside those there (a plan reads a relation when a step comes to it). */
  fill(f: (db: Database) => void): void;
  close(): void;
}

/**
 * One connection, read-only by its mode and by a pragma, that sees one state of the file from its first question to its last: what is committed
 * meanwhile is for the next reader (NS-735). `fill` makes the tables of what is so now beside it, once for all its questions.
 */
export function reader(path: string, fill?: (db: Database) => void): Reader {
  const db = new Database(path, path === ":memory:" ? undefined : { readonly: true }); // in memory: a question of what is so now alone
  try {
    db.run("pragma busy_timeout = 5000"); // another question may be bringing the file up to date (NS-715)
    db.run("begin");
    db.query("select count(*) from main.sqlite_master").get(); // a transaction's state is that of its first read
    fill?.(db);
    db.run("pragma query_only = on"); // the tables beside the file could be written otherwise
  } catch (e) {
    if (db.inTransaction) db.run("rollback");
    db.close();
    throw new QuestionError((e as Error).message);
  }
  return {
    // Ended here: a statement still in memory keeps a closed connection, and with it a transaction's lock, until it is collected.
    close: () => (db.run("rollback"), db.close()),
    fill(f) {
      db.run("pragma query_only = off");
      f(db);
      db.run("pragma query_only = on");
    },
    ask(sql, params = {}) {
      checked(sql);
      const wanted = parametersOf(sql);
      const missing = wanted.filter((n) => params[n] === undefined);
      if (missing.length) throw new QuestionError(`no value for ${missing.map((n) => `$${n}`).join(", ")} (give ${missing.map((n) => `${n}=VALUE`).join(" ")})`);
      const extra = Object.keys(params).filter((n) => !wanted.includes(n));
      if (extra.length) throw new QuestionError(`the question has no $${extra[0]}${wanted.length ? ` (it takes ${wanted.join(", ")})` : ""}`);
      try {
        const q = db.query(sql);
        const rows = q.all(Object.fromEntries(wanted.map((n) => [`$${n}`, params[n]!])) as never) as Record<string, unknown>[];
        return { columns: [...q.columnNames], rows };
      } catch (e) {
        throw new QuestionError((e as Error).message);
      }
    },
  };
}

/** One question, with a reader of its own. */
export function ask(path: string, sql: string, params: Record<string, Value> = {}, fill?: (db: Database) => void): Answer {
  const r = reader(path, fill);
  try {
    return r.ask(sql, params);
  } finally {
    r.close();
  }
}

/** `name=value` words. A value that is a whole number or a decimal is a number, so it compares as one. */
export function given(words: string[]): Record<string, Value> {
  return Object.fromEntries(words.map((w) => {
    const m = /^([a-z_]\w*)=([\s\S]*)$/i.exec(w);
    if (!m) throw new QuestionError(`"${w}" is not NAME=VALUE`);
    return [m[1]!, /^-?\d+(\.\d+)?$/.test(m[2]!) ? Number(m[2]) : m[2]!];
  }));
}

/** The last $runs recorded runs of a workflow (its file, "%" for any). Every CI report starts from these. */
const RECENT = "recent as (select key, at, sha, reports from ci_run where path like '%' || $workflow order by at desc limit $runs)";
const CI = { workflow: "%", runs: 14 };

/** What hs asks out of the box; a repository's [report.NAME] of the same name wins. */
export const REPORTS: Record<string, ReportConfig> = {
  "failing-specs": {
    description: "spec files that failed in at least $times of the last $runs runs and take over $seconds seconds",
    params: { ...CI, times: 3, seconds: 0 },
    sql: `with ${RECENT} select f.file, count(distinct f.run) failed_runs, round(max(f.ms) / 1000, 1) slowest_s, substr(max(r.at), 1, 10) last_failed
from test_file f join recent r on r.key = f.run where f.failed > 0 group by f.file
having failed_runs >= $times and slowest_s > $seconds order by failed_runs desc, slowest_s desc`,
  },
  "red-jobs": {
    description: "jobs that failed in at least $times of the last $runs runs, and whether each kept test results",
    params: { ...CI, times: 3 },
    sql: `with ${RECENT} select j.name job, count(distinct j.run) red_runs, substr(max(r.at), 1, 10) last_red
from ci_job j join recent r on r.key = j.run where j.conclusion = 'failure' group by j.name having red_runs >= $times order by red_runs desc, job`,
  },
  "slower-specs": {
    description: "spec files whose fastest of the last $recent runs is over $factor times their slowest in the runs before, and over $seconds seconds",
    params: { ...CI, recent: 3, factor: 2, seconds: 2 },
    sql: `with ${RECENT}, timed as (select key, at, row_number() over (order by at desc) n from recent where reports = 'kept'),
one as (select f.file, t.n, sum(f.ms) ms from test_file f join timed t on t.key = f.run group by f.file, t.n)
select file, round(max(case when n > $recent then ms end) / 1000, 1) before_s, round(min(case when n <= $recent then ms end) / 1000, 1) now_s
from one group by file having count(case when n <= $recent then 1 end) = $recent and now_s > $seconds and now_s > $factor * before_s order by now_s - before_s desc`,
  },
  flakes: {
    description: "tests that both passed and failed at the same commit",
    params: { ...CI, runs: 100 },
    sql: `with ${RECENT}, bad as (select f.file, c.name, r.sha from test_case c join test_file f on f.id = c.test_file join recent r on r.key = f.run where c.status = 'failed')
select b.file, b.name test, count(distinct b.sha) commits from bad b where exists
(select 1 from recent r join test_file f on f.run = r.key and f.file = b.file join test_case c on c.test_file = f.id where r.sha = b.sha and c.name = b.name and c.status = 'passed')
group by b.file, b.name order by commits desc, b.file`,
  },
  "landing-flakes": {
    description: "tests that failed in a landing's suite here and passed alone, with the load per core they failed at and what the last one said",
    sql: `select f.file, f.test, count(*) times, min(f.load) lowest_load, max(f.load) highest_load, substr(max(l.at), 1, 10) last_seen,
  (select w.why from landing_flake w join landing k on k.key = w.landing where w.file = f.file and w.test = f.test and w.why is not null order by k.at desc limit 1) why
from landing_flake f join landing l on l.key = f.landing group by f.file, f.test order by times desc, last_seen desc`,
  },
  "failing-gates": {
    description: "gates and support tasks here by how often they failed, with their usual time",
    params: { times: 1 },
    sql: `select capability, count(*) runs, sum(status = 'failed') failed, round(avg(case when execution = 'ran' then duration_ms end) / 1000, 1) mean_s, substr(max(at), 1, 10) last_run
from receipt group by capability having failed >= $times order by failed desc, capability`,
  },
  unfinished: {
    description: "commands of hs that never finished here in the last $days days: they hung, or were stopped or killed; and what the same command usually takes",
    params: { days: 30 },
    sql: `select strftime('%Y-%m-%d %H:%M', at) started_utc, command || coalesce((select ' ' || group_concat('--' || value, ' ') from json_each('["' || replace(nullif(flags, ''), ' ', '","') || '"]')), '') command,
(select round(avg(ms) / 1000, 1) from invocation u where u.command = i.command and u.flags = i.flags and u.code is not null) usually_s
from invocation i where code is null and at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || $days || ' days') order by at desc`,
  },
  commands: {
    description: "the commands run here in the last $days days, by the time spent in those the TypeScript hs answered",
    params: { days: 30 },
    sql: `select command || case when flags = '' then '' else ' --' || replace(flags, ' ', ' --') end command, count(*) runs, sum(answered = 'native') native, sum(answered = 'mcp') mcp,
round(avg(case when answered = 'typescript' then ms end)) typescript_ms, round(sum(case when answered = 'typescript' then ms else 0 end) / 1000, 1) typescript_s
from invocation where at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || $days || ' days') group by command, flags order by typescript_s desc, runs desc`,
  },
  capability: {
    description: "one capability whole: its unclosed items, and its pins with what is known of each proof ($id)",
    sql: `select 'capability' is_a, id, status state, title || ' (' || section || ')' says from capability where id = $id
union all select kind, id, trim(pri || ' ' || state), what from item where capability = $id and state <> 'closed'
union all select 'pin', p.id, s.state, p.claim || ' → ' || p.spec from pin p left join spec s on s.file = p.spec where p.capability = $id`,
  },
  item: {
    description: "one register item from first to last ($id): its changes of state, the commits that name it, its landings, its proofs' red runs in CI, and its proofs as they stand",
    sql: `with proof as (select distinct spec from proves where item = $id),
said (at, what, says, sha) as (
select at, case change when 'there' then 'there when the kept history begins' when 'created' then 'filed ' || to_state when 'state' then from_state || ' → ' || to_state else change end, what, sha from item_event where item = $id
union all select at, 'commit', subject, sha from item_commit where item = $id
union all select l.at, 'landing ' || l.status, c.branch || coalesce(' (gate ' || round(l.gate_ms / 60000, 1) || ' min)', ''), l.head from landing_change c join landing l on l.key = c.landing where c.item = $id
union all select r.at, 'red in CI', f.file || ' (' || f.failed || ' failed, ' || r.workflow || ')', r.sha from proof p join test_file f on f.file = p.spec join ci_run r on r.key = f.run where f.failed > 0
union all select null, 'now ' || coalesce(s.state, 'unproved') || ' here', p.spec || ' › ' || p.test, null from proves p left join spec s on s.file = p.spec where p.item = $id
union all select null, 'is ' || state || coalesce(' ' || pri, ''), what, null from item where id = $id)
select coalesce(substr(datetime(at), 1, 16), 'now') at, what, says, substr(sha, 1, 9) sha from said order by said.at is null, datetime(said.at), what = 'commit' desc, what like 'is %' desc, what, says`,
  },
  "broken-items": {
    description: "items with a proof that is red in CI since its last green run (of the last $runs): since when, at which commit, and what it last passed at",
    params: { ...CI, runs: 60 },
    sql: `with ${RECENT}, seen as (select f.file, r.at, r.sha, max(f.failed > 0) red from test_file f join recent r on r.key = f.run group by f.file, r.key),
green as (select file, max(at) at, sha from seen where not red group by file),
broke as (select s.file, min(s.at) at, s.sha, count(*) red_runs, g.sha passed_at from seen s left join green g on g.file = s.file where s.red and s.at > coalesce(g.at, '') group by s.file)
select distinct i.id item, trim(i.pri || ' ' || i.state) state, b.file spec, substr(b.at, 1, 10) red_since, b.red_runs, substr(b.sha, 1, 9) first_red, coalesce(substr(b.passed_at, 1, 9), 'none seen') last_green,
(select group_concat(distinct c.item) from item_commit c join item known on known.id = c.item where datetime(c.at) <= datetime(b.at) and datetime(c.at) > (select datetime(at) from green where file = b.file)) landed_between
from broke b join proves p on p.spec = b.file join item i on i.id = p.item order by red_since, spec, item`,
  },
  "item-times": {
    description: "items by the CI time of the specs that prove them: the mean of the last $recent runs beside the mean of the runs before, over $seconds seconds",
    params: { ...CI, runs: 30, recent: 5, seconds: 1 },
    sql: `with ${RECENT}, timed as (select key, row_number() over (order by at desc) n from recent where reports = 'kept'),
one as (select f.file, t.n, sum(f.ms) ms from test_file f join timed t on t.key = f.run group by f.file, t.n),
cost as (select file, avg(case when n <= $recent then ms end) now, avg(case when n > $recent then ms end) before from one group by file)
select p.item, count(*) specs, round(sum(c.now) / 1000, 1) now_s, round(sum(c.before) / 1000, 1) before_s, max(p.spec) spec
from (select distinct item, spec from proves) p join cost c on c.file = p.spec group by p.item having now_s > $seconds order by now_s desc, p.item`,
  },
  "numbers-moved": {
    description: "kept numbers (ratchet baselines, timings) that commits naming an item moved in the last $days days, largest change first ($item and $file may be patterns)",
    params: { item: "%", file: "%", days: 30, times: 1.2 },
    sql: `select c.item, n.file, n.name, n.was, n.value now, round(n.value / nullif(n.was, 0), 2) times, substr(n.at, 1, 10) at, substr(n.sha, 1, 9) sha from number_event n join item_commit c on c.sha = n.sha
where n.was is not null and n.value is not null and c.item in (select id from item) and c.item like $item and n.file like $file and n.at >= strftime('%Y-%m-%d', 'now', '-' || $days || ' days')
and (n.was = 0 or max(n.value / n.was, n.was / nullif(n.value, 0)) >= $times or n.value = 0) order by abs(n.value - n.was) desc, n.name, c.item`,
  },
  "hot-files": {
    description: "code by the defects fixed in it (commits whose subject starts with a defect's id) and how often it changes, in the last $days days ($path may be a pattern)",
    params: { days: 180, path: "%", kind: "code" },
    sql: `with fix as (select distinct c.sha, c.item from item_commit c join item i on i.id = c.item where i.facet = 'defects' and c.leads)
select f.path, f.component, f.lines, count(distinct x.item) defects_fixed, count(distinct h.sha) commits, sum(h.added + h.removed) lines_changed, substr(max(h.at), 1, 10) last_changed
from file f join file_change h on h.path = f.path left join fix x on x.sha = h.sha
where f.kind = $kind and f.path like $path and h.at >= strftime('%Y-%m-%d', 'now', '-' || $days || ' days') group by f.path order by defects_fixed desc, commits desc, f.path`,
  },
  "changes-together": {
    description: "pairs of code files that at least $times commits changed together in the last $days days, by how much of their work that is (commits over $most files are left out)",
    params: { days: 180, times: 5, most: 20, share: 0.5 },
    sql: `with small as materialized (select h.sha, h.path from file_change h join file f on f.path = h.path and f.kind = 'code' where h.at >= strftime('%Y-%m-%d', 'now', '-' || $days || ' days')
and h.sha in (select sha from file_change group by sha having count(*) between 2 and $most)), alone as materialized (select path, count(*) n from small group by path having n >= $times),
kept as materialized (select s.sha, s.path from small s join alone a on a.path = s.path)
select a.path, b.path with_path, count(*) together, round(1.0 * count(*) / min(x.n, y.n), 2) share from kept a join kept b on b.sha = a.sha and b.path > a.path
join alone x on x.path = a.path join alone y on y.path = b.path group by a.path, b.path having together >= $times and share >= $share order by together desc, share desc, a.path`,
  },
  "code-risk": {
    description: "components by where the code breaks: the mean rank of defects fixed, lines changed and few pins and tests, each for its size, over the last $days days (1 is the worst; a ranking, not a chance)",
    params: { days: 180 },
    sql: `with size as (select component, sum(case when kind = 'code' then lines else 0 end) lines from file where component is not null group by component having lines > 0),
seen as (select f.component, h.sha, h.added + h.removed moved from file_change h join file f on f.path = h.path where f.kind = 'code' and h.at >= strftime('%Y-%m-%d', 'now', '-' || $days || ' days')),
fixed as (select s.component, count(distinct c.item) n from seen s join item_commit c on c.sha = s.sha join item i on i.id = c.item where i.facet = 'defects' and c.leads group by s.component),
one as (select z.component, z.lines, coalesce((select n from fixed where component = z.component), 0) defects, coalesce((select sum(moved) from seen where component = z.component), 0) moved,
(select count(distinct p.id) from pin p join file f on f.path = p.spec where f.component = z.component) pins, (select coalesce(sum(lines), 0) from file where kind = 'test' and component = z.component) tests from size z),
each as (select component, lines, defects, 1000.0 * defects / lines defects_per_k, 1.0 * moved / lines churn, 1000.0 * pins / lines pins_per_k, 1.0 * tests / lines tests_per_line from one)
select component, lines, defects defects_fixed, round(defects_per_k, 1) per_1000, round(churn, 2) changed_per_line, round(pins_per_k, 1) pins_per_1000, round(tests_per_line, 2) tests_per_line,
round((rank() over (order by defects_per_k desc) + rank() over (order by churn desc) + rank() over (order by pins_per_k) + rank() over (order by tests_per_line)) / 4.0, 2) mean_rank from each order by mean_rank, component`,
  },
  "defect-life": {
    description: "how long defects live, by component: days from filed to closed for those closed, and the open ones, with those older than the component's median ($by capability for the feature map's parts)",
    params: { by: "component" },
    sql: `with born as (select item, min(datetime(at)) at from item_event where change = 'created' group by item), died as (select item, max(datetime(at)) at from item_event where to_state = 'closed' group by item),
life as (select coalesce(case when $by = 'capability' then i.capability else i.components end, '(none)') part, i.id, i.state = 'closed' closed, julianday(case when i.state = 'closed' then d.at else 'now' end) - julianday(b.at) days
from item i join born b on b.item = i.id left join died d on d.item = i.id where i.facet = 'defects'),
ranked as (select part, days, row_number() over (partition by part order by days) k, count(*) over (partition by part) n from life where closed and days is not null),
middle as (select part, avg(days) days, max(n) closed from ranked where k in ((n + 1) / 2, (n + 2) / 2) group by part)
select l.part, coalesce(m.closed, 0) closed, round(m.days, 1) median_days, sum(not l.closed) open, round(max(case when not l.closed then l.days end), 1) oldest_open_days,
group_concat(case when not l.closed and l.days > coalesce(m.days, 0) then l.id end, ' ') open_past_median from life l left join middle m on m.part = l.part group by l.part order by open desc, closed desc, l.part`,
  },
  "found-by": {
    description: "how defects were found, by component, and at least what share of them got past our own checks to a review, a cold trial, an issue, the owner or an adopter ($by capability for the feature map's parts)",
    params: { by: "component" },
    sql: `with told as (select coalesce(case when $by = 'capability' then capability else components end, '(none)') part, id, state, ' ' || coalesce(tags, '') || ' ' tags, lower(what) w from item where facet = 'defects'),
way as (select *, case when tags like '% found-%' then substr(tags, instr(tags, ' found-') + 7, instr(substr(tags, instr(tags, ' found-') + 7), ' ') - 1) when tags like '% review %' then 'review' end said,
case when w glob '*issue #[0-9]*' then 'issue' when w like '%(review §%' or w like '%(kernel review%' or w like '%(external review%' then 'review' when w like '%cold trial%' then 'cold-trial' when w like '%(owner,%' or w like '%(owner:%' then 'owner' end guess from told),
each as (select part, state, said, coalesce(said, guess) way from way)
select part, count(*) defects, sum(said is not null) said, sum(said is null and way is not null) from_words, sum(way is null) not_said, sum(way in ('gate', 'ci', 'agent')) by_checks,
sum(way = 'review') review, sum(way = 'cold-trial') cold_trial, sum(way = 'issue') issue, sum(way = 'owner') owner, sum(way = 'adopter') adopter,
round(100.0 * coalesce(sum(way not in ('gate', 'ci', 'agent')), 0) / count(*)) past_checks_at_least_pct from each group by part order by coalesce(sum(way not in ('gate', 'ci', 'agent')), 0) desc, defects desc, part`,
  },
  "gate-cost": {
    description: "what each gate and check cost here in the last $days days: time run, times answered from a record, and failures that passed again with the same inputs",
    params: { days: 30 },
    sql: `with r as (select *, row_number() over (partition by capability order by duration_ms) k from receipt where at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || $days || ' days')),
again as (select a.capability, count(*) n from r a where a.status = 'failed' and a.inputs is not null and exists (select 1 from r b where b.capability = a.capability and b.inputs = a.inputs and b.status = 'passed' and b.at > a.at) group by a.capability)
select r.capability, count(*) runs, sum(coalesce(execution, 'ran') <> 'ran') from_record, round(sum(case when coalesce(execution, 'ran') = 'ran' then duration_ms end) / 60000, 1) minutes,
round(avg(case when coalesce(execution, 'ran') = 'ran' then duration_ms end) / 1000, 1) mean_s, round(max(duration_ms) / 1000, 1) longest_s, sum(status = 'failed') failed, coalesce(max(g.n), 0) then_passed
from r left join again g on g.capability = r.capability group by r.capability order by minutes desc, runs desc, r.capability`,
  },
  "stale-capabilities": {
    description: "capabilities whose items changed code in at least $commits commits since any spec that pins them last changed",
    params: { commits: 5 },
    sql: `with spec_at as (select p.capability, max(datetime(h.at)) at, count(distinct p.spec) specs from pin p left join file_change h on h.path = p.spec group by p.capability),
work as (select distinct i.capability, c.sha, datetime(c.at) at from item_commit c join item i on i.id = c.item join file_change h on h.sha = c.sha join file f on f.path = h.path and f.kind = 'code' where c.leads)
select w.capability, count(distinct w.sha) commits, substr(s.at, 1, 10) specs_changed, substr(max(w.at), 1, 10) code_changed, coalesce(s.specs, 0) specs from work w join capability k on k.id = w.capability
left join spec_at s on s.capability = w.capability where w.at > coalesce(s.at, '') group by w.capability having count(distinct w.sha) >= $commits order by commits desc, w.capability`,
  },
  "pins-kept-up": {
    description: "capabilities by closed work without new proof: pins then and now, and the items closed in the last $days days beyond the pins gained (the first line is all of them)",
    params: { days: 30 },
    sql: `with t as (select strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || $days || ' days') cut),
last as (select e.*, row_number() over (partition by file, capability order by rowid desc) k from pin_event e), prior as (select e.*, row_number() over (partition by file, capability order by rowid desc) k from pin_event e, t where datetime(e.at) < datetime(t.cut)),
n as (select capability, sum(pins) n from last where k = 1 and pins is not null group by capability), b as (select capability, sum(pins) n from prior where k = 1 and pins is not null group by capability),
d as (select i.capability, count(distinct i.id) n from item i join item_event e on e.item = i.id and e.to_state = 'closed', t where i.state = 'closed' and i.kind <> 'initiative' and i.capability in (select capability from n) and datetime(e.at) >= datetime(t.cut) group by i.capability),
each as (select n.capability, coalesce(b.n, 0) pins_then, n.n pins_now, coalesce(d.n, 0) closed from n left join b on b.capability = n.capability left join d on d.capability = n.capability),
both as (select 0 o, '(all)' capability, sum(pins_then) pins_then, sum(pins_now) pins_now, sum(closed) closed from each having count(*) > 0 union all select 1, * from each where closed > 0 or pins_then <> pins_now)
select capability, pins_then, pins_now, pins_now - pins_then gained, closed, closed - (pins_now - pins_then) behind from both order by o, behind desc, capability`,
  },
  "pins-ask": {
    description: "what each capability's pins ask, by the words of their claims: limits (never, only, refuses), agreements, budgets, conditions, and plain presence; those with only presence come first",
    sql: `select capability, count(*) pins, sum(asks = 'limit') limits, sum(asks = 'agreement') agreements, sum(asks = 'budget') budgets, sum(asks = 'condition') conditions, sum(asks = 'presence') presence
from (select distinct capability, id, asks from pin) group by capability order by presence = pins desc, 1.0 * presence / pins desc, pins desc, capability`,
  },
  "ratchets-moved": {
    description: "the kept numbers this branch moves against the trunk, and which way: a ratchet's is tighter or looser, and the trunk takes only tighter",
    sql: `select m.file, m.name, m.was, m.value now, r.name ratchet, case when r.name is null then '' when m.was is null then 'new' when m.value is null then 'gone' when m.value = m.was then 'same'
when (m.value < m.was) = (r.compare like '%nonincreasing%') then 'tighter' else 'looser' end way
from moved m left join ratchet r on r.baseline = m.file and (r.name = m.name or r.name like '%/' || m.name or (select count(*) from ratchet where baseline = m.file) = 1) order by way = 'looser' desc, m.file, m.name`,
  },
  "failing-pins": {
    description: "pins whose spec failed in at least $times of the last $runs runs, with the unclosed items of their capability",
    params: { ...CI, times: 2 },
    sql: `with ${RECENT}, bad as (select f.file, count(distinct f.run) failed_runs, substr(max(r.at), 1, 10) last_failed
from test_file f join recent r on r.key = f.run where f.failed > 0 group by f.file having failed_runs >= $times)
select distinct p.id pin, p.spec, b.failed_runs, b.last_failed, (select group_concat(i.id, ' ') from item i where i.capability = p.capability and i.state <> 'closed') items
from bad b join pin p on p.spec = b.file order by b.failed_runs desc, pin`,
  },
  ...CONTEXT_REPORTS,
  ...GOLD,
  ...READINESS_REPORTS,
};

export const reportsOf = (own: Record<string, ReportConfig> = {}): Record<string, ReportConfig> => ({ ...REPORTS, ...own });

/**
 * What an answer cannot show: how old the CI facts are, and which runs kept no test results. Said of the runs the report chose and no others: one that
 * takes a branch chooses its nights as NIGHTS does (nightly-reports.ts), another the newest of a workflow, as RECENT does.
 */
export function caveats(from: Pick<Reader, "ask">, workflow = "%", runs = 1e9, event = "%", branch?: string): Coverage[] {
  const chosen = branch === undefined ? "night as (select * from ci_run where path like '%' || $workflow and event like $event order by at desc limit $runs)" : NIGHTS;
  const given = { workflow, runs, event, ...(branch === undefined ? {} : { branch }) };
  const say = (says: string, missing = true): Coverage => ({ scope: "history", of: "ci", missing, says });
  const { rows } = from.ask(`with ${chosen} select count(*) n, max(observed_at) seen, min(at) first, max(at) last, sum(reports <> 'kept') blind from night`, given);
  const r = rows[0] as { n: number; seen: string; first: string; last: string; blind: number };
  if (!r.n) return [say(workflow === "%" ? "no CI runs are mirrored here: hs facts refresh github" : `no runs of ${workflow} are mirrored here: hs facts refresh github ${workflow}`)];
  const { rows: silent } = from.ask(`with ${chosen} select count(*) n from night r where conclusion = 'failure' and reports = 'kept' and not exists (select 1 from test_file f where f.run = r.key and f.failed > 0)`, given);
  // A look counts when it asked for these runs, whatever set them off, and got all it asked for; a mirror from before looks were kept has its runs' own times.
  const looks = `select max(at) at from ci_poll where (workflow is null or $workflow like '%' || workflow) and (event is null or event = $event) and whole = $whole`;
  const [whole, partly] = [1, 0].map((w) => (from.ask(looks, { workflow, event, whole: w }).rows[0] as { at: string | null }).at);
  const seen = whole && whole > r.seen ? whole : r.seen;
  return [
    say(`CI: ${r.n} run${r.n === 1 ? "" : "s"}, ${r.first.slice(0, 10)} to ${r.last.slice(0, 10)}, last refreshed ${seen.slice(0, 16).replace("T", " ")} UTC`, false),
    ...(partly && partly > seen ? [say(`the refresh of ${partly.slice(0, 16).replace("T", " ")} UTC did not get all it asked for`)] : []),
    ...(r.blind ? [say(`${r.blind} of them kept no test results, so a failing test there is not seen`)] : []),
    ...(silent[0]!.n ? [say(`${silent[0]!.n} failed with every published test passing: a job that failed published no report (hs facts report red-jobs)`)] : []),
  ];
}

const cell = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "string" ? v.replace(/[\x00-\x1f\x7f-\x9f]/g, " ") : String(v));

/** A plain table: numbers to the right, columns as wide as they need, up to `most` rows. With `dense`, a column nothing is in is left out. */
export function table(all: Answer, most = 40, dense = false): string[] {
  if (!all.rows.length) return ["no rows"];
  const a = dense ? { ...all, columns: all.columns.filter((c) => all.rows.some((r) => cell(r[c]) !== "")) } : all;
  const shown = a.rows.slice(0, most).map((r) => a.columns.map((c) => cell(r[c])));
  const right = a.columns.map((c) => a.rows.every((r) => r[c] === null || typeof r[c] === "number"));
  const width = a.columns.map((c, i) => Math.max(c.length, ...shown.map((r) => r[i]!.length)));
  const line = (r: string[]) => `  ${r.map((v, i) => (right[i] ? v.padStart(width[i]!) : i === a.columns.length - 1 ? v : v.padEnd(width[i]!))).join("  ")}`.trimEnd();
  return [line(a.columns), ...shown.map(line), ...(a.rows.length > most ? [`  … ${a.rows.length - most} more (--json has them all)`] : [])];
}
