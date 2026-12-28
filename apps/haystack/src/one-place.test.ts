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
  expect(resultOf("lint", holdsIf(true, { detail: [] }))).toEqual({ requirement: "lint", passed: true, outcome: "holds", detail: [] });
  // What is not known never passes, and says why it is not.
  expect(resultOf("lint", unknown("no source", "unread", ["hs lint"]))).toEqual({ requirement: "lint", passed: false, outcome: "unknown", detail: ["no source"], causes: ["unread"], next: ["hs lint"] });
});
