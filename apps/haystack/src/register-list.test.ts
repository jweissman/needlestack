// The read side of `hs register` (NS-411, NS-412, NS-413): several ids, --by, --fields, the kernel's where and by.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "cli.ts");
let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-reglist-"));
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, ".haystack"), '[register]\nsources = ["docs/register.md"]\n\n[atlas]\nsource = "docs/atlas.md"\n\n[stream.parsing]\nwhere = "capability = parser"\n');
  writeFileSync(join(root, "docs/atlas.md"), "# Atlas\n\n## Product\n\n### Parts\n\n- `parser` the parser\n- `report` the report\n");
  writeFileSync(
    join(root, "docs/register.md"),
    [
      "# Register",
      "",
      "| id | what | kind | state | pri | capability | owner |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| T-1 | parse a thing (issue #8) #alpha #beta | requirement | open | P1 | parser | agent |",
      "| T-2 | report a thing (issue #8) #alpha | defect | closed | P0 | report | human |",
      "| T-3 | another parse thing | requirement | active | P1 | parser | agent |",
      "| T-4 | a late wish | requirement | open | P3 | report | agent |",
      "",
    ].join("\n"),
  );
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const hs = (...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, CLI, "--root", root, ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
type Count = { key: Record<string, string>; n: number };

test("show takes several ids: unknown ones are named on stderr, the others still print, exit 1 (NS-411)", () => {
  const r = hs("register", "show", "T-1", "T-9", "T-3");
  expect(r.code).toBe(1);
  expect(r.out).toContain("T-1");
  expect(r.out).toContain("T-3");
  expect(r.err).toContain("no item T-9");
  expect(hs("register", "show", "T-2").code).toBe(0);
  expect(JSON.parse(hs("register", "show", "T-1", "T-2", "--json").out).rows.map((i: { id: string }) => i.id)).toEqual(["T-1", "T-2"]);
});

test("add warns on a capability the atlas does not place, and still plans the add (NS-411)", () => {
  const bad = hs("register", "add", "--what", "x", "--capability", "nosuch");
  expect(bad.code).toBe(0);
  expect(bad.err).toContain('capability "nosuch" is not in the atlas');
  expect(bad.out).toContain("dry run: add T-5");
  expect(hs("register", "add", "--what", "x", "--capability", "parser").err).not.toContain("not in the atlas");
});

test("add names the nearest atlas capability for a near miss or a longer name (NS-455)", () => {
  expect(hs("register", "add", "--what", "x", "--capability", "parsr").err).toContain('did you mean "parser"?');
  expect(hs("register", "add", "--what", "x", "--capability", "report-card").err).toContain('did you mean "report"?');
  expect(hs("register", "add", "--what", "x", "--capability", "nosuch").err).not.toContain("did you mean");
});

test("--by counts the selected items; a list field counts each value; pri is in priority order (NS-412)", () => {
  expect(JSON.parse(hs("register", "--by", "state", "--json").out)).toEqual({
    hs: expect.objectContaining({ report: "register --by state" }),
    by: ["state"],
    counts: [
      { key: { state: "open" }, n: 2 },
      { key: { state: "active" }, n: 1 },
      { key: { state: "closed" }, n: 1 },
    ],
  });
  const pri = hs("register", "--where", "state in (open, active)", "--by", "pri");
  expect(pri.out.split("\n").slice(0, 4).map((l) => l.trim().split(/\s+/))).toEqual([["pri", "n"], ["P1", "2"], ["P3", "1"], ["3", "items"]]);
  const tags = JSON.parse(hs("register", "--by", "tag", "--json").out).counts as Count[];
  expect(tags[0]).toEqual({ key: { tag: "(none)" }, n: 2 });
  expect(tags.find((c) => c.key.tag === "alpha")!.n).toBe(2);
  expect(tags.find((c) => c.key.tag === "beta")!.n).toBe(1);
  const cross = JSON.parse(hs("register", "--state", "open", "--by", "capability,pri", "--json").out).counts as Count[];
  expect(cross.map((c) => [c.key, c.n])).toEqual([
    [{ capability: "parser", pri: "P1" }, 1],
    [{ capability: "report", pri: "P3" }, 1],
  ]);
  expect(hs("register", "--where", 'what ~ "issue #8"', "--by", "state").out).toContain("2 items");
  const none = hs("register", "--by", "nosuch");
  expect(none.code).not.toBe(0);
  expect(none.err).toContain('no field "nosuch"');
});

test("--fields picks the columns; a pipe is never cut (NS-413)", () => {
  expect(hs("register", "--fields", "id,pri,capability").out.split("\n")[0]).toBe("T-1 P1 parser");
  expect(hs("register", "--fields", "nosuch").code).not.toBe(0);
  expect(hs("register").out.split("\n")[0]).toContain("(issue #8) #alpha #beta");
});

test("the kernel's items op takes where and by, and answers as the command does (NS-412)", async () => {
  const p = Bun.spawn([process.execPath, CLI, "--root", root, "kernel"], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const reqs = [
    { id: 1, op: "items", args: { where: "capability = parser" } },
    { id: 2, op: "items", args: { where: "state in (open, active)", by: ["pri"] } },
    { id: 3, op: "items", args: { by: "capability,state" } },
    { id: 4, op: "items", args: { where: "pri <=" } },
    { id: 5, op: "items", args: { by: "nosuch" } },
    { id: 6, op: "items", args: { by: [] } },
    { id: 7, op: "items", args: { by: 3 } },
  ];
  p.stdin.write(reqs.map((r) => JSON.stringify(r)).join("\n") + "\n");
  p.stdin.end();
  const out = (await new Response(p.stdout).text()).trim().split("\n").map((l) => JSON.parse(l));
  await p.exited;
  expect(out[0].result.items.map((i: { id: string }) => i.id)).toEqual(["T-1", "T-3"]);
  expect(out[1].result).toEqual({ total: 3, by: ["pri"], counts: [{ key: { pri: "P1" }, n: 2 }, { key: { pri: "P3" }, n: 1 }] });
  expect(out[2].result.by).toEqual(["capability", "state"]);
  for (const k of [3, 4, 5, 6]) expect(out[k]).toMatchObject({ ok: false, error: { code: "bad_request" } });
});

test("stream is a field everywhere, and an unknown field is one error everywhere (NS-410)", () => {
  expect(hs("register", "--where", "stream = parsing", "--fields", "id,stream").out).toBe("T-1 parsing\nT-3 parsing\n2 items\n");
  expect(hs("register", "--where", "stream = unsorted", "--fields", "id").out).toBe("T-2\nT-4\n2 items\n");
  const by = JSON.parse(hs("register", "--by", "stream", "--json").out).counts as Count[];
  expect(by.map((c) => [c.key.stream, c.n])).toEqual([["parsing", 2], ["unsorted", 2]]);
  const want = 'no field "nosuch"; the fields are id, what';
  for (const args of [["--where", "nosuch = 1"], ["--by", "nosuch"], ["--fields", "nosuch"]]) {
    const r = hs("register", ...args);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(want);
  }
});

test("set takes several ids, or --where SELECTOR, as one dry-run patch, and --apply writes them all (NS-456)", async () => {
  const many = hs("register", "set", "T-1", "T-3", "--state", "held", "--reason", "waits");
  expect(many.code, many.err).toBe(0);
  expect(many.out).toContain("T-1");
  expect(many.out).toContain("T-3");
  expect(many.out.match(/re-run with --apply/g)).toHaveLength(1);
  const sel = hs("register", "set", "--where", "capability = parser and state = open", "--pri", "P3");
  expect(sel.code, sel.err).toBe(0);
  expect(sel.out).toContain("T-1");
  expect(sel.out).not.toContain("T-3");
  expect(hs("register", "set", "--where", "capability = nosuch", "--pri", "P3").err).toContain("no item matches");
  expect(hs("register", "set", "--pri", "P3").err).toContain("hs register set ID");
  // The check is all or nothing: an unknown id stops the whole patch.
  expect(hs("register", "set", "T-1", "T-99", "--pri", "P3").code).not.toBe(0);

  const own = mkdtempSync(join(tmpdir(), "hs-regset-"));
  try {
    writeFileSync(join(own, ".haystack"), '[register]\nsources = ["register.md"]\n');
    writeFileSync(join(own, "register.md"), "| id | what | kind | state | pri | capability |\n| --- | --- | --- | --- | --- | --- |\n| X-1 | one | defect | open | P2 | a |\n| X-2 | two | defect | open | P2 | a |\n| X-3 | three | defect | open | P2 | b |\n");
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: own });
    const r = Bun.spawnSync([process.execPath, CLI, "--root", own, "register", "set", "--where", "capability = a", "--pri", "P0", "--apply"], { cwd: own, stdout: "pipe", stderr: "pipe" });
    expect(r.exitCode, r.stderr.toString()).toBe(0);
    const text = await Bun.file(join(own, "register.md")).text();
    expect(text).toContain("| X-1 | one | defect | open | P0 | a |");
    expect(text).toContain("| X-2 | two | defect | open | P0 | a |");
    expect(text).toContain("| X-3 | three | defect | open | P2 | b |");
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
});
