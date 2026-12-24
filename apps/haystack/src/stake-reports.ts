// What the changes of this checkout reach (NS-709, NS-772). Gold: SQL over silver's tables, and nothing here collects, opens or reads anything.

import type { Gold } from "./gold.ts";

/**
 * Each spec recorded as reading a changed file, or as looking through names that one of them adds to or takes from.
 * `cross join` keeps the order: the changed files first, each looked up in what was read. SQLite would write out every pair of a spec and a file it read
 * first, two million of them in a real adopter, and took 280 ms for what takes 3 (NS-774).
 */
const HIT = `hit as (select r.spec, c.path from changed c cross join reads r on r.path = c.path where r.how = 'file'
union select r.spec, c.path from changed c cross join reads r on c.path glob r.path where r.how = 'list' and c.how <> 'M'`;

export const STAKE_REPORTS = {
  "at-stake": {
    description: "what your changes since the trunk reach: each spec recorded as reading a changed file, and the pins it proves",
    returns: { spec: "text", state: "text?", capability: "text?", claim: "text?", because: "text", files: "number" },
    sql: `with ${HIT})
select h.spec, s.state, p.capability, p.claim, min(h.path) because, count(distinct h.path) files from hit h
left join spec s on s.file = h.spec left join pin p on p.spec = h.spec group by h.spec, p.id order by p.id is null, p.capability, h.spec`,
  },
  reached: {
    description: "each spec your changes since the trunk reach: those recorded as reading a changed file, and changed specs themselves; and whether it must run",
    returns: { spec: "text", state: ["proved", "failed", "must run"], because: "text", files: "number" },
    sql: `with ${HIT} union select path, path from changed where how <> 'D' and (path glob '*[._]test.[a-z]*' or path glob '*[._]spec.[a-z]*'))
select h.spec, coalesce(s.state, 'must run') state, min(h.path) because, count(distinct h.path) files from hit h left join spec s on s.file = h.spec
where h.spec not in (select path from changed where how = 'D') group by h.spec order by files desc, h.spec`,
  },
  "changed-files": {
    description: "each file changed since the trunk, and how many specs are recorded as reading it: none means that no record says what it reaches",
    returns: { path: "text", how: "text", specs: "number" },
    sql: `select c.path, c.how, (select count(distinct r.spec) from reads r where r.how = 'file' and r.path = c.path) specs from changed c order by specs, c.path`,
  },
} as const satisfies Record<string, Gold>;
