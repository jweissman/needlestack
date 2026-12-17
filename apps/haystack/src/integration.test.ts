import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAtlas } from "./atlas.ts";
import { discover, wiring, workflow } from "./init.ts";
import { pinnable } from "./version.ts";
import { checkAtlasPins, declaredTests, pinsFor } from "./pins.ts";

const defaultWorkflow = () => workflow("hs", pinnable());

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-integration-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, text: string) => (mkdirSync(join(root, path, ".."), { recursive: true }), writeFileSync(join(root, path), text));

test("literal it.each tables are pins too: each row is a test named as the runner names it", () => {
  const src = `describe("layout", () => {\n  it.each([[1280, 800], [390, 844]] as const)("at %i by %i it holds", (w, h) => {});\n});\nit.each(["a", "b"])("letter %s", () => {});\nconst rows = [[1]];\nit.each(rows)("dynamic %i", () => {});`;
  expect([...declaredTests(src).keys()]).toEqual(["layout > at 1280 by 800 it holds", "layout > at 390 by 844 it holds", "letter a", "letter b"]);
});

test("a quarantined spec's proofs do not hold, and say why; validate picks the pins an item, capability or aspect claims", async () => {
  put("test/a.test.ts", `test("one", () => {});\ntest("two", () => {});`);
  put("test/quarantine.json", JSON.stringify({ files: { "test/a.test.ts": "flaky on CI" } }));
  const { atlas } = parseAtlas("## I. Core\n### A. Parts\n- `parts` The parts\n  - pin: one holds → test/a.test.ts › one (XX-1)\n## II. Edges\n### A. Rims\n- `rims` The rims\n  - pin: two holds → test/a.test.ts › two\n", "atlas.md");
  const [r] = await checkAtlasPins(root, atlas, "r1");
  expect(r!.holds).toBe(false);
  expect(r!.detail[0]).toBe("test/a.test.ts is quarantined: flaky on CI");
  const ids = (target: string) => {
    const pick = pinsFor(atlas, target, [{ id: "XX-1" }, { id: "XX-2", capability: "rims" }]);
    if (typeof pick === "string") return pick;
    return [...["parts", "rims"]].flatMap((cap) => (atlas.roots.flatMap((n) => n.children).flatMap((n) => n.capabilities).find((c) => c.id === cap)!.pins ?? []).filter((p) => pick(cap, p)).map((p) => p.id));
  };
  expect(ids("XX-1")).toEqual(["parts/one-holds"]);
  expect(ids("XX-2")).toEqual(["rims/two-holds"]);
  expect(ids("II")).toEqual(["rims/two-holds"]);
  expect(ids("all")).toHaveLength(2);
  expect(ids("nope")).toContain('no item, capability or aspect "nope"');
});

test("hs init wires hs verify into what the repository already runs: a script, first in the fast check, and CI", async () => {
  put("package.json", JSON.stringify({ name: "x", scripts: { test: "bun test", check: "tsc && bun test" } }, null, 2));
  put("test/x.test.ts", "");
  // NS-592: by default the repository's own script is left alone and the change is only proposed.
  const plain = await wiring(root, await discover(root));
  const kept = JSON.parse(plain.packageJson!.next) as { scripts: Record<string, string> };
  expect(kept.scripts.haystack).toBe("hs verify");
  expect(kept.scripts.check).toBe("tsc && bun test");
  expect(plain.proposed?.join("\n")).toContain('"check": hs verify && tsc && bun test');
  const w = await wiring(root, await discover(root), { wireTest: true });
  const pkg = JSON.parse(w.packageJson!.next) as { scripts: Record<string, string> };
  expect(pkg.scripts.haystack).toBe("hs verify");
  expect(pkg.scripts.check).toBe("hs verify && tsc && bun test");
  expect(pkg.scripts.test).toBe("bun test");
  // No lockfile: CI installs only hs, never a guessed package manager (a Python repository has none at all).
  expect(w.workflow?.text).toBe(defaultWorkflow().replace("      - run: bun install --frozen-lockfile\n", ""));
  put("bun.lock", "");
  expect((await wiring(root, await discover(root))).workflow?.text).toBe(defaultWorkflow());
  rmSync(join(root, "bun.lock"));
  // Already wired: nothing to say.
  put("package.json", JSON.stringify({ scripts: { check: "hs verify && bun test" } }));
  put(".github/workflows/ci.yml", "jobs:\n  a:\n    steps:\n      - run: hs verify\n");
  expect(await wiring(root, await discover(root))).toEqual({});
});
