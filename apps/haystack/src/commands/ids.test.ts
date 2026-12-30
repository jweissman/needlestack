// NS-663 and NS-657: every listing gives its ids alone, and any command takes them from stdin.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { idsAt, withIds } from "./ids.ts";
import { COMMANDS } from "./index.ts";
import { manPage, typedAs } from "./registry.ts";

let root = "";
const CLI = join(import.meta.dir, "../cli.ts");
const hs = (args: string[], stdin = "") => {
  const p = Bun.spawnSync([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdin: new Blob([stdin]), stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};
const REGISTER = "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| T-1 | the hall lamp flickers | defect | open | P1 | lamp |\n| T-2 | wind the clock | requirement | open | P2 | clock |\n| T-3 | done | defect | closed | P2 | lamp |\n";

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-ids-"));
  writeFileSync(join(root, "r.md"), REGISTER);
  writeFileSync(join(root, "atlas.md"), "# Atlas\n\n## I. House\n\n### A. Rooms\n\n- `lamp` The lamp\n- `clock` The clock\n");
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["r.md"]\n\n[atlas]\nsource = "atlas.md"\n\n[stream.house]\nwhere = "capability = lamp"\n\n[boundary.b]\nmodules = { src = "src/**", lib = "lib/**" }\nallow = { src = ["lib"], lib = [] }\n\n[missions]\n');
  for (const [path, text] of Object.entries({
    "src/a.ts": "export {};\n",
    "docs/sprints/S-1.md": "# Sprint S-1: 2026-01-01 → 2099-01-14\n\n## house\n\n- [ ] **T-1** the lamp\n",
    "docs/missions.md": "| id | name | state |\n|---|---|---|\n| m1-alpha-r1 | one | planned |\n",
  })) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "one");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("a listing's ids pipe into a command that takes ids", () => {
  const open = hs(["register", "--state", "open", "--ids"]);
  expect(open).toMatchObject({ code: 0, out: "T-1\nT-2\n" });
  const shown = hs(["register", "show", "-"], open.out);
  expect([shown.code, shown.out.match(/^T-\d/gm)]).toEqual([0, ["T-1", "T-2"]]);
  // A listing's own lines do as well: the id is the first word.
  expect(JSON.parse(hs(["register", "show", "-", "--json"], "T-1  open  P1  the lamp\n\nT-1 again\n").out)).toMatchObject({ id: "T-1" });
  expect(hs(["atlas", "--ids"]).out).toBe("lamp\nclock\n");
});

test("no ids is nothing to do, never every item", () => {
  expect(hs(["register", "--state", "held", "--ids"])).toMatchObject({ code: 0, out: "" });
  for (const words of [["register", "show", "-"], ["register", "set", "-", "--state", "closed", "--apply"], ["proofs", "-"]]) expect(hs(words, "\n")).toMatchObject({ code: 0, out: "" });
  expect(readFileSync(join(root, "r.md"), "utf8")).toBe(REGISTER);
});

test("--ids where there are none is refused, and says where it works", () => {
  expect(hs(["lint", "--ids"])).toMatchObject({ code: 2, out: "", err: expect.stringContaining("lint does not take --ids") });
  expect(hs(["register", "show", "T-1", "--ids"])).toMatchObject({ code: 2, out: "", err: expect.stringContaining("hs register show lists no ids") });
  expect(hs(["register", "--by", "state", "--ids"])).toMatchObject({ code: 2, out: "", err: expect.stringContaining("this answer has no ids") });
});

test("register add gives a script the new id alone, whatever it reads like", () => {
  const dry = hs(["register", "add", "--what", "the hall lamp flickers", "--ids"]);
  expect(dry).toMatchObject({ code: 0, out: "T-4\n", err: expect.stringContaining("reads like open item T-1") });
  expect(readFileSync(join(root, "r.md"), "utf8")).toBe(REGISTER);
  const made = JSON.parse(hs(["register", "add", "--what", "the hall lamp flickers", "--apply", "--json"]).out);
  expect(made).toMatchObject({ schema: 1, applied: true, id: "T-4" });
  expect(readFileSync(join(root, "r.md"), "utf8")).toContain("| T-4 | the hall lamp flickers |");
  writeFileSync(join(root, "r.md"), REGISTER);
});

test("every command that lists things with ids says where they are, and the place is there", async () => {
  // guru, ideas and profile answer no question of a repository; stats is a portrait with lists in it, not a listing.
  const listings = COMMANDS.all.filter((c) => c.ids || (c.mode === "show" && !["guru", "ideas", "profile", "stats"].includes(c.name)));
  const missing: string[] = [];
  await Promise.all(listings.flatMap((c) => Object.entries(c.ids ?? { "": "" }).map(async ([word, path]) => {
    if (["add", "similar"].includes(word)) return;
    const p = Bun.spawn([process.execPath, CLI, "--root", root, ...typedAs(c, word === "TABLE" ? ["item"] : word ? [word] : []).split(" "), "--json"], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    const said = await new Response(p.stdout).json().catch(() => undefined);
    // `ids` names a place in the command's own answer: a list is under `rows` (NS-845).
    const answer = said && Object.keys(said).join() === "hs,rows" ? said.rows : said;
    if (c.ids && idsAt(answer, path) === undefined) missing.push(`${c.name} ${word}: no ${path}`);
    // A command whose answer is a list of things with an id owes its ids.
    const rows = Array.isArray(answer) ? answer : Object.values(answer ?? {}).find((v) => Array.isArray(v) && typeof v[0]?.id === "string");
    if (!c.ids && Array.isArray(rows) && typeof rows[0]?.id === "string") missing.push(`${c.name}: lists ids and declares none`);
  })));
  expect(missing).toEqual([]);
  expect(manPage(COMMANDS.find("lane")!, COMMANDS)).toContain("ids       --ids prints the ids alone");
}, 60_000);

test("ids are read through lists and at any depth; an absent place is not an empty one", () => {
  expect(idsAt({ a: [{ id: "1" }, { id: "2" }] }, "a.id")).toEqual(["1", "2"]);
  expect(idsAt([{ ids: ["1", "2"] }, {}], "ids")).toEqual(["1", "2"]);
  expect(idsAt({ n: [{ c: [{ id: "1" }], kids: [{ c: [{ id: "2" }] }] }] }, "n.**.c.id")).toEqual(["1", "2"]);
  expect(idsAt({ a: [] }, "a.id")).toEqual([]);
  expect(idsAt({ b: 1 }, "a.id")).toBeUndefined();
  expect(withIds(["set", "-", "x"], "A-1 open\nA-2\nA-1\n")).toEqual(["set", "A-1", "A-2", "x"]);
});
