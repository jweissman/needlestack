import { pinnable, toolVersion } from "./version.ts";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAtlas } from "./atlas.ts";
import { changesSince } from "./git-trunk.ts";
import { changedFiles, commitMessages, failed, MARKER, mergeBase, registerAt, registerChanges, renderComment, touchedPins, workflow } from "./ci.ts";
import type { Item } from "./register.ts";

const ATLAS = `## I. Text
### A. Slugs
- \`slugify\` Slugs from titles
  - pin: keeps unicode letters → src/slug.test.ts › keeps unicode letters
  - pin: counts words → src/count.test.ts › counts words
`;

const item = (id: string, state: string, what = `item ${id}`) => ({ id, state, what }) as Item;

describe("hs ci", () => {
  const { atlas } = parseAtlas(ATLAS, "docs/atlas.md");
  const results = [
    { name: "slugify/keeps-unicode-letters", capability: "slugify", claim: "keeps unicode letters", holds: true, detail: [] },
    { name: "slugify/counts-words", capability: "slugify", claim: "counts words", holds: false, detail: ["src/count.test.ts does not exist"] },
  ];

  test("touched pins are those whose proving test file changed, or all when the atlas changed", () => {
    expect(touchedPins(atlas, results, ["src/slug.test.ts", "README.md"]).map((p) => p.name)).toEqual(["slugify/keeps-unicode-letters"]);
    expect(touchedPins(atlas, results, ["README.md"])).toEqual([]);
    expect(touchedPins(atlas, results, ["docs/atlas.md"], true)).toHaveLength(2);
  });

  test("register changes are added, moved and reworded items, then items named in commits", () => {
    const before = [item("X-1", "open"), item("X-2", "open"), item("X-3", "open")];
    const after = [item("X-1", "closed"), item("X-2", "open"), item("X-3", "open", "sharper"), item("X-4", "open")];
    expect(registerChanges(before, after, "fix X-2 and X-1")).toEqual([
      { id: "X-1", what: "item X-1", from: "open", to: "closed" },
      { id: "X-3", what: "sharper", from: "open", to: "open" },
      { id: "X-4", what: "item X-4", from: null, to: "open" },
      { id: "X-2", what: "item X-2", from: "open", to: "open", mentioned: true },
    ]);
  });

  test("the comment carries a marker, pins, ratchet deltas and items, and fails on a broken pin or regression", () => {
    const report = {
      base: "abcdef0123",
      changed: ["a", "b"],
      pins: [results[0]!],
      ratchets: [
        { name: "type_errors", status: "improved" as const, compare: "nonincreasing", reading: 3, baseline: 5 },
        { name: "tests", status: "held" as const, compare: "nondecreasing", reading: 10, baseline: 10 },
      ],
      items: [{ id: "X-1", what: "a | b", from: "open", to: "closed" }],
    };
    const md = renderComment(report);
    expect(md.startsWith(MARKER)).toBe(true);
    expect(md).toContain("2 files changed since `abcdef0`");
    expect(md).toContain("| ✓ | `slugify/keeps-unicode-letters` | keeps unicode letters |");
    expect(md).toContain("| ✓ | `type_errors` | 3 | 5 | -2 | improved |");
    expect(md).toContain("| ✓ | `tests` | 10 | 10 |  | held |");
    expect(md).toContain("- **X-1** open → closed: a | b");
    expect(failed(report)).toBe(false);
    expect(failed({ ...report, pins: results })).toBe(true);
    expect(failed({ ...report, ratchets: [{ ...report.ratchets[0]!, status: "regressed" }] })).toBe(true);
    expect(renderComment({ ...report, pins: [], ratchets: [], items: [] })).toContain("No pin's proving test changed.");
  });

  test("the workflow gates on verify and keeps one comment per pull request", () => {
    const yml = workflow("bun bin/hs");
    expect(yml).toContain("run: bun bin/hs verify");
    expect(yml).toContain("bun bin/hs ci --base origin/${{ github.base_ref }}");
    expect(yml).toContain("--edit-last");
    expect(yml).toContain("fetch-depth: 0");
  });

  test("the workflow runs the land gate where one is declared, as hs ci --workflow writes it, and verify where none is (NS-27)", () => {
    expect(workflow("hs", undefined, "bun", "land")).toContain("run: hs gate land --pure");
    expect(workflow("hs", undefined, "bun", "land")).not.toContain("hs verify");
    expect(workflow("hs")).toContain("run: hs verify --pure");
    const written = (toml: string) => {
      const root = mkdtempSync(join(tmpdir(), "hs-ci-gate-"));
      writeFileSync(join(root, ".haystack"), toml);
      Bun.spawnSync(["git", "init", "-q"], { cwd: root });
      return Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "--root", root, "ci", "--workflow"], { cwd: root }).stdout.toString();
    };
    expect(written('[gate.land]\nrequires = ["lint"]\n')).toContain("hs gate land --pure");
    expect(written('[land]\ngate = "ship"\n[gate.ship]\nrequires = ["lint"]\n')).toContain("hs gate ship --pure");
    expect(written("")).toContain("hs verify --pure");
  });

  test("the workflow installs the exact hs that wrote it; every receipt names its hs (NS-273)", () => {
    expect(workflow("hs", "8dc1b1a")).toContain("bun install --global github:jweissman/needlestack#8dc1b1a   # hs, pinned (hs --version)");
    expect(workflow("hs")).toContain("pin one with #REVISION (hs --version)");
    expect(pinnable({ name: "hs", version: "0.1.0", revision: "8dc1b1a" })).toBe("8dc1b1a");
    expect(pinnable({ name: "hs", version: "0.1.0", revision: "8dc1b1a+dirty" })).toBeUndefined();
    expect(pinnable({ name: "hs", version: "0.1.0", revision: "unknown" })).toBeUndefined();
    expect(toolVersion()).toMatchObject({ name: "hs", version: require("../../../package.json").version });
  });

  test("reads changes, commits and the register at the merge base from git", () => {
    const root = mkdtempSync(join(tmpdir(), "hs-ci-"));
    const sh = (...cmd: string[]) => Bun.spawnSync(cmd, { cwd: root, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    const table = (state: string) => `| ID | What | Kind | State | Pri |\n| --- | --- | --- | --- | --- |\n| X-1 | thing | defect | ${state} | P1 |\n`;
    sh("git", "init", "-q", "-b", "main");
    writeFileSync(join(root, "register.md"), table("open"));
    writeFileSync(join(root, "old.ts"), "export const old = 1;\n");
    sh("git", "add", ".");
    sh("git", "commit", "-qm", "start");
    sh("git", "checkout", "-qb", "work");
    writeFileSync(join(root, "register.md"), table("closed"));
    sh("git", "commit", "-qam", "close X-1");
    writeFileSync(join(root, "new.ts"), "");
    const base = mergeBase(root, "main");
    expect(changedFiles(root, base)).toEqual(["new.ts", "register.md"]);
    // A moved file is its old name gone and its new one added, before the move is committed and after (NS-961).
    sh("git", "mv", "old.ts", "moved.ts");
    const moved = [["moved.ts", "A"], ["new.ts", "A"], ["old.ts", "D"], ["register.md", "M"]];
    const since = (ref: string) => [...changesSince(root, ref)].sort(([a], [b]) => a!.localeCompare(b!));
    expect(since(base)).toEqual(moved as [string, string][]);
    expect(since("HEAD").filter(([f]) => /old|moved/.test(f))).toEqual([["moved.ts", "A"], ["old.ts", "D"]]);
    sh("git", "commit", "-qm", "move it");
    expect(since(base)).toEqual(moved as [string, string][]);
    expect(commitMessages(root, base)).toContain("close X-1");
    expect(registerAt(root, { sources: ["register.md"] }, base).map((i) => i.state)).toEqual(["open"]);
    expect(() => mergeBase(root, "nope")).toThrow("cannot find a merge base");
  });
});
