import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readCases } from "./conformance.ts";

const root = join(import.meta.dir, "..");
/** The rules of docs/specification.md, each with what it says holds it. */
const rules = [...readFileSync(join(root, "docs/specification.md"), "utf8").matchAll(/^- \*\*(\d+\.\d+)\*\* ([\s\S]*?)(?=^- \*\*|^#|^$)/gm)].map(([, no, text]) => ({
  no: no!, holds: [...text!.replace(/\s+/g, " ").matchAll(/\[(case|test): (.+?)\](?= \[|$| )/g)].map((m) => ({ by: m[1]!, name: m[2]! })),
}));
const judged = readCases().flatMap((c) => ("judge" in c ? [c.judge as string] : []));

test("every rule of the specification is held by a case or a test that is there (NS-1102)", () => {
  expect(rules.length).toBeGreaterThan(35);
  const wrong = rules.flatMap(({ no, holds }) => {
    if (!holds.length) return [`${no} is held by nothing`];
    return holds.filter(({ by, name }) => {
      if (by === "case") return !judged.includes(name);
      const [file = "", title = ""] = name.split(/ › (.*)/);
      return !existsSync(join(root, file)) || !readFileSync(join(root, file), "utf8").includes(`"${title}"`);
    }).map((h) => `${no}: no ${h.by} ${h.name}`);
  });
  expect(wrong).toEqual([]);
});

test("every judged case of the contract is spoken for by a rule", () => {
  const cited = new Set(rules.flatMap((r) => r.holds.filter((h) => h.by === "case").map((h) => h.name)));
  expect(judged.filter((j) => !cited.has(j))).toEqual([]);
});
