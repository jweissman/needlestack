import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { holdsIf, resultOf, unknown } from "./gate-rules.ts";

// docs/design/2026-12-28-defect-centres.md: each of these was one decision taken in several places, and the places drifted.

const src = new URL(".", import.meta.url).pathname;
const code = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).sort();
const uses = (what: RegExp) => code.filter((f) => what.test(readFileSync(join(src, f), "utf8")));

test("a check runs a declared command only under the observation policy (check-command.ts)", () => {
  const checks = ["run-facts.ts", "pin-checks.ts", "measures.ts", "ratchets.ts", "boundary-verdict.ts", "verify.ts", "execute.ts", "support-run.ts"];
  const unasked = uses(/^import \{[^}]*(?<!type )\bshell\b[^}]*\} from "\.\/shell\.ts"|Bun\.spawn/m).filter((f) => checks.includes(f));
  expect(unasked).toEqual([]);
  expect(uses(/\brunCheck\(/)).toContain("ratchets.ts");
});

test("a task's pass is kept where it is run, and nowhere else", () => {
  expect(uses(/\bkeepPass\(/)).toEqual(["capability-run.ts", "measure.ts"]);
});

test("a gate's mark for words is given by support-run.ts alone (NS-517)", () => {
  expect(uses(/^import \{[^}]*\bgateWords\b/m)).toEqual(["support-run.ts"]);
});

test("no judge of a gate says whether it passed: that is worked out from its outcome, in one place (NS-977)", () => {
  const judges = ["gate-checks.ts", "gate-register.ts", "gate-task.ts", "handlers.ts"];
  expect(uses(/\bpassed: (true|false|!|r\.|bad)/).filter((f) => judges.includes(f))).toEqual([]);
  expect(resultOf("lint", holdsIf(true, { over: { n: 3, of: "item" }, detail: [] }))).toEqual({ requirement: "lint", passed: true, outcome: "holds", over: { n: 3, of: "item" }, detail: [] });
  // What is not known never passes, and says why it is not.
  expect(resultOf("lint", unknown("no source", "unread", ["hs lint"]))).toEqual({ requirement: "lint", passed: false, outcome: "unknown", detail: ["no source"], causes: ["unread"], next: ["hs lint"] });
});

test("the register's text is taken apart without opening a file, and a planned change finds an item only through the reader (NS-982)", () => {
  const code = (f: string) => readFileSync(join(import.meta.dir, f), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  for (const f of ["register-words.ts", "register-item.ts", "register-parse.ts"]) expect([f, code(f).match(/Bun\.file|readFile|from "\.\/register(-plan)?\.ts"/g)]).toEqual([f, null]);
  // One that asked the list itself would take an item that could not be read for one that is not there (NS-981).
  expect(code("register-plan.ts").match(/\bitems\.(find|some)\(/g)).toBeNull();
  expect(code("register-plan.ts")).toContain("lookFor(");
});
