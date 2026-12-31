// NS-1123: a row that a register's reader passes over is a fault with its line, and no new item is written beside it.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readRegister } from "./register.ts";
import { cutOff } from "./register-parse.ts";
import { planAdd } from "./register-plan.ts";

const HEAD = "# Backlog\n\n| id | title | status |\n|---|---|---|\n| CA-1 | One | open |\n";
const ROW = (n: number) => `| CA-${n} | Row ${n} | open |\n`;
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("a blank line, a line of text or a heading in a table is a fault that names the first row lost and the line that did it", () => {
  for (const between of ["\n", "TODO ask about these\n", "## Later\n"])
    expect(cutOff(`${HEAD}${between}${ROW(2)}${ROW(3)}`, "B.md")).toEqual(["B.md:7: CA-2 and 1 more stand in no table: line 6 ends the one above, and what follows is not read"]);
  expect(cutOff(`${HEAD}\n${ROW(2)}`, "B.md")).toEqual(["B.md:7: CA-2 stands in no table: line 6 ends the one above, and what follows is not read"]);
});

test("a whole table, a second one, one of another kind below it and a table in no list of ours are no fault", () => {
  const second = "\n## Two\n\n| id | title |\n|---|---|\n| CA-9 | Nine |\n";
  expect(cutOff(`${HEAD}${second}\n| word | meaning |\n|---|---|\n| CA-1 | first |\n\nprose\n`, "B.md")).toEqual([]);
  expect(cutOff("| word | meaning |\n|---|---|\n| a | b |\n\n| CA-1 | first |\n", "B.md")).toEqual([]);
});

test("a conflict left standing is the one fault said, at its line", () => {
  const text = `${HEAD}<<<<<<< HEAD\n${ROW(5)}=======\n${ROW(5)}>>>>>>> theirs\n`;
  expect(cutOff(text, "B.md")).toEqual(["B.md:6: a merge conflict stands here unresolved"]);
});

test("the register says it with its faults, and an item is not added until it is mended", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-cut-"));
  dirs.push(root);
  const config = { sources: ["B.md"] };
  writeFileSync(join(root, "B.md"), `${HEAD}\n${ROW(2)}`);
  expect((await readRegister(root, config)).faults.join("\n")).toContain("B.md:7: CA-2 stands in no table");
  expect(planAdd(root, config, { id: "", what: "Another" })).rejects.toThrow("nothing is added: B.md:7: CA-2 stands in no table");
  writeFileSync(join(root, "B.md"), `${HEAD}${ROW(2)}`);
  expect((await planAdd(root, config, { id: "", what: "Another" })).description).toContain("add CA-3");
});
