// NS-972: a selector steps to a related table. Every relation is walked both ways, over rows of its own.

import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { CURRENT, FACT_TABLES, LINKS, SETS, stepsFrom } from "./fact-tables.ts";
import { itemSelector } from "./register-item.ts";
import { askSql } from "./table-sql.ts";
import { columnsOf as kept } from "./warehouse.ts";

const columnsOf = (t: string): string[] => CURRENT[t as keyof typeof CURRENT]?.split(", ") ?? kept(t);
function tables(): Database {
  const db = new Database(":memory:");
  for (const t of [...FACT_TABLES, ...Object.keys(CURRENT)]) db.run(`create table ${t} (${columnsOf(t).map((c) => `"${c}"`).join(", ")})`);
  return db;
}
const put = (db: Database, table: string, row: Record<string, unknown>) => {
  const at = Object.entries(row);
  db.query(`insert into ${table} (${at.map(([c]) => c).join(", ")}) values (${at.map(() => "?").join(", ")})`).run(...(at.map(([, v]) => v) as never[]));
};
const ask = (db: Database, table: string, where: string, fields: string[]) => db.query(askSql(table, columnsOf, { where, fields })).all() as Record<string, unknown>[];

test("every relation leads from each of its tables to the other: from the row that is joined, and from no other", () => {
  for (const { by, names } of LINKS) {
    const [a, b] = [by[0]!, by.at(-1)!];
    for (const [t, columns] of by) expect([t, columns, columns.split(", ").filter((c) => !columnsOf(t).includes(c))]).toEqual([t, columns, []]);
    const db = tables();
    // Two chains of rows, one for each key; a column of several words holds the key among others.
    for (const key of ["one", "two"]) {
      const rows = new Map<string, Record<string, unknown>>();
      by.forEach(([t, columns], k) => {
        // A table joined to itself has a row at each end.
        const at = a[0] === b[0] ? `${t} ${k}` : t;
        const several = SETS[t]?.includes(columns);
        const said = columns.split(", ").map((c) => [c, several ? `x ${key}-${k >> 1} y` : `${key}-${k >> 1}`]);
        rows.set(at, { ...rows.get(at), ...Object.fromEntries(said) });
      });
      // A spec file's row says when it was by its run.
      const file = rows.get("test_file");
      if (file) file.run ??= `run-${key}`;
      for (const [at, row] of rows) put(db, at.split(" ")[0]!, row);
      // What hs joins on by itself, to say when a row was.
      for (const [t, id] of [["landing", "landing"], ["ci_run", "run"]] as const) for (const row of rows.values()) if (row[id] && !rows.has(t)) put(db, t, { key: row[id] });
    }
    const last = (columns: string) => columns.split(", ").at(-1)!;
    const word = (columns: string, key: string) => `${last(columns)} = ${key}`;
    const [there, back] = [names?.[0] ?? b[0], names?.[1] ?? a[0]];
    const [k0, kn] = [0, (by.length - 1) >> 1];
    const walk = (from: readonly [string, string], step: string, to: readonly [string, string], kf: number, kt: number) => {
      const got = ask(db, from[0], `${step} (${word(to[1], `one-${kt}`)})`, from[1].split(", "));
      expect({ from: from[0], step, got }).toEqual({ from: from[0], step, got: [Object.fromEntries(from[1].split(", ").map((c) => [c, SETS[from[0]]?.includes(c) ? `x one-${kf} y` : `one-${kf}`]))] });
      expect(ask(db, from[0], `${step} (${word(to[1], "three")})`, from[1].split(", "))).toEqual([]);
    };
    walk(a, there, b, k0, kn);
    walk(b, back, a, kn, k0);
    db.close();
  }
}, 20_000);

test("some, the same one, none, and further on", () => {
  const db = tables();
  // A: one pin fails and another is a limit; B: one pin is both; C: every pin holds; D has none.
  for (const id of ["A", "B", "C", "D"]) put(db, "item", { id, state: "open", needs: id === "D" ? "A B" : null });
  for (const [item, spec, holds, asks] of [["A", "a1", 0, "presence"], ["A", "a2", 1, "limit"], ["B", "b", 0, "limit"], ["C", "c", 1, "limit"]] as const) {
    put(db, "pin", { id: item, spec, test: "t", holds, asks });
    put(db, "proves", { item, pin: item, spec, test: "t" });
    put(db, "spec", { file: spec, state: spec === "a2" ? "failed" : "proved" });
  }
  const ids = (where: string) => ask(db, "item", where, ["id"]).map((r) => r.id).join("");
  expect(ids("pin.holds = 0")).toBe("AB");
  expect(ids("pin.holds = 0 and pin.asks = limit")).toBe("AB"); // of any pin each
  expect(ids("pin (holds = 0 and asks = limit)")).toBe("B"); // of the same one
  expect(ids("not pin (holds = 0)")).toBe("CD");
  expect(ids("pin (holds != 0)")).toBe("AC"); // some pin that is not 0
  expect(ids("pin.spec.state = failed")).toBe("A");
  expect(ids("pin.spec (state = failed or file = c)")).toBe("AC");
  expect(ids("PIN.holds in (0, 7) or id = D")).toBe("ABD");
  expect(ids("needs.pin (holds = 1)")).toBe("D");
  expect(ids("needed_by.id = D")).toBe("AB");
  // Counted and listed as any question of one table is.
  expect(db.query(askSql("item", columnsOf, { where: "pin.holds = 0", by: ["state"] })).all()).toEqual([{ state: "open", n: 2 }]);
  expect(db.query(askSql("item", columnsOf, { where: "pin.holds = 0", ids: true })).all()).toEqual([{ id: "A" }, { id: "B" }]);
  db.close();
});

test("a step that is not there, or a field its table lacks, is refused with what there is", () => {
  const no = (where: string, table = "item") => () => askSql(table, columnsOf, { where });
  expect(no("pins.holds = 0")).toThrow('no step "pins" from here; the steps are pin, needs, needed_by, capability');
  expect(no("pin.held = 0")).toThrow('no field "held"; the fields are capability, spec, test');
  expect(no("pin.spec.stat = x")).toThrow('no field "stat"; the fields are file, state');
  expect(no("a.b = 1", "store")).toThrow('no step "a" from here; the steps are none');
  expect(no("pin (holds = 0")).toThrow("ends too soon");
  expect(no("pin.holds")).toThrow("ends too soon");
  // In quotes it is words, and a value may hold a dot.
  expect(no("what = \"pin.holds\" and section = v1.2")).not.toThrow();
  // Each table that has steps says so by names that are columns' or tables', and none leads to two places.
  for (const t of [...FACT_TABLES, ...Object.keys(CURRENT)]) expect([t, new Set(Object.keys(stepsFrom(t))).size]).toEqual([t, LINKS.reduce((n, l) => n + Number(l.by[0]![0] === t) + Number(l.by.at(-1)![0] === t), 0)]);
});

test("the register, which has no other tables, says where the question is answered; a stream's words may not step", () => {
  expect(() => itemSelector("state = open and pin.holds = 0")).toThrow("hs facts item --where 'state = open and pin.holds = 0'");
  expect(() => itemSelector("pin (holds = 0)")).toThrow("hs facts item --where 'pin (holds = 0)'");
  expect(() => itemSelector("pin.holds = 0", { inStream: true })).toThrow('no field "pin.holds"');
  expect(() => itemSelector("zed = 1")).toThrow('no field "zed"');
});
