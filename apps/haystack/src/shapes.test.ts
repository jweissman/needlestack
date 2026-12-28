// Registers in other Markdown shapes (NS-218): read in place like tables, written back in the same shape.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planAdd, planSetField, planSetState } from "./register-plan.ts";
import { readRegister } from "./register.ts";

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-shapes-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const write = (path: string, text: string) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const apply = async (p: Promise<{ path: string; next: string }>) => {
  const { path, next } = await p;
  write(path, next);
  return next;
};

test("a checklist: the box is the state, a P-token the priority, an @name the owner; written back as a checklist", async () => {
  write("TODO.md", "# To do\n\n- [ ] KS-1 Trailing commas crash #parser P1 @dana\n- [x] KS-2 Unicode identifiers\n- [ ] not an item\n");
  const config = { sources: ["TODO.md"] };
  const { items, faults } = await readRegister(root, config);
  expect(faults).toEqual([]);
  expect(items.map((i) => [i.id, i.what, i.state, i.pri, i.owner, i.tags])).toEqual([
    ["KS-1", "Trailing commas crash #parser", "open", "P1", "dana", ["parser"]],
    ["KS-2", "Unicode identifiers", "closed", "", undefined, []],
  ]);
  expect(await apply(planSetState(root, config, "KS-1", "closed"))).toContain("- [x] KS-1 Trailing commas crash #parser P1 @dana");
  expect(await apply(planSetField(root, config, "KS-2", "pri", "P3"))).toContain("- [x] KS-2 Unicode identifiers P3");
  await expect(planSetState(root, config, "KS-1", "active")).rejects.toThrow("a checklist line: it can be open or closed");
  expect(await apply(planAdd(root, config, { id: "", what: "Error positions off", pri: "P2" }))).toContain("- [ ] KS-3 Error positions off P2\n- [ ] not an item");
});

test("a heading per issue: its field lines are its cells; a field is rewritten in place or added in the same style", async () => {
  write("ISSUES.md", "# Issues\n\n## KS-1 Trailing commas crash\n- **Status:** open (2026-11-02): seen in playtest\n- **Priority:** P1\n\nThe tokenizer stops at `,]`.\n\n## KS-2 Unicode identifiers\n- **Status:** fixed\n\n## KS-3 notes on the parser\nNo status here, so not an item.\n");
  const config = { sources: ["ISSUES.md"] };
  const { items } = await readRegister(root, config);
  expect(items.map((i) => [i.id, i.what, i.state, i.pri, i.since])).toEqual([["KS-1", "Trailing commas crash", "open", "P1", "2026-11-02"], ["KS-2", "Unicode identifiers", "closed", "", undefined]]);
  const next = await apply(planSetState(root, config, "KS-1", "closed"));
  expect(next).toMatch(/- \*\*Status:\*\* closed \(\d{4}-\d{2}-\d{2}\): seen in playtest\n- \*\*Priority:\*\* P1\n\nThe tokenizer/);
  expect(await apply(planSetField(root, config, "KS-2", "owner", "sam"))).toContain("## KS-2 Unicode identifiers\n- **Status:** fixed\n- **Owner:** sam\n");
  expect(await apply(planAdd(root, config, { id: "KS-4", what: "Tabs miscount", pri: "P2" }))).toMatch(/## KS-4 Tabs miscount\n- \*\*Status:\*\* open\n- \*\*Kind:\*\* defect\n- \*\*Priority:\*\* P2\n$/);
  expect((await readRegister(root, config)).items.map((i) => i.id)).toEqual(["KS-1", "KS-2", "KS-4"]);
});

test("one file per issue with front matter: a glob source; a new item is a new file", async () => {
  write("issues/KS-1.md", "---\nid: KS-1\nstatus: open\npriority: P1\nowner: dana\n---\n\n# Trailing commas crash\n\nDetails.\n");
  write("issues/KS-2.md", '---\nid: KS-2\ntitle: "Unicode identifiers"\nstatus: fixed\n---\n');
  write("issues/README.md", "How we file issues.\n");
  const config = { sources: ["issues/*.md"] };
  const { items, faults } = await readRegister(root, config);
  // NS-760: a file the pattern matches and nothing reads is said, as hs lint and the native reader already did.
  expect(faults).toEqual(["issues/README.md: no table with an id column, and no checklist, heading or front matter item"]);
  expect(items.map((i) => [i.id, i.what, i.state, i.pri, i.source])).toEqual([["KS-1", "Trailing commas crash", "open", "P1", "issues/KS-1.md"], ["KS-2", "Unicode identifiers", "closed", "", "issues/KS-2.md"]]);
  expect(await apply(planSetState(root, config, "KS-1", "closed"))).toBe("---\nid: KS-1\nstatus: closed\npriority: P1\nowner: dana\n---\n\n# Trailing commas crash\n\nDetails.\n");
  expect(await apply(planSetField(root, config, "KS-2", "pri", "P3"))).toBe('---\nid: KS-2\ntitle: "Unicode identifiers"\nstatus: fixed\npriority: P3\n---\n');
  const add = await planAdd(root, config, { id: "", what: "Tabs miscount", capability: "errors" });
  expect([add.path, add.next]).toEqual(["issues/KS-3.md", "---\nid: KS-3\ntitle: Tabs miscount\nkind: defect\nstatus: open\npriority: P2\ncapability: errors\n---\n\n# Tabs miscount\n"]);
});
