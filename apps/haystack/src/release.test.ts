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
  put(".haystack", '[register]\nsources = ["docs/register.md"]\nkinds = ["initiative", "defect", "requirement", "friction", "debt"]\n');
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
  expect(p.preconditions.map((c: { name: string }) => c.name)).toEqual([expect.stringContaining("CI is green"), "the version is newer", "the tag is not taken", "the release gate holds"]);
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
  expect(taken.preconditions.find((c) => c.name === "the tag is not taken")!.ok).toBe(false);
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
