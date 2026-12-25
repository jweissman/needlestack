import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { BoundaryConfig } from "./boundaries.ts";
import { citedPaths, domainReport, pickBoundary, renderDomains, renderMermaid, riskiestLine, RISK_FORMULA } from "./domains.ts";
import type { Item } from "./register.ts";

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), "hs-domains-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = (path: string, text: string) => (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text));
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
const item = (id: string, what: string, o: Partial<Item> = {}): Item => ({ id, what, kind: "defect", state: "open", pri: "P2", needs: [], section: "s", source: "r.md", line: 1, ...o });

const b: BoundaryConfig = {
  modules: { app: "apps/app/**", lib: "packages/lib/**", store: "packages/store/**" },
  allow: { app: ["lib", "store"], lib: [], store: [] },
  capabilities: { store: ["storage"] },
};

async function fixture() {
  put("packages/lib/index.ts", `export const one = 1;\n`);
  put("packages/store/db.ts", `export const db = 1;\n`);
  put("apps/app/main.ts", `import { db } from "../../packages/store/db.ts";\nimport { one } from "../../packages/lib/index.ts";\n`);
  put("packages/lib/bad.ts", `import { db } from "../store/db.ts";\n`); // lib may import nothing: one violation
  put("apps/app/main.test.ts", `import "./main.ts";\n`);
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "init");
  const items = [
    item("NS-1", "Crash in packages/lib/index.ts when empty", { pri: "P0" }),
    item("NS-2", "Slow path in `apps/app/main.ts:12` and packages/lib/index.ts", { kind: "feature", pri: "P2" }),
    item("NS-3", "Disk full is not reported", { capability: "storage", pri: "P1" }),
    item("NS-4", "Something nobody can place"),
    item("NS-5", "Closed one in packages/lib/index.ts", { state: "closed" }),
  ];
  return domainReport(root, "arch", "named", b, items);
}

test("items are placed by cited files, then capability; the rest are unplaced; closed items do not count", async () => {
  const r = await fixture();
  const ids = (m: string) => r.domains.find((d) => d.module === m)!.open.map((i) => i.id);
  expect(ids("lib")).toEqual(["NS-1", "NS-2"]);
  expect(ids("app")).toEqual(["NS-2"]); // cites files in two domains: placed in both
  expect(ids("store")).toEqual(["NS-3"]);
  expect(r.domains.find((d) => d.module === "store")!.open[0]!.by).toBe("capability");
  expect(r.unplaced).toEqual(["NS-4"]);
  expect(r.openItems).toBe(4);
  expect(citedPaths("see `apps/app/main.ts:12`, and docs/x.md.")).toContain("apps/app/main.ts");
});

test("counts, violations, lines and churn per domain; risk ranks the domains and the formula is printed", async () => {
  const r = await fixture();
  const d = (m: string) => r.domains.find((x) => x.module === m)!;
  expect(d("lib")).toMatchObject({ openDefects: 1, openOther: 1, urgent: 1, violations: 1 });
  expect(d("store")).toMatchObject({ openDefects: 1, urgent: 1, violations: 0 });
  expect(d("app").lines).toBe(2); // the test file is not counted
  expect(d("lib").churn).toBe(1);
  expect(d("lib").risk).toBe(3 * 1 + 2 * 1 + (1 * 1) / 10);
  expect(d("lib").class).toBe("watch");
  expect(r.domains.map((x) => x.module)).toEqual(["lib", "store", "app"]);
  expect(riskiestLine(r)).toContain("most pressed domain: lib");
  expect(riskiestLine(r)).toContain("1 boundary violation");
  const text = renderDomains(r, "shop");
  expect(text).toContain(RISK_FORMULA);
  expect(text).toContain("1 unplaced");
  expect(r.edges.find((e) => e.from === "lib" && e.to === "store")).toMatchObject({ allowed: false, violations: 1 });
});

test("mermaid: sanitised node ids, every edge references a declared node, a violated edge is red and thick", async () => {
  await fixture();
  const r = await domainReport(root, "arch", "named", { ...b, modules: { ...b.modules, "my-mod": "x/**" }, allow: { ...b.allow, "my-mod": ["lib"] } }, []);
  const m = renderMermaid(r);
  const lines = m.split("\n");
  expect(lines[0]).toBe("flowchart LR");
  const nodes = new Set(lines.flatMap((l) => (/^ {2}(m_\w+)\[".*"\]:::(ok|watch|risk)$/.exec(l) ? [/^ {2}(m_\w+)/.exec(l)![1]!] : [])));
  expect(nodes.has("m_my_mod")).toBe(true);
  expect(nodes.size).toBe(4);
  for (const c of ["ok", "watch", "risk"]) expect(m).toContain(`classDef ${c} `);
  const edges = lines.filter((l) => /-->/.test(l));
  for (const e of edges) {
    const [, from, to] = /^ {2}(m_\w+) -->(?:\|"[^"]*"\|)? (m_\w+)$/.exec(e)!;
    expect(nodes.has(from!) && nodes.has(to!)).toBe(true);
  }
  expect(edges.length).toBe(r.edges.length);
  const bad = edges.findIndex((e) => e.includes("1 violation"));
  expect(bad).toBeGreaterThanOrEqual(0);
  expect(m).toContain(`linkStyle ${bad} stroke:#d00,stroke-width:3px`);
});

test("the boundary is the named one, else the first with allow edges", () => {
  expect(pickBoundary({ a: { modules: {} }, b: { modules: {}, allow: { x: ["y"] } } })).toEqual({ name: "b", chosen: "first with allow edges" });
  expect(pickBoundary({ a: { modules: {} } }, "a")).toEqual({ name: "a", chosen: "named" });
  expect(pickBoundary({ a: { modules: {} } }, "z")).toBeUndefined();
});

test("asked for the ranking alone, it opens no file to count its lines and ranks the same", async () => {
  const sized = await fixture();
  const items = sized.domains.flatMap((d) => d.open.map((o) => item(o.id, "Crash in packages/lib/index.ts when empty", { pri: o.pri })));
  const [whole, ranked] = [await domainReport(root, "arch", "named", b, items), await domainReport(root, "arch", "named", b, items, { sized: false })];
  expect(whole.domains.some((d) => d.lines > 0)).toBe(true);
  expect(ranked.domains.map((d) => d.lines)).toEqual([0, 0, 0]);
  expect(ranked.domains.map((d) => ({ ...d, lines: 0 }))).toEqual(whole.domains.map((d) => ({ ...d, lines: 0 })));
});
