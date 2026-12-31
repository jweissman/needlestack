import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atlasView, parseAtlas, renderAtlas } from "./atlas.ts";
import { checkAtlasPins, declaredTests, parsePin, runAtlasPins, specResults } from "./pins.ts";

const ATLAS = `## I. Text 📖
### A. Slugs
- \`slugify\` Slugs from titles
  - pin: keeps unicode letters → src/widget.test.ts › slugify keeps unicode letters (WG-1)
  - pin: joins words with dashes -> src/widget.test.ts > slugify joins words with dashes
  - pin: nests describes → src/widget.test.ts › counting > blanks > are ignored; src/widget.test.ts › skipped one
- \`count\` Counting
`;

const TESTS = `import { describe, expect, test } from "bun:test";
// test("commented out", () => {});
test("slugify joins words with dashes", () => {
  expect("{").toBe("{");
});
describe("counting", () => {
  describe("blanks", () => {
    test("are ignored", () => {});
  });
});
test.skip("skipped one", () => {});
describe.todo("later", () => { test("inside", () => {}); });
`;

describe("pins", () => {
  test("the pin line: claim, proofs, describe paths and a register reference", () => {
    expect(parsePin("keeps unicode letters → a.test.ts › slugify keeps it (WG-1)", "slugify")).toEqual({
      id: "slugify/keeps-unicode-letters",
      claim: "keeps unicode letters",
      proofs: [{ file: "a.test.ts", test: "slugify keeps it" }],
      item: "WG-1",
    });
    expect(parsePin("x -> a.test.ts > outer > inner; b.test.ts › y", "c")).toMatchObject({ proofs: [{ file: "a.test.ts", test: "outer > inner" }, { file: "b.test.ts", test: "y" }] });
    expect(parsePin("x → a.test.ts › outer › `a; b > c (WG-2)`; b.test.ts › `y` (WG-3)", "c")).toMatchObject({
      proofs: [{ file: "a.test.ts", test: "outer > a; b > c (WG-2)" }, { file: "b.test.ts", test: "y" }],
      item: "WG-3",
    });
    expect(parsePin("x → a.test.ts › `unclosed; y", "c")).toBeString();
    // A ';' inside a test name stays in the name; one before another file still separates proofs (NS-201).
    expect(parsePin("x → a.test.ts › first part; second part", "c")).toMatchObject({ proofs: [{ file: "a.test.ts", test: "first part; second part" }] });
    expect(parsePin("x → a.test.ts › word; more; b.test.ts › z (WG-9)", "c")).toMatchObject({ item: "WG-9", proofs: [{ test: "word; more" }, { file: "b.test.ts", test: "z" }] });
    expect(parsePin("no arrow here", "c")).toBeString();
    expect(parsePin("claim → a.test.ts", "c")).toBeString();
  });

  test("pins nest under capabilities in the atlas; misplaced ones are issues", () => {
    const { atlas, issues } = parseAtlas(ATLAS, "atlas.md");
    expect(issues).toEqual([]);
    const slugify = atlas.roots[0]!.children[0]!.capabilities[0]!;
    expect(slugify.pins!.map((p) => p.id)).toEqual(["slugify/keeps-unicode-letters", "slugify/joins-words-with-dashes", "slugify/nests-describes"]);
    const bad = parseAtlas("## A\n- pin: x → a › b\n### B\n- `c` C\n  - pin: oops\n", "a.md").issues.map((i) => i.message);
    expect(bad).toEqual(["pin is not nested under a capability", "pin has no → between its claim and its proof"]);
  });

  test("a pin may name its own id, so a claim can repeat and rewording keeps its history", () => {
    const text = "## A\n- `census` Census\n  - pin `shard-1`: every adventure ends → a.test.ts › one\n  - pin `shard-2`: every adventure ends → a.test.ts › two\n  - pin: plain → a.test.ts › three\n";
    const { atlas, issues } = parseAtlas(text, "a.md");
    expect(issues).toEqual([]);
    expect(atlas.roots[0]!.capabilities[0]!.pins!.map((p) => [p.id, p.claim])).toEqual([
      ["census/shard-1", "every adventure ends"], ["census/shard-2", "every adventure ends"], ["census/plain", "plain"],
    ]);
    // A repeated claim without ids says how to keep both; a repeated id is an error as it stands.
    const twice = parseAtlas("## A\n- `c` C\n  - pin: same → a.test.ts › one\n  - pin: same → a.test.ts › two\n  - pin `x`: p → a.test.ts › 3\n  - pin `x`: q → a.test.ts › 4\n", "a.md").issues.map((i) => i.message);
    expect(twice).toEqual(["pin c/same is also listed at line 3; if both are meant, name one: - pin `ID`: …", "pin c/x is also listed at line 5"]);
  });

  test("declared tests join describe blocks with > and mark skip, todo and failing", () => {
    const t = declaredTests(TESTS);
    expect([...t.keys()]).toEqual(["slugify joins words with dashes", "counting > blanks > are ignored", "skipped one", "later > inside"]);
    expect(t.get("skipped one")!.disabled).toBe(true);
    expect(t.get("later > inside")!.disabled).toBe(true);
    expect(t.get("counting > blanks > are ignored")!.disabled).toBe(false);
  });

  test("quasi-static check: file exists, test declared and enabled", async () => {
    const root = mkdtempSync(join(tmpdir(), "pins-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/widget.test.ts"), TESTS);
    const results = await checkAtlasPins(root, parseAtlas(ATLAS, "atlas.md").atlas, "r1");
    expect(results.map((r) => [r.name, r.holds])).toEqual([
      ["slugify/keeps-unicode-letters", false],
      ["slugify/joins-words-with-dashes", true],
      ["slugify/nests-describes", false],
    ]);
    expect(results[0]!.detail[0]).toContain('declares no test named "slugify keeps unicode letters"');
    expect(results[2]!.detail).toEqual(['"skipped one" is skip, todo or failing']);
  });

  test("a test inside describe is found by its own name, as the run that proves it finds it (NS-1115)", async () => {
    const root = mkdtempSync(join(tmpdir(), "pins-"));
    writeFileSync(join(root, "till.test.js"), 'describe("till", () => {\n  test("two apples cost sixty", () => {});\n  test.skip("a pear", () => {});\n});\n');
    const map = (names: string[]) => `# Map\n\n## Shop\n- \`till\` Till\n${names.map((n, i) => `  - pin: claim ${i} → till.test.js › ${n}`).join("\n")}\n`;
    const results = await checkAtlasPins(root, parseAtlas(map(["two apples cost sixty", "till > two apples cost sixty", "a pear", "apples cost sixty"]), "atlas.md").atlas, "r1");
    expect(results.map((r) => r.detail)).toEqual([[], [], ['"a pear" is skip, todo or failing'], ['till.test.js declares no test named "apples cost sixty"']]);
  });

  test("Bun's JUnit report becomes full names → passed", () => {
    const xml = `<testsuites><testsuite name="x.test.ts">
  <testsuite name="outer"><testsuite name="in">
    <testcase name="a &amp; b" classname="in &gt; outer" />
  </testsuite>
  <testcase name="c"><failure type="AssertionError" message="no">x</failure></testcase>
  </testsuite>
  <testcase name="s"><skipped /></testcase>
</testsuite></testsuites>`;
    expect([...specResults(xml).values()].flatMap((f) => Object.entries(f.tests)).filter(([, end]) => end !== "skipped")).toEqual([["outer > in > a & b", "passed"], ["outer > c", "failed"]]);
  });

  test("pins --run records results, and the quasi-static check reads them back", async () => {
    const root = mkdtempSync(join(tmpdir(), "pins-run-"));
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    writeFileSync(join(root, "a.test.ts"), `import { expect, test } from "bun:test";\ntest("ok", () => expect(1).toBe(1));\ntest("broken", () => expect(1).toBe(2));\n`);
    const { atlas } = parseAtlas("## A\n- `c` C\n  - pin: works → a.test.ts › ok\n  - pin: breaks → a.test.ts › broken\n", "atlas.md");
    expect((await checkAtlasPins(root, atlas, "r1")).map((r) => r.holds)).toEqual([true, true]);
    const ran = await runAtlasPins(root, atlas, "r1");
    expect(ran.map((r) => r.holds)).toEqual([true, false]);
    expect(ran[1]!.detail[0]).toContain("failed on its last run");
    expect((await checkAtlasPins(root, atlas, "r1")).map((r) => r.holds)).toEqual([true, false]);
  });

  test("a pin on a test named by its template holds when every test made from it passed, run by hs pins too (NS-876)", async () => {
    const root = mkdtempSync(join(tmpdir(), "pins-made-"));
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    writeFileSync(join(root, "a.test.ts"), 'import { expect, test } from "bun:test";\nfor (const n of [1, 2]) test(`counts ${n}`, () => expect(n).toBeLessThan(3));\nfor (const n of [1, 2]) test(`halves ${n}`, () => expect(n).toBe(1));\n');
    const { atlas } = parseAtlas("## A\n- `c` C\n  - pin: counts → a.test.ts › counts ${n}\n  - pin: halves → a.test.ts › halves ${n}\n", "atlas.md");
    expect((await runAtlasPins(root, atlas, "r1")).map((r) => r.holds)).toEqual([true, false]);
  });

  test("a runner that leaves no report says nothing about the test: unknown (cause broke), never failed (NS-393)", async () => {
    const root = mkdtempSync(join(tmpdir(), "pins-noreport-"));
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    writeFileSync(join(root, "a.test.ts"), `import { test } from "bun:test";\ntest("ok", () => { throw ;\n`);
    const { atlas } = parseAtlas("## A\n- `c` C\n  - pin: works → a.test.ts › ok\n", "atlas.md");
    const [r] = await runAtlasPins(root, atlas, "r1");
    expect(r!.holds).toBe(false);
    expect(r!.error).toContain("left no report");
    expect(r!.detail.join(" ")).not.toContain("failed on its last run");
    // No reading was recorded as a failure, so a later quasi-static check is not told the test failed.
    expect((await checkAtlasPins(root, atlas, "r1"))[0]!.detail.join(" ")).not.toContain("failed on its last run");
  });

  test("the atlas shows proof coverage", () => {
    const view = atlasView(parseAtlas(ATLAS, "atlas.md").atlas, []);
    expect(view.totals).toMatchObject({ pinned: 1, pins: 3, capabilities: 2 });
    const text = renderAtlas(view);
    expect(text).toContain("1/2 pinned (3 pins)");
    expect(text).toMatch(/slugify .*3 pins/);
    expect(text).toMatch(/count .*no pins/);
  });
});

describe("a recorded run counts only at its revision (NS-394)", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "pins-stale-"));
    Bun.spawnSync(["git", "init", "-q"], { cwd: root });
    writeFileSync(join(root, "a.test.ts"), `import { expect, test } from "bun:test";\ntest("ok", () => expect(1).toBe(1));\ntest("broken", () => expect(1).toBe(2));\n`);
    const { atlas } = parseAtlas("## A\n- `c` C\n  - pin: works → a.test.ts › ok\n  - pin: breaks → a.test.ts › broken\n", "atlas.md");
    return { root, atlas };
  };

  test("a passing run from an older revision is stale at HEAD: reference only, with a cause and a way forward", async () => {
    const { root, atlas } = setup();
    await runAtlasPins(root, atlas, "old");
    const [works] = await checkAtlasPins(root, atlas, "new");
    expect(works!.proof).toBe("reference");
    expect(works!.stale).toContain("another revision");
    const { pinsVerdict } = await import("./pin-verdict.ts");
    const v = pinsVerdict("pins:ran", [{ name: works!.name, holds: works!.holds, detail: works!.detail, proof: works!.proof, stale: works!.stale }], "new", "t", "", true);
    expect(v.verdict.outcome).toBe("unknown");
    expect(v.verdict.causes).toContain("stale");
    expect(v.verdict.next?.join(" ")).toContain("hs check");
  });

  test("a failing run from an older revision does not fail the pin at HEAD", async () => {
    const { root, atlas } = setup();
    await runAtlasPins(root, atlas, "old");
    expect((await checkAtlasPins(root, atlas, "old")).map((r) => r.holds)).toEqual([true, false]);
    expect((await checkAtlasPins(root, atlas, "new")).map((r) => r.holds)).toEqual([true, true]);
  });

  test("a run at the same revision still counts", async () => {
    const { root, atlas } = setup();
    await runAtlasPins(root, atlas, "same");
    const [works] = await checkAtlasPins(root, atlas, "same");
    expect(works!.proof).toBe("runner");
    expect(works!.stale).toBeUndefined();
  });
});

test("NS-583: changed dirty inputs invalidate a recorded pin run at the same HEAD", async () => {
  const root = mkdtempSync(join(tmpdir(), "hs-dirty-pin-"));
  try {
    expect(Bun.spawnSync(["git", "init", "-q"], { cwd: root }).exitCode).toBe(0);
    const { atlas } = parseAtlas("## Text\n- `slugify` Slugs\n  - pin: keeps a name → widget.test.ts › keeps a name\n", "atlas.md");
    const file = join(root, "widget.test.ts");
    const source = 'import { test, expect } from "bun:test";\ntest("keeps a name", () => expect(1).toBe(1));\n';
    const revision = "1234567+dirty";
    writeFileSync(file, source);
    expect((await runAtlasPins(root, atlas, revision))[0]).toMatchObject({ proof: "runner", holds: true });
    writeFileSync(file, source.replace("toBe(1)", "toBe(2)"));
    expect((await checkAtlasPins(root, atlas, revision))[0]).toMatchObject({ proof: "reference", stale: expect.stringContaining("different worktree inputs") });
    expect((await runAtlasPins(root, atlas, revision))[0]).toMatchObject({ holds: false });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a test that takes a condition before its name is read, and the describe it is in (NS-875)", () => {
  const source = [
    "describe.skipIf(!built(\"x)\"))(\"group\", () => { test(\"in it\", () => {}); });",
    "test.skipIf(process.platform === \"win32\")(\"alone\", () => {});",
    "test.if(ok(1, (2)))(\"when\", () => {});",
    "it.todoIf(a)(`later`, () => {});",
    "test.skipIf(a)(named, () => {});",
  ];
  expect([...declaredTests(source.join("\n"))].sort()).toEqual(["alone", "group > in it", "later", "when"].map((n) => [n, { disabled: false }]));
});

test("a template in a template, a quote in a pattern and text that looks like a test hide no test and add none (NS-870)", () => {
  const source = [
    "describe(\"a map\", () => {",
    "  const map = `# Map\\n${ROWS.map((r) => `- \\`${r}\\` it's {${r}\\n`).join(\"\")} test(\"text\", () => {})`;",
    "  test(\"is read\", () => expect(/[\"'{]/.test(\"a\")).toBe(true));",
    "});",
    "const page = <p>it's here</p>;",
    "describe.each([[\"elf\"], [\"dwarf\"]])(\"the %s\", () => {",
    "  test.each([['the Company\\'s hand'], [\"a blessing\"]])(\"goes with %s\", () => {});",
    "});",
    "test(\"outside\", () => {});",
  ];
  expect([...declaredTests(source.join("\n")).keys()].sort()).toEqual(["a map > is read", "outside", "the %s > goes with a blessing", "the %s > goes with the Company's hand"]);
});
