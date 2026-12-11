// NS-499: hs release, on a temp repository with a tag and a register: grouping, the version, the preconditions, and
// --apply refused unless they all hold. The gh calls and the gate are injected; nothing here reaches the network.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHaystackConfig } from "../../../packages/protocol/src/index.ts";
import { apply, grouped, nextVersion, newer, notesOf, plan, render, trim, type Gh } from "./release.ts";

let root: string;
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=a@b", "-c", "user.name=a", ...a], { cwd: root });
const row = (id: string, what: string, kind: string, state: string) => `| ${id} | ${what} | ${kind} | ${state} | P2 |`;
const table = (rows: string[]) => `# Register\n\n| id | what | kind | state | pri |\n|---|---|---|---|---|\n${rows.join("\n")}\n`;
const put = (path: string, text: string) => (mkdirSync(join(root, path, ".."), { recursive: true }), writeFileSync(join(root, path), text));

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hs-release-"));
  put(".haystack", '[register]\nsources = ["docs/register.md"]\nkinds = ["initiative", "defect", "requirement", "friction", "debt"]\n\n[gate.release]\ndescription = "x"\nrequires = []\n');
  put(".github/workflows/release.yml", "name: release\\n");
  put("package.json", '{"name":"x","version":"1.2.3"}');
  put("docs/register.md", table([row("T-1", "old closed thing", "defect", "closed"), row("T-2", "a fix to land", "defect", "open"), row("T-3", "a feature to land", "requirement", "open"), row("T-4", "a rough edge to land", "friction", "open"), row("T-5", "still open", "defect", "open"), row("T-6", "a chore to land", "debt", "open")]));
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "the last release");
  git("tag", "v1.2.3");
  put("docs/register.md", table([row("T-1", "old closed thing", "defect", "closed"), row("T-2", "a fix to land", "defect", "closed"), row("T-3", "a feature to land (docs/design/x.md §2) " + "and a long tail of words ".repeat(12), "requirement", "closed"), row("T-4", "a rough edge to land", "friction", "closed"), row("T-5", "still open", "defect", "open"), row("T-6", "a chore to land", "debt", "closed"), row("T-7", "born closed", "defect", "closed")]));
  git("add", "-A");
  git("commit", "-qm", "work");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const calls: string[] = [];
const gh = (ci: Awaited<ReturnType<Gh["ciAt"]>> = { state: "success", detail: "haystack CI passed" }): Gh => ({
  ciAt: async () => ci,
  lastRun: async () => ({ state: "success", url: "https://example.invalid/run/1" }),
  dispatchRelease: async (v, s) => (calls.push(`${v}\n${s}`), { ok: true, detail: "dispatched" }),
});
const gateOk = async () => ({ ok: true, detail: "hs gate release holds" });
const config = () => readHaystackConfig(root);

test("what closed since the tag is grouped: enhancements, fixes, friction, others last, in the register's words", async () => {
  const p = await plan(root, await config(), { gh: gh(), runGate: gateOk, gate: true });
  expect(p.last).toBe("v1.2.3");
  expect(Object.keys(p.groups)).toEqual(["enhancements", "fixes", "friction", "other"]);
  expect(p.groups.enhancements).toHaveLength(1);
  expect(p.groups.enhancements[0]).toStartWith("T-3: a feature to land and a long tail");
  expect(p.groups.enhancements[0]).not.toContain("docs/design");
  expect(p.groups.enhancements[0]!.length).toBeLessThan(120);
  expect(p.groups.enhancements[0]).toEndWith("…");
  expect(p.groups.fixes).toEqual(["T-2: a fix to land", "T-7: born closed"]);
  expect(p.groups.friction).toEqual(["T-4: a rough edge to land"]);
  expect(p.groups.other).toEqual(["T-6: a chore to land"]);
  const all = Object.values(p.groups).flat().join("\n");
  expect(all).not.toContain("T-1:");
  expect(all).not.toContain("T-5:");
  expect(render(p)).toContain("Enhancements (1)");
  expect(notesOf(p.groups)).toStartWith("### Enhancements\n\n- T-3:");
});

test("the version: a sprint is a patch, a mission's close a minor, --version overrides", async () => {
  expect(nextVersion("v1.2.3", false)).toBe("1.2.4");
  expect(nextVersion("v1.2.3", true)).toBe("1.3.0");
  expect(nextVersion(null, false)).toBe("0.1.0");
  expect(newer("1.10.0", "1.9.9")).toBe(true);
  expect(newer("1.2.3", "1.2.3")).toBe(false);
  const p = await plan(root, await config(), { gh: gh(), runGate: gateOk, gate: true });
  expect(p.version).toBe("1.2.4");
  expect((await plan(root, await config(), { gh: gh(), runGate: gateOk, gate: true, version: "2.0.0" })).version).toBe("2.0.0");
});

test("a mission closed since the tag makes a minor", async () => {
  const m = (state: string) => `# Missions\n\n| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n| m1-alpha-r1 | steady-heron | ${state} | 2026-01-01 | — | — |\n`;
  put(".haystack", '[register]\nsources = ["docs/register.md"]\nkinds = ["initiative", "defect", "requirement", "friction", "debt"]\n\n[missions]\nregister = "docs/missions.md"\ndir = "docs/missions"\n');
  put("docs/missions.md", m("active"));
  git("add", "-A");
  git("commit", "-qm", "missions");
  expect((await plan(root, await config(), { gh: gh(), runGate: gateOk, gate: true })).version).toBe("1.2.4");
  put("docs/missions.md", m("done"));
  expect((await plan(root, await config(), { gh: gh(), runGate: gateOk, gate: true })).version).toBe("1.3.0");
  git("checkout", "-q", "--", ".haystack", "docs/missions.md");
  git("reset", "-q", "--hard", "HEAD~1");
});

test("--json shape: version, last, groups, preconditions with name, ok and detail", async () => {
  const p = JSON.parse(JSON.stringify(await plan(root, await config(), { gh: gh(), runGate: gateOk, gate: true })));
  expect(Object.keys(p).sort()).toEqual(["groups", "last", "preconditions", "schema", "version", "why"]);
  expect(p.preconditions.map((c: { name: string }) => c.name)).toEqual(["main's CI", "the version", "the tag", "the release gate", "the release workflow"]);
  for (const c of p.preconditions) expect(Object.keys(c).sort()).toEqual(["detail", "name", "ok"]);
  expect(p.preconditions.every((c: { ok: boolean }) => c.ok === true)).toBe(true);
});

test("a failing precondition blocks --apply, and nothing is dispatched", async () => {
  calls.length = 0;
  for (const [what, p] of [
    ["CI red", await plan(root, await config(), { gh: gh({ state: "failure", detail: "concluded 'failure'" }), runGate: gateOk, gate: true })],
    ["CI unknown", await plan(root, await config(), { gh: gh({ state: "unknown", detail: "gh is not installed" }), runGate: gateOk, gate: true })],
    ["gate red", await plan(root, await config(), { gh: gh(), runGate: async () => ({ ok: false, detail: "exited 1" }), gate: true })],
    ["gate not run", await plan(root, await config(), { gh: gh(), runGate: gateOk })],
    ["version not newer", await plan(root, await config(), { gh: gh(), runGate: gateOk, gate: true, version: "1.2.3" })],
  ] as const) {
    const r = await apply(p, gh());
    expect(r.ok, what).toBe(false);
    expect(r.message, what).toStartWith("refused:");
  }
  expect(calls).toEqual([]);
  const taken = await plan(root, await config(), { gh: gh(), runGate: gateOk, gate: true, version: "1.2.3" });
  expect(taken.preconditions.find((c) => c.name === "the tag")!.ok).toBe(false);
});

test("--apply with every precondition holding dispatches release.yml with the grouped notes as the summary", async () => {
  calls.length = 0;
  const p = await plan(root, await config(), { gh: gh(), runGate: gateOk, gate: true });
  const r = await apply(p, gh());
  expect(r.ok).toBe(true);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toStartWith("1.2.4\n### Enhancements");
  expect(calls[0]).toContain("### Fixes\n\n- T-2: a fix to land");
});

test("trim and grouped keep short words whole", () => {
  expect(trim("short words")).toBe("short words");
  expect(grouped([{ id: "X-1", what: "w", kind: "defect" } as never]).fixes).toEqual(["X-1: w"]);
});

test("bare plan does not run the gate, and says so; HAYSTACK_OFFLINE skips the CI lookup", async () => {
  let ran = false;
  const p = await plan(root, await config(), { gh: gh(), runGate: async () => ((ran = true), { ok: true, detail: "" }) });
  expect(ran).toBe(false);
  expect(render(p)).toContain("? the release gate: not run (hs release --gate, or --apply runs it)");
  expect((await apply(p, gh())).ok).toBe(false);
  expect(process.env.HAYSTACK_OFFLINE).toBe("1");
  const { realGh } = await import("./release.ts");
  expect((await realGh(root).ciAt("abc")).detail).toBe("not checked (offline)");
});

test("the not-ready line counts the checks and names them; the lines above carry the detail", async () => {
  const p = await plan(root, await config(), { gh: gh({ state: "failure", detail: "haystack CI at abc1234 concluded 'failure'" }), runGate: async () => ({ ok: false, detail: "exited 1" }), gate: true });
  const text = render(p);
  expect(text).toContain("not ready: 2 checks do not hold (main's CI, the release gate)");
  expect(text).toContain("✗ main's CI: haystack CI at abc1234 concluded 'failure'");
});

async function fresh(opts: { tag: boolean; items: number; workflow: boolean; gate: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), "hs-release-fresh-"));
  const w = (path: string, text: string) => (mkdirSync(join(dir, path, ".."), { recursive: true }), writeFileSync(join(dir, path), text));
  w(".haystack", `[register]\nsources = ["docs/register.md"]\nkinds = ["defect", "requirement", "friction"]\n${opts.gate ? '\n[gate.release]\ndescription = "x"\nrequires = []\n' : ""}`);
  w("package.json", '{"name":"x","version":"0.0.1"}');
  if (opts.workflow) w(".github/workflows/release.yml", "name: release\n");
  const kinds = ["requirement", "defect", "friction"];
  w("docs/register.md", table(Array.from({ length: opts.items }, (_, i) => row(`K-${i + 1}`, `item number ${i + 1}`, kinds[i % 3]!, "closed"))));
  const g = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.email=a@b", "-c", "user.name=a", ...a], { cwd: dir });
  g("init", "-q", "-b", "main");
  g("add", "-A");
  g("commit", "-qm", "all of it");
  if (opts.tag) g("tag", "v0.0.1");
  return dir;
}

test("with no release yet, the history is counted and sampled, not dumped; --all lists it", async () => {
  const dir = await fresh({ tag: false, items: 60, workflow: true, gate: true });
  try {
    const p = await plan(dir, await readHaystackConfig(dir), { gh: gh(), runGate: gateOk });
    const text = render(p);
    expect(text).toContain("no release yet: the first release would include 60 closed items (by kind: 20 enhancements, 20 fixes, 20 friction)");
    expect(text).toContain("… and 15 more (hs release --all)");
    expect(text.split("\n").filter((l) => /^ {2}K-/.test(l))).toHaveLength(15);
    expect(render(p, { all: true }).split("\n").filter((l) => /^ {2}K-/.test(l))).toHaveLength(60);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("with a previous tag, a long group is capped at 15 lines", async () => {
  const dir = await fresh({ tag: true, items: 0, workflow: true, gate: true });
  try {
    const w = (path: string, text: string) => writeFileSync(join(dir, path), text);
    w("docs/register.md", table(Array.from({ length: 40 }, (_, i) => row(`K-${i + 1}`, `fix ${i + 1}`, "defect", "closed"))));
    const text = render(await plan(dir, await readHaystackConfig(dir), { gh: gh(), runGate: gateOk }));
    expect(text).toContain("Fixes (40)");
    expect(text).toContain("… and 25 more (hs release --all)");
    expect(text.split("\n").filter((l) => /^ {2}K-/.test(l))).toHaveLength(15);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without release.yml or [gate.release], it says what does not apply, and --apply refuses with that one line", async () => {
  const dir = await fresh({ tag: false, items: 3, workflow: false, gate: false });
  try {
    calls.length = 0;
    const p = await plan(dir, await readHaystackConfig(dir), { gh: gh(), runGate: gateOk, gate: true });
    const text = render(p);
    expect(text).toContain("- the release gate: does not apply: no [gate.release] in .haystack");
    expect(text).toContain("✗ the release workflow: no release workflow (.github/workflows/release.yml): hs release --apply cannot dispatch here");
    expect(text).toContain("not ready: 1 check does not hold (the release workflow)");
    const r = await apply(p, gh());
    expect(r).toEqual({ ok: false, message: "refused: no release workflow (.github/workflows/release.yml): hs release --apply cannot dispatch here" });
    expect(calls).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
