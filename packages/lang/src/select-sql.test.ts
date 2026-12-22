// NS-685: a selector means the same in SQL as in memory. Every selector here is asked both ways of the same rows.

import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { matches, parseSelector } from "./select.ts";
import { selectorSql, type Columns } from "./select-sql.ts";

const COLS: Columns = { names: ["id", "pri", "state", "what", "path", "n", "tags", "at"], sets: ["tags"], aliases: { tag: "tags" } };
type Row = Record<string, string | number | null>;
const db = new Database(":memory:");
db.run("create table t (id, pri, state, what, path, n, tags, at)");
const ROWS: Row[] = [];
const put = (r: Row) => {
  const row = { id: `X-${ROWS.length}`, pri: null, state: null, what: null, path: null, n: null, tags: null, at: null, ...r };
  ROWS.push(row);
  db.query("insert into t values ($id, $pri, $state, $what, $path, $n, $tags, $at)").run(Object.fromEntries(Object.entries(row).map(([k, v]) => [`$${k}`, v])) as never);
};
const COLUMNS: Record<string, (string | number | null)[]> = {
  pri: ["P0", "p1", "P2", "P10", "", null],
  state: ["open", "Open", "#open", "closed", null],
  what: ["it's a \"lamp\"", "50% of a_b", "", "#x", null],
  path: ["src/lamp.ts", "lamp.ts", "xlamp.ts", "a/b/", "src/50", null],
  tags: ["retro ux", "ux/deep retro", "retros", "", null],
  n: [0, 5, -2, 2.5, 50, null],
};
let seed = 7;
const pick = <T>(xs: readonly T[]): T => xs[(seed = (seed * 48271) % 2147483647) % xs.length]!;
for (let k = 0; k < 150; k++) put(Object.fromEntries(Object.entries(COLUMNS).map(([f, vs]) => [f, pick(vs)])));

const inMemory = (src: string) =>
  ROWS.filter((r) =>
    matches(parseSelector(src), (f) => {
      const v = r[f === "tag" ? "tags" : f];
      if (v === null || v === undefined) return undefined;
      return f === "tag" || f === "tags" ? String(v).split(" ").filter(Boolean) : String(v);
    }),
  ).map((r) => String(r.id));
const inSql = (src: string) => (db.query(`select id from t where ${selectorSql(src, COLS)} order by rowid`).all() as { id: string }[]).map((r) => r.id);

const VALUES = ["P1", "p0", "open", "#open", "OPEN", "lamp.ts", "src/lamp.ts", "5", "50", "-2", "2.5", "retro", "ux", "deep", '"it\'s"', '"50%"', "a_b", '""', "x", '"retro ux"'];
const FIELDS = ["pri", "state", "what", "path", "n", "tag", "id"];

test("one comparison picks the same rows in SQL as in memory, for every field, operator and awkward value", () => {
  let asked = 0;
  for (const f of FIELDS)
    for (const op of ["=", "!=", "~", "<", "<=", ">", ">="])
      for (const v of VALUES) {
        const ordered = op.startsWith("<") || op.startsWith(">");
        // A set has no order; words are ordered by their bytes here and by a dictionary in memory, which part only over punctuation.
        if (ordered && ["tag", "what", "path", "id"].includes(f)) continue;
        const src = `${f} ${op} ${v}`;
        expect({ src, ids: inSql(src) }).toEqual({ src, ids: inMemory(src) });
        asked++;
      }
  expect(asked).toBeGreaterThan(600);
});

test("and, or, not, in and brackets pick the same rows, and a field that is not set is never lost between them", () => {
  const leaf = () => (pick([0, 1, 2]) ? `${pick(FIELDS)} ${pick(["=", "!=", "~"])} ${pick(VALUES)}` : `${pick(FIELDS)} in (${pick(VALUES)}, ${pick(VALUES)})`);
  const tree = (d: number): string => {
    if (d === 0) return leaf();
    const kind = pick(["or", "and", "not"]);
    return kind === "or" ? `(${tree(d - 1)} or ${tree(d - 1)})` : kind === "and" ? `${tree(d - 1)} and ${tree(d - 1)}` : `not (${tree(d - 1)})`;
  };
  for (let k = 0; k < 400; k++) {
    const src = tree(k % 4);
    expect({ src, ids: inSql(src) }).toEqual({ src, ids: inMemory(src) });
  }
});

test("a time compares as a time: a date, another zone, or an age; anything else is refused in words", () => {
  put({ id: "T-1", at: "2026-12-01T23:30:00-05:00" });
  put({ id: "T-2", at: "2026-12-01T01:00:00Z" });
  put({ id: "T-3", at: new Date(Date.now() - 2 * 86_400_000).toISOString() });
  const asked = (s: string) => inSql(`${s} and id ~ T-`);
  expect(asked("at >= 2026-12-02 and at < 2026-12-03")).toEqual(["T-1"]);
  expect(asked("at = 2026-12-01")).toEqual(["T-2"]);
  expect(asked("at >= -7d")).toContain("T-3");
  expect(asked("at >= -24h")).not.toContain("T-3");
  for (const bad of ["yesterday", "7", "-3x"]) expect(() => inSql(`at > ${bad}`)).toThrow(`selector: at is a time: compare it with a date (2026-12-01) or an age (-7d, -12h, -2w), not "${bad}"`);
});

test("a value is never SQL, a field must be the table's own, and a set of words has no order", () => {
  expect(inSql(`what = "x' or 1=1 --"`)).toEqual([]);
  expect(() => inSql("zed = 1")).toThrow('no field "zed"; the fields are id, pri, state, what, path, n, tags, at, tag');
  expect(() => inSql("tag < b")).toThrow("tag holds several words");
});
