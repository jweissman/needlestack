// What hs info says of a thing that a report names and the register does not (NS-941): a file or spec, a lane, a landing, a sprint, a decision.
// Each is one question of the facts tables, whose rows are the entry's lines: (part, text, source). No 'what' row: there is no such thing.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { asked } from "../../asking.ts";
import { gitRaw } from "../../git.ts";
import type { RunContext } from "../../run-context.ts";
import { THINGS, type Entry, type Line, type Thing } from "./_entry.ts";

/** An item, as a line that says where it opens. */
const ITEM = "i.id || ' ' || i.state || ' ' || coalesce(nullif(i.pri, ''), '-') || ' ' || i.what, 'hs show ' || i.id";
const PLACE = "case when l.path is null then 'its worktree is gone' when l.ahead is null then 'its worktree was at ' || l.path else l.ahead || ' ahead of trunk and ' || l.behind || ' behind, at ' || l.path end";

const ASKED: Record<Thing, string> = {
  // By its name, its path or its title, which a report may have cut short.
  decision: `with d as (select * from decision where $name in (name, path, title) or ($name like '_%…' and substr(title, 1, length($name) - 1) = rtrim($name, '…')) order by date desc limit 1)
    select name, 'what' part, title text, path source from d
    union all select name, 'stands', 'decided on ' || date || coalesce(', in place of ' || supersedes, ''), path from d
    union all select d.name, 'stands', 'replaced on ' || n.date || ' by: ' || n.title, n.path from d join decision n on n.supersedes in (d.name, d.path)
    union all select d.name, 'has', ${ITEM} from d join item i on i.state like '%' || d.name || '%' or i.what like '%' || d.name || '%'
    union all select name, 'more', 'context ' || path, null from d union all select name, 'more', 'decisions', null from d`,
  sprint: `with s as (select * from sprint_item where sprint = $name), p as (select * from sprint where id = $name)
    select id name, 'what' part, 'a sprint, from ' || started || ' to ' || ends text, path source from p
    union all select id, 'stands', 'its goal: ' || goal, path from p where goal is not null
    union all select id, 'stands', coalesce('closed on ' || closed, 'not closed yet') || ': ' || (select coalesce(sum(i.state = 'closed'), 0) || ' of its ' || count(*) from s left join item i on i.id = s.item) || ' items are closed', null from p
    union all select * from (select sprint, 'has', ${ITEM} from s join item i on i.id = s.item order by i.state = 'closed', i.pri)
    union all select $name, 'more', 'facts sprint_item --where "sprint = ' || $name || '"', null union all select $name, 'more', 'sprint', null`,
  // By its own key, by the queue entry it was, or by the commit it made trunk.
  landing: `with l as (select * from landing where key = $name or (length($name) >= 7 and $name not glob '*[^0-9a-f]*' and head like $name || '%') order by at desc limit 1),
      q as (select * from queue_event where entry = $name)
    select key name, 'what' part, status || ' on ' || coalesce(trunk, 'trunk') || ', ' || substr(at, 1, 16) || ' UTC' text, 'hs landing history' source from l
    union all select entry, 'what', 'an entry of the landing queue, ' || to_state || ' since ' || substr(max(at), 1, 16) || ' UTC', 'hs landing queue' from q group by entry
    union all select key, 'stands', 'its gate ran ' || gate_runs || ' time' || iif(gate_runs = 1, '', 's') || ' and ' || iif(gate_passed, 'passed', 'did not pass') || coalesce(' in ' || cast(gate_ms / 1000 as integer) || ' s', ''), null from l where gate_runs
    union all select key, 'stands', 'trunk went from ' || substr(base, 1, 8) || ' to ' || substr(head, 1, 8), null from l where head is not null
    union all select l.key, 'has', c.name || ', ' || c.status || ', ' || c.commits || ' commit' || iif(c.commits = 1, '', 's') || coalesce(', for ' || c.item, ''), coalesce('hs show ' || c.item, 'hs info lane ' || c.name) from l join landing_change c on c.landing = l.key
    union all select * from (select entry, 'lately', substr(at, 1, 16) || ' ' || to_state || coalesce(': ' || reason, ''), null from q order by at desc)
    union all select $name, 'more', 'landing history', null union all select $name, 'more', 'landing queue --all', null`,
  // One that landed and was tidied away is known by its landings.
  lane: `with l as (select * from lane where $name in (id, branch) or branch = 'lane/' || $name limit 1),
      c as (select c.*, g.at from landing_change c join landing g on g.key = c.landing where c.name in ($name, 'lane/' || $name) or c.branch in ($name, 'lane/' || $name) order by g.at desc)
    select id name, 'what' part, 'a lane' || coalesce(' for ' || nullif(item, '') || coalesce(': ' || (select what from item where id = l.item), ''), '') text, 'hs lane' source from l
    union all select $name, 'what', 'a lane that is no longer here', 'hs landing history' where not exists (select 1 from l) and exists (select 1 from c)
    union all select id, 'stands', ${PLACE}, null from l
    union all select $name, 'has', ${ITEM} from item i where i.id in (select item from l union select item from c)
    union all select $name, 'lately', substr(at, 1, 16) || ' ' || status || ', ' || commits || ' commit' || iif(commits = 1, '', 's'), 'hs show ' || landing from c
    union all select $name, 'more', 'lane list', null union all select $name, 'more', 'landing history', null`,
  file: `with f as (select * from file where path = $name)
    select path name, 'what' part, 'a ' || kind || ' file' || coalesce(' in ' || component, '') || coalesce(', ' || lines || iif(lines = 1, ' line', ' lines'), '') text, path source from f
    union all select file, 'stands', 'a spec: ' || state || coalesce(' (' || why || ')', '') || coalesce('; its last run ' || ended || coalesce(' in ' || ms || ' ms', ''), ''), 'hs proofs' from spec where file = $name
    union all select $name, 'has', n || iif(n = 1, ' file imports it', ' files import it') || ': ' || some, 'hs context ' || $name from (select count(*) n, group_concat(from_path, ', ') some from (select distinct from_path from import where to_path = $name)) where n
    union all select $name, 'proof', 'proves: ' || claim, 'hs pins ' || id from pin where spec = $name group by id
    union all select $name, 'proof', 'read by ' || spec, spec from reads where path = $name and spec <> $name group by spec
    union all select $name, 'more', 'context ' || $name, null from f`,
};

/**
 * A ruling that is a heading of a document and not a file of its own, as `### DR-676 · its title · 2026-12-31 · active` is (NS-1084): what the heading says, what its
 * section says first, what replaced it where the section says so, the items it names, and the rulings of the same document that name it.
 */
async function ruling(ctx: RunContext, name: string): Promise<Entry | undefined> {
  if (!/^[A-Za-z][A-Za-z0-9]*-\d+$/.test(name)) return undefined;
  const at = (gitRaw(ctx.root, "grep", "--untracked", "-nIiE", `^#{1,6} +[*\`]*${name}([^A-Za-z0-9_-]|$)`, "--", "*.md") ?? "").split("\n")[0]!;
  const [, path, line] = /^(.+?):(\d+):/.exec(at) ?? [];
  if (!path) return undefined;
  const lines = readFileSync(join(ctx.root, path), "utf8").split("\n");
  const ID = /^#{1,6} +[*`]*([A-Za-z][A-Za-z0-9]*-\d+)[*`]*[\s:·—–-]*(.*)$/;
  const [, id, said] = ID.exec(lines[Number(line) - 1]!)!;
  const parts = said!.replace(/[*`~]/g, "").split(" · ");
  // A section ends at the next heading of its own depth or above.
  const depth = (l: string) => /^(#{1,6}) /.exec(l)?.[1]!.length ?? 9;
  const end = lines.findIndex((l, i) => i >= Number(line) && depth(l) <= depth(lines[Number(line) - 1]!));
  const body = lines.slice(Number(line), end < 0 ? undefined : end).join("\n").trim();
  const source = `${path}:${line}`;
  const by = /(?:superseded|replaced) by:? +[*`]*([A-Za-z][A-Za-z0-9]*-\d+)/i.exec(body)?.[1];
  const names = [...new Set(body.match(/\b[A-Z][A-Z0-9]*-\d+\b/g) ?? [])];
  const items = ((await asked(ctx, `select ${ITEM.replace(", 'hs", " text, 'hs")} source from item i where i.id in (select value from json_each($names))`, { names: JSON.stringify(names) }))?.rows ?? []) as { text: string; source: string }[];
  const itself = new RegExp(`(?<![\\w-])${id}(?![\\w-])`);
  const later: Line[] = [];
  let head: { n: number; text: string } | undefined;
  lines.forEach((l, i) => {
    const h = ID.exec(l);
    if (h) head = { n: i + 1, text: `${h[1]} ${h[2]!.replace(/[*`~]/g, "").split(" · ")[0]}` };
    else if (depth(l) < 9) head = undefined;
    else if (head && head.n !== Number(line) && itself.test(l) && later.at(-1)?.source !== `${path}:${head.n}`) later.push({ text: `named by ${head.text}`, source: `${path}:${head.n}` });
  });
  const first = body.split(/\n\s*\n/)[0]!.replace(/\s+/g, " ");
  return {
    kind: "decision",
    name: id!,
    what: { text: parts[0] || id!, source },
    stands: [...(parts.length > 1 ? [{ text: parts.slice(1).join(", ") }] : []), ...(by ? [{ text: `replaced by ${by}`, source: `hs show ${by}` }] : []), ...(first ? [{ text: first }] : [])],
    belongs: items,
    proof: [],
    lately: later.reverse(),
    more: [`context ${path}`],
  };
}

/** The entry of the first kind that has a thing of this name; a file's may be followed by the line it was printed with. */
export async function thing(ctx: RunContext, printed: string, kind?: Thing): Promise<Entry | undefined> {
  for (const is of kind ? [kind] : THINGS) {
    const name = is === "file" ? printed.replace(/:\d+(-\d+)?$/, "") : printed;
    const rows = ((await asked(ctx, ASKED[is], { name }))?.rows ?? []) as { name: string; part: string; text: string; source: string | null }[];
    const what = rows.find((r) => r.part === "what");
    if (!what) continue;
    const of = (part: string): Line[] => rows.filter((r) => r.part === part && r.text).map((r) => ({ text: r.text, ...(r.source ? { source: r.source } : {}) }));
    const commits = is === "file" ? (gitRaw(ctx.root, "log", "-n", "5", "--format=%h%x09%cs %s", "--", name) ?? "").split("\n").filter(Boolean) : [];
    const lately = [...of("lately"), ...commits.map((l) => ({ text: l.slice(l.indexOf("\t") + 1), source: l.slice(0, l.indexOf("\t")) }))];
    return { kind: is, name: what.name, what: of("what")[0]!, stands: of("stands"), belongs: of("has"), proof: of("proof"), lately, more: of("more").map((m) => m.text) };
  }
  return !kind || kind === "decision" ? ruling(ctx, printed) : undefined;
}
