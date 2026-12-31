// NS-1044: hs list asks for the things of any kind, by one name or many, with ids out and ids in, as hs facts asks a table.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
let root: string;
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
const hs = (args: string[], given?: string) => {
  const r = Bun.spawnSync(["bun", BIN, ...args], { cwd: root, stdin: given === undefined ? "ignore" : Buffer.from(given), stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const rows = (...args: string[]) => JSON.parse(hs(["list", ...args, "--json"]).out).rows;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-list-"));
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["register.md"]\n');
  writeFileSync(join(root, "register.md"), "# Register\n\n| ID | What | Kind | State | Pri |\n| --- | --- | --- | --- | --- |\n| T-1 | a lamp | defect | open | P1 |\n| T-2 | a door | defect | closed | P2 |\n| T-3 | a road | requirement | open | P2 |\n");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "one");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a kind is asked by one name or many, with the words of hs facts, and gives the same rows", () => {
  const ask = ["--where", "state = open", "--fields", "id,pri"];
  expect(rows("items", ...ask)).toEqual([{ id: "T-1", pri: "P1" }, { id: "T-3", pri: "P2" }]);
  expect(rows("item", ...ask)).toEqual(rows("items", ...ask));
  expect(JSON.parse(hs(["facts", "item", ...ask, "--json"]).out).rows).toEqual(rows("items", ...ask));
  expect(rows("trunk-commits", "--fields", "subject")).toEqual([{ subject: "one" }]);
});

test("ids go out, and come in as words or on stdin; one that names nothing is said, and alone is refused", () => {
  const ids = hs(["list", "items", "--where", "state = open", "--ids"]).out;
  expect(ids).toBe("T-1\nT-3\n");
  expect(hs(["list", "items", "-", "--where", "pri = P2", "--ids"], ids).out).toBe("T-3\n");
  const some = hs(["list", "items", "T-2", "T-9", "--ids"]);
  expect([some.code, some.out, some.err]).toEqual([0, "T-2\n", "hs list items: no item T-9\n"]);
  expect(hs(["list", "items", "T-9"])).toEqual({ code: 2, out: "", err: "hs list items: no item T-9\n" });
});

test("a question with a name is asked too; a word that is neither, and a flag a question has no use for, are refused", () => {
  expect(rows("item-ages").length).toBeGreaterThan(0);
  expect(hs(["list", "item-ages", "--limit", "1"])).toMatchObject({ code: 2, err: "hs list item-ages: a question with a name takes PARAM=VALUE, not --limit\n" });
  expect(hs(["list", "itemz"])).toMatchObject({ code: 2, err: 'hs list: no kind "itemz" (did you mean item?): hs list names them\n' });
  const all = JSON.parse(hs(["list", "--json"]).out);
  expect(all.kinds).toContainEqual({ name: "item", now: true });
  expect(all.questions).toContain("item-ages");
});

test("two --where are both asked, in a list and in a change; another flag given twice with two values is refused by name (NS-1059)", () => {
  const both = ["--where", "state = open or state = closed", "--where", "pri = P1"];
  expect(rows("items", ...both, "--fields", "id")).toEqual(rows("items", "--where", "(state = open or state = closed) and pri = P1", "--fields", "id"));
  expect(rows("items", "--where", "pri = P1", "--where", "state = open", "--fields", "id")).toEqual([{ id: "T-1" }]);
  const change = hs(["set", "--where", "pri = P1", "--where", "state = open", "--pri", "P0"]);
  expect(change.out + change.err).toContain("T-1");
  expect(change.out + change.err).not.toContain("T-3");
  const twice = hs(["list", "items", "--order", "id", "--order", "pri"]);
  expect([twice.code, twice.err]).toEqual([2, expect.stringContaining("--order is given 2 times (id, pri) and takes one value")]);
  expect(hs(["list", "items", "--order", "id", "--order", "id"]).code).toBe(0);
});
