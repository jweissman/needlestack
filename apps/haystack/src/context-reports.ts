// The brief before work (NS-366), as three questions of the facts: about an item, a path, or some words. Each row says which
// part of the brief it is, what it is, what it says and the source to open and check. hs context picks the question and
// prints it; hs facts report asks the same ones by name.
//
// Which files work will likely touch is a guess, and was measured as one, on the 150 items last worked on, from the history before each alone.
// Here (715 items, 900 files) the first eight held a file the work did change for 84% of items, and 40% of all it changed; in Kyrie (4,214 short
// items, 16,000 files) for 40% and 19%. Shorter texts, more neighbours and other weights for a file's name did no better there. A file made by
// the work cannot be guessed.

import type { ReportConfig } from "../../../packages/protocol/src/config.ts";
import { TESTED } from "./stake-reports.ts";

/** The first $top rows of each part, heaviest first, with how many the part has. `said` is (n, part, id, says, source, weight). */
const FIRST = `select part, id, says, source, whole from (select n, part, id, says, source, count(*) over (partition by n) whole, row_number() over (partition by n order by weight desc, id) k from said) where k <= $top order by n, k`;
const ROW = (i: string) => `trim(${i}.pri || ' ' || ${i}.state || ' ' || ${i}.kind) || ' · ' || ${i}.what`;
/** Where an item can be opened: a provider's has a count for a line, which opens nothing (NS-820). */
const AT = (i: string) => `case when ${i}.source like 'provider:%' then replace(${i}.source, ':', ' ') else ${i}.source || ':' || ${i}.line end`;
/** Whether `list`, several words in one text, holds the word `w`. */
const HOLDS = (list: string, w: string) => `instr(' ' || coalesce(${list}, '') || ' ', ' ' || ${w} || ' ') > 0`;
/** Whether `text` names `w` as a word of its own: NS-36 is not in NS-366, nor a.ts in data.ts. */
const NAMES = (text: string, w: string) => `(instr(${text}, ${w}) > 0 and ' ' || ${text} || ' ' glob '*[^A-Za-z0-9_-]' || ${w} || '[^A-Za-z0-9_-]*')`;

/**
 * The files `text` names, by path or by a name at most three files have, and the tests named for them: what its writer pointed at comes before any guess.
 */
const NAMED = (text: string) => `called as materialized (select path, name, ${NAMES(text, "path")} whole from (select path, replace(path, rtrim(path, replace(path, '/', '')), '') name from file where kind in ('code', 'test')) where instr(${text}, name) > 0 and ${NAMES(text, "name")}),
named as materialized (select path from called c where whole or (not exists (select 1 from called o where o.name = c.name and o.whole) and (select count(*) from called o where o.name = c.name) <= 3)),
named_or_its_test (path, says, w) as (select path, 'named here', 2 from named
union all select f.path, 'the test of ' || n.path, 1 from named n join file f on f.kind = 'test' and f.path <> n.path and ${TESTED("f.path")} = n.path where f.path not in (select path from named))`;

/** The commits that are an item's own: those whose subject starts with it, or names it and at most one other. A list of ten items is a summary, not work on each. */
const OWN = "own as materialized (select item, sha, at, subject from item_commit where leads or sha in (select sha from item_commit group by sha having count(*) <= 2))";
/** How rare a word of `term` row `t` is among the things of its kind; counted as the rows are made, so the table is not grouped for it (NS-775). */
const RARE = "ln(1.0 * t.kind_things / t.things)";
/** A `term` row holding one of the words asked about. `term` has no index: each question reads it once through, which costs less than making one (NS-775). */
const ASKED = "t.term in (select term from asked)";
/** Files work on the words of `asked` likely touches: those changed for the ten worked items most like them (`boost` weighs an item i), and those the words name. */
const GUESS = (boost: string, but = "''") => `${OWN},
alike as materialized (select t.id, sum(${RARE} * ${RARE}) / max(t.norm) w from term t where t.kind = 'item' and ${ASKED} and t.id in (select item from own) group by t.id),
near as materialized (select i.id, a.w * ${boost} w from alike a cross join item i on i.id = a.id where i.id <> ${but} and i.id in (select item from own) order by w desc limit 10),
guess as (select g.path, sum(g.w) w, group_concat(g.id, ', ') ids from (select f.path, near.id, near.w / (select sum(w) from near) w from near join own c on c.item = near.id join file_change f on f.sha = c.sha group by f.path, near.id
union all select t.id, null, 0.05 * sum(${RARE}) from term t where t.kind = 'file' and ${ASKED} group by t.id) g join file on file.path = g.path and file.kind in ('code', 'test') group by g.path)`;
const WHY = "coalesce('changed for ' || guess.ids, 'its name has these words')";

/** What each is about: it reads `term` only by the words of the item `id`, or of `words`, so it is given their rows alone (NS-781); of `path`, only the documents that hold it (NS-1089). */
export const ABOUT: Record<string, "id" | "words" | "path"> = { "context-item": "id", "context-words": "words", "context-path": "path" };

export const CONTEXT_REPORTS: Record<string, ReportConfig> = {
  "context-item": {
    description: "the brief for one register item ($id): what it needs and holds up, its proofs, the files its commits touched, those it will likely touch, earlier attempts, and the documents that name it, each with its source",
    params: { top: 8 },
    sql: `with me as (select id, pri, state, kind, what, source, line, capability, needs from item where id = $id), asked as (select term from term where kind = 'item' and id = $id),
${GUESS(`(case when i.capability = (select capability from me) then 1.5 else 1 end) * (case when ${NAMES("(select what from me)", "i.id")} or ${NAMES("i.what", "$id")} then 3 else 1 end)`, "$id")},
${NAMED("(select what from me)")},
mine as (select path, count(*) commits, substr(sha, 1, 9) sha, max(at) from (select f.path, f.sha, f.at from own c cross join file_change f on f.sha = c.sha where c.item = $id order by f.path, f.at, f.rowid limit -1) group by path),
said (n, part, id, says, source, weight) as (
select 1, 'item', id, ${ROW("me")}, ${AT("me")}, 0 from me
union all select 2, 'needs', i.id, ${ROW("i")}, ${AT("i")}, i.state <> 'closed' from item i, me where ${HOLDS("me.needs", "i.id")}
union all select 3, 'holds up', i.id, ${ROW("i")}, ${AT("i")}, 0 from item i where ${HOLDS("i.needs", "$id")} and i.state <> 'closed'
union all select 4, 'proof', v.pin, p.claim, v.spec, 0 from (select distinct pin, spec from proves where item = $id) v join (select distinct id, claim from pin) p on p.id = v.pin
union all select 5, 'names', path, says, path, w from named_or_its_test
union all select 6, 'specs of ' || me.capability, p.spec, count(distinct p.id) || case count(distinct p.id) when 1 then ' pin: ' else ' pins, one is: ' end || min(p.claim), p.spec, count(distinct a.term) + count(distinct p.id) / 100.0
from me join pin p on p.capability = me.capability left join term t on t.kind = 'pin' and t.id = p.id left join asked a on a.term = t.term where not exists (select 1 from proves where item = $id) group by p.spec
union all select 7, 'touched', path, commits || case commits when 1 then ' commit' else ' commits' end, sha, commits from mine
union all select 8, 'likely', path, ${WHY}, path, w from guess where path not in (select path from mine) and path not in (select path from named_or_its_test) and (select state from me) <> 'closed'
union all select 9, 'attempt', substr(sha, 1, 9), subject, substr(sha, 1, 9), julianday(at) from item_commit where item = $id
union all select 9, 'attempt', c.branch, 'a landing: ' || l.status, substr(l.head, 1, 9), julianday(l.at) from landing_change c join landing l on l.key = c.landing where c.item = $id and l.status <> 'landed'
union all select 10, 'lane', id, branch, path, 0 from lane where item = $id
union all select 11, 'named by', i.id, ${ROW("i")}, ${AT("i")}, i.state <> 'closed' from item i where ${NAMES("i.what", "$id")} and i.id <> $id
union all select 12, 'document', path, title || case when proposed then ' (proposed)' else '' end, path, coalesce(julianday(date), length(replace(items, ' ', '')) - length(items)) from doc where ${HOLDS("items", "$id")})
${FIRST}`,
  },
  "context-path": {
    description: "the brief for one file or folder ($path): what it is, who imports it and what it imports, the specs named for it, that read it or that changed with it, and what they prove, what changes with it, the items it was changed for, and what names it, each with its source",
    params: { top: 8 },
    sql: `with here as materialized (select path, kind, component, lines from file where path = $path or substr(path, 1, length($path) + 1) = $path || '/'),
into_it as (select from_path f, to_path t from import where to_path in (select path from here) union select from_path, to_path from leads where how <> 'names' and to_path in (select path from here)),
out_of_it as (select from_path f, to_path t from import where from_path in (select path from here) union select from_path, to_path from leads where how <> 'names' and from_path in (select path from here)),
done as materialized (select distinct f.sha from here cross join file_change f on f.path = here.path),
size as (select sha, count(*) files from file_change where sha in (select sha from done) group by sha),
beside as materialized (select f.path, file.kind, count(*) n, max(f.sha) sha, sum(1.0 / size.files) w from size cross join file_change f on f.sha = size.sha cross join file on file.path = f.path
where size.files <= 20 and f.path not in (select path from here) group by f.path, file.kind),
spec_of (spec, how, w) as (
select f.path, 'is named for it', 9 from file f join here on f.kind = 'test' and ${TESTED("f.path")} = here.path and here.kind <> 'test'
union all select path, 'is one', 9 from here where kind = 'test'
union all select f, 'imports it', 6 from into_it join file on file.path = f where file.kind = 'test' and f not in (select path from here)
union all select distinct r.spec, 'reads it', 5 from here cross join reads r on r.path = here.path where r.how = 'file'
union all select path, 'changed with it in ' || n || case n when 1 then ' commit' else ' commits' end, w from beside where kind = 'test'),
said (n, part, id, says, source, weight) as (
select 1, 'file', path, kind || coalesce(' · ' || component, '') || coalesce(' · ' || lines || ' lines', ''), path, lines from here
union all select 2, 'imported by', f, 'imports ' || group_concat(t, ', '), f, count(*) from into_it where f not in (select path from here) group by f
union all select 3, 'imports', t, 'for ' || group_concat(f, ', '), t, count(*) from out_of_it where t not in (select path from here) group by t
union all select 4, 'spec', o.spec, max(o.how) || coalesce('; proves: ' || min(p.claim), ''), o.spec, sum(o.w) from spec_of o left join (select spec, min(claim) claim from pin group by spec) p on p.spec = o.spec group by o.spec
union all select 5, 'changes with', path, 'in ' || n || ' commits', substr(sha, 1, 9), w from beside where kind = 'code' and n > 1
union all select 6, 'changed for', i.id, ${ROW("i")}, substr(c.sha, 1, 9), max(julianday(c.at)) from done cross join item_commit c on c.sha = done.sha join item i on i.id = c.item where c.leads or (select count(*) from item_commit o where o.sha = c.sha) <= 2 group by i.id
union all select 7, 'open work', i.id, ${ROW("i")}, ${AT("i")}, 0 from item i where i.state <> 'closed' and ${NAMES("i.what", "$path")}
union all select 8, 'document', path, title, path, coalesce(julianday(date), 0) from doc where ${NAMES("text", "$path")})
${FIRST}`,
  },
  "begun": {
    description: "open items that commits since they were filed name, or that closed items cite: look at what is left of each before it is planned as work (hs context ID)",
    sql: `with filed as (select item, min(datetime(at)) at from item_event where change in ('created', 'there') group by item),
named as (select i.id, count(distinct c.sha) commits, c.subject last, max(datetime(c.at)) at from item i join filed f on f.item = i.id join item_commit c on c.item = i.id and datetime(c.at) > f.at group by i.id),
cited as (select i.id, group_concat(d.id, ' ') by_closed from (select id, names from item where state = 'closed' and names <> '') d cross join item i on ${HOLDS("d.names", "i.id")} where i.state <> 'closed' group by i.id)
select i.id, coalesce(n.commits, 0) commits, n.last last_commit, substr(n.at, 1, 10) at, c.by_closed closed_items from item i left join named n on n.id = i.id left join cited c on c.id = i.id
where i.state <> 'closed' and i.kind <> 'initiative' and (n.id is not null or c.id is not null) order by commits desc, i.id`,
  },
  "context-words": {
    description: "where to look for some words ($words, a JSON array, as [\"cache\",\"key\"]): the items, pins, documents and files that hold them, rare words counting most, and the files such work likely touches, each with its source",
    params: { top: 6 },
    sql: `with asked as (select value term from json_each($words)),
${GUESS("1")},
hit as (select t.kind, t.id, sum(${RARE}) w, count(*) n from term t where ${ASKED} group by t.kind, t.id having 2 * n >= (select min(count(*), 6) from asked)),
said (n, part, id, says, source, weight) as (
select 1, 'item', i.id, ${ROW("i")}, ${AT("i")}, w * case i.state when 'closed' then 0.7 else 1 end from hit join item i on i.id = hit.id where hit.kind = 'item'
union all select 2, 'pin', hit.id, p.claim, min(p.spec), w from hit join pin p on p.id = hit.id where hit.kind = 'pin' group by hit.id
union all select 3, 'document', path, title, path, w from hit join doc on path = hit.id where hit.kind = 'document'
union all select 4, 'file', path, file.kind || coalesce(' · ' || component, ''), path, w * case file.kind when 'code' then 1 when 'test' then 0.8 else 0.4 end from hit join file on path = hit.id where hit.kind = 'file' and path not in (select path from doc)
union all select 5, 'likely', path, ${WHY}, path, w from guess)
${FIRST}`,
  },
};
