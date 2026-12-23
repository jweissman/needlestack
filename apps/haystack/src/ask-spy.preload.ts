// A test's preload (NS-733): records each question the run asks the facts database, one JSON line of SQL each, in $HS_SPY_OUT. A question is what is
// asked once the connection may only read (fact-reports.ts); what brings the database up to date is not one.
import { Database } from "bun:sqlite";
import { appendFileSync } from "node:fs";

const out = process.env.HS_SPY_OUT;
if (out) {
  const asking = new WeakSet<object>();
  const { run, query } = Database.prototype as any;
  (Database.prototype as any).run = function (sql: string, ...rest: any[]) {
    if (/query_only\s*=\s*on/.test(sql)) asking.add(this);
    return run.call(this, sql, ...rest);
  };
  (Database.prototype as any).query = function (sql: string) {
    if (asking.has(this)) appendFileSync(out, `${JSON.stringify(sql)}\n`);
    return query.call(this, sql);
  };
}
