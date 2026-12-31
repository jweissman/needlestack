// NS-424: a register write keeps every field it was asked for, or refuses; nothing is dropped or reinterpreted.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planChange, type Change } from "./adapters.ts";
import { commitChange, seeRegister } from "./register-write.ts";
import { readRegister } from "./register.ts";

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-fidelity-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, text: string) => (mkdirSync(join(path.includes("/") ? join(root, path, "..") : root), { recursive: true }), writeFileSync(join(root, path), text));
const cfg = (...sources: string[]) => ({ register: { sources } });
const add = (item: Partial<Extract<Change, { op: "add" }>["item"]> & { what: string }): Change => ({ op: "add", item });
const refused = (c: Change, config: ReturnType<typeof cfg>) => planChange(root, config, c).then(() => "", (e: Error) => e.message);

test("a table without the columns refuses --needs, --initiative and --capability, naming the column, and keeps --kind as a tag (NS-1131)", async () => {
  put("r.md", "| id | what | state | pri |\n|---|---|---|---|\n| A-1 | one | open | P2 |\n");
  const config = cfg("r.md");
  expect(await refused(add({ what: "x", needs: "A-1" }), config)).toContain("this table has no `needs` column; add one (| needs |) or leave --needs out");
  expect((await planChange(root, config, add({ what: "a wish", kind: "requirement" }))).files[0]!.next).toEndWith("| A-2 | a wish #requirement | open | P2 |\n");
  expect(await refused(add({ what: "x", capability: "store" }), config)).toContain("no `capability` column");
  expect(await refused(add({ what: "x", initiative: "A-1" }), config)).toContain("no `initiative` column");
  expect(readFileSync(join(root, "r.md"), "utf8")).not.toContain("| x |");
});

test("--section Parser picks the exact section; with no exact match, several substring matches are refused by name", async () => {
  put("r.md", "## Parser cleanup\n\n| id | what | state |\n|---|---|---|\n| A-1 | one | open |\n\n## Parser\n\n| id | what | state |\n|---|---|---|\n| A-2 | two | open |\n\n## Parsing later\n\n| id | what | state |\n|---|---|---|\n");
  const config = cfg("r.md");
  const plan = await planChange(root, config, add({ what: "new", section: "Parser" }));
  expect(plan.diff[0]!.section).toBe("Parser");
  const next = plan.files[0]!.next;
  expect(next.indexOf("| A-3 | new")).toBeGreaterThan(next.indexOf("| A-2 | two"));
  expect(next.indexOf("| A-3 | new")).toBeLessThan(next.indexOf("## Parsing later"));
  const msg = await refused(add({ what: "new", section: "Pars" }), config);
  expect(msg).toContain('"Parser cleanup"');
  expect(msg).toContain('"Parsing later"');
  expect(msg).toContain("name one exactly");
});

test("front matter keeps --needs, and a nonexistent --needs is refused", async () => {
  put("issues/TK-1.md", "---\nid: TK-1\ntitle: first\nstatus: open\n---\n\n# first\n");
  const config = cfg("issues/*.md");
  expect(await refused(add({ what: "second", needs: "TK-404" }), config)).toContain("unknown TK-404");
  const plan = await planChange(root, config, add({ what: "second", needs: "TK-1" }));
  await commitChange(root, config, add({ what: "second", needs: "TK-1" }), plan, await seeRegister(root, config));
  const item = (await readRegister(root, config.register)).items.find((i) => i.what === "second")!;
  expect(item.needs).toEqual(["TK-1"]);
});

test("a checklist title with @scope/pkg and P0 is not read as metadata, and the line round-trips", async () => {
  put("r.md", "- [ ] KS-1 first P1 @amy\n");
  const config = cfg("r.md");
  const c = add({ what: "Pick @scope/pkg and P0 wording", pri: "P3", owner: "dana" });
  const plan = await planChange(root, config, c);
  await commitChange(root, config, c, plan, await seeRegister(root, config));
  const items = (await readRegister(root, config.register)).items;
  const it = items.find((i) => i.id === "KS-2")!;
  expect([it.what, it.pri, it.owner]).toEqual(["Pick @scope/pkg and P0 wording", "P3", "dana"]);
  expect(items.find((i) => i.id === "KS-1")).toMatchObject({ what: "first", pri: "P1", owner: "amy" });
  // A table-only field on a checklist is refused, not dropped.
  expect(await refused(add({ what: "x", needs: "KS-1" }), config)).toContain("checklist line holds only");
});

test("closing a checklist item with --reason is refused rather than reported as saved; without it the box changes", async () => {
  put("r.md", "- [ ] KS-1 first P1\n");
  const config = cfg("r.md");
  expect(await refused({ op: "set", id: "KS-1", fields: { state: "closed", reason: "done in 3f2" } }, config)).toContain("a checklist line cannot hold a reason");
  const plan = await planChange(root, config, { op: "set", id: "KS-1", fields: { state: "closed" } });
  expect(plan.files[0]!.next).toBe("- [x] KS-1 first P1\n");
});

test("a dry run names the destination and shows the changed lines", async () => {
  put("register.md", "## Defects\n\n| id | what | state | pri |\n|---|---|---|---|\n| A-1 | one | open | P2 |\n");
  put(".haystack", '[register]\nsources = ["register.md"]\n');
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  const r = Bun.spawnSync(["bun", join(import.meta.dir, "cli.ts"), "register", "add", "--what", "fresh", "--pri", "P1"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  const out = r.stdout.toString();
  expect(r.exitCode).toBe(0);
  expect(out).toContain('register.md:6 (section "Defects")');
  expect(out).toContain("  + | A-2 | fresh | open | P1 |");
  expect(readFileSync(join(root, "register.md"), "utf8")).not.toContain("fresh");
});

test("a checklist line is a feature unless a tag says another kind, and a written line reads back as asked (NS-1105)", async () => {
  put("r.md", "- [ ] T-1 Say the price\n- [ ] T-2 Zero coats asks for a tin #defect P2\n- [ ] T-3 The till #bug sells half an apple #money\n- [ ] T-4 Sweep #debt #parser @dana\n- [ ] T-5 Keep \\#debt as a word\n");
  const config = cfg("r.md");
  const read = async () => (await readRegister(root, config.register)).items.map((i) => [i.id, i.kind, i.what, i.tags]);
  expect(await read()).toEqual([
    ["T-1", "feature", "Say the price", []],
    ["T-2", "defect", "Zero coats asks for a tin", ["defect"]],
    // Among the words a tag stays; at the end it is a mark, as a priority is.
    ["T-3", "defect", "The till #bug sells half an apple #money", ["bug", "money"]],
    ["T-4", "debt", "Sweep #parser", ["debt", "parser"]],
    ["T-5", "feature", "Keep #debt as a word", ["debt"]],
  ]);
  const file = async (c: Change) => commitChange(root, config, c, await planChange(root, config, c), await seeRegister(root, config));
  await file(add({ what: "Count the #defect marks", kind: "feature" }));
  await file(add({ what: "A stair creaks", kind: "defect", pri: "P1" }));
  await file(add({ what: "No word on its kind" }));
  expect(readFileSync(join(root, "r.md"), "utf8").split("\n").slice(5, 8)).toEqual([
    "- [ ] T-6 Count the \\#defect marks P2",
    "- [ ] T-7 A stair creaks #defect P1",
    "- [ ] T-8 No word on its kind P2",
  ]);
  expect((await read()).slice(5).map((i) => i.slice(0, 3))).toEqual([["T-6", "feature", "Count the #defect marks"], ["T-7", "defect", "A stair creaks"], ["T-8", "feature", "No word on its kind"]]);
});

test("where the settings' kinds have no feature, a checklist line is the nearest of them (NS-1105)", async () => {
  put("r.md", "- [ ] T-1 one\n- [ ] T-2 two #feature\n");
  const kindsOf = async (kinds: string[]) => {
    const read = await readRegister(root, { sources: ["r.md"], kinds });
    expect(read.faults).toEqual([]);
    return read.items.map((i) => i.kind);
  };
  expect(await kindsOf(["defect", "requirement"])).toEqual(["requirement", "requirement"]);
  expect(await kindsOf(["defect", "chore"])).toEqual(["defect", "defect"]);
  expect(await kindsOf(["initiative", "chore"])).toEqual(["chore", "chore"]);
});
