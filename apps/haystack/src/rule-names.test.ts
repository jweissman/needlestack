// NS-945: a register rule over a name that nothing has counts nothing, so it is unknown and named, never a pass: in gates, missions and hs lint.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const BIN = join(import.meta.dir, "../../../bin/hs");
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

/** One open P1 in `hall`; `lamp` is in the feature map and no item names it. */
function repo(more: string, files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "hs-names-"));
  roots.push(root);
  const all = {
    ".haystack": `[register]\nsources = ["r.md"]\n[atlas]\nsource = "atlas.md"\n${more}`,
    "r.md": "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| X-1 | a fault | defect | open | P1 | hall |\n",
    "atlas.md": "## I. House\n\n- `lamp` Lamp\n",
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  return (...args: string[]) => {
    const p = Bun.spawnSync([process.execPath, BIN, ...args], { cwd: root, env: { ...process.env, CI: "", HAYSTACK_TELEMETRY: "off" } });
    return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
  };
}

const gate = (rule: string) => `[gate.g]\nrequires = ["register: ${rule}"]\n`;

test("a rule over a capability, kind or priority that is not there is unknown, by name, in the gate and in lint", () => {
  for (const [rule, says] of [
    ["no open P1 in hal", "no capability hal in the register or the feature map (did you mean hall?)"],
    ["no open defcet", "no kind defcet (did you mean defect?)"],
    ["no open P7", "no priority P7"],
    ["no open P1 in scope", "judges a mission's scope"],
  ]) {
    const hs = repo(gate(rule!));
    for (const cmd of [["gate", "g"], ["lint"]]) {
      const r = hs(...cmd);
      expect(r.code).not.toBe(0);
      expect(r.out).toContain(says!);
    }
  }
});

test("a capability that is in the register or the map, and has nothing open, holds; one with an open item fails", () => {
  for (const rule of ["no open P0 in hall", "no open P1 in lamp", "no open friction"]) {
    const hs = repo(gate(rule));
    expect(hs("gate", "g").code).toBe(0);
    expect(hs("lint").code).toBe(0);
  }
  const failing = repo(gate("no open P1 in hall"))("gate", "g");
  expect(failing.code).toBe(1);
  expect(failing.out).toContain("X-1");
});

const mission = (targets: string[]) => ({
  "docs/missions.md": "| id | name | state | started | target | brief |\n|---|---|---|---|---|---|\n| m1-alpha-r1 | keen-otter | active |  |  | docs/missions/m1.md |\n",
  "docs/missions/m1.md": `---\ngoal: a house\nscope: capability = hall\ntargets:\n${targets.map((t) => `  - "${t}"\n`).join("")}---\n`,
});

test("a mission's targets are held to the same names, and `in scope` is its scope", () => {
  const hs = repo("[missions]\n", mission(["register: no open P1 in hal", "register: no open P1 in scope", "register: no open P0 in scope"]));
  const lint = hs("lint");
  expect(lint.code).toBe(1);
  expect(lint.out).toContain("did you mean hall?");
  expect(lint.out).not.toContain("in scope:");
  const targets = JSON.parse(hs("mission", "--json").out).mission.targets;
  expect(targets.map((t: { outcome: string }) => t.outcome)).toEqual(["unknown", "fails", "holds"]);
});

/** The four cases of NS-945: capability `hall` with one open P1, asked through hs lint and hs gate. */
function cases(rule: string, atlas = 'source = "atlas.md"') {
  const hs = repo("", {
    ".haystack": `[register]\nsources = ["r.md"]\n[atlas]\n${atlas}\n${atlas.includes("provider:") ? '[provider.map]\ncommand = "exit 1"\n' : ""}${gate(rule)}`,
  });
  const lint = hs("lint", "--json");
  const receipt = JSON.parse(hs("gate", "g", "--json").out.trim().split("\n").at(-1)!);
  const judged = receipt.outputs.requirements[0];
  const said = JSON.parse(lint.out);
  return { lint: { code: lint.code, errors: said.errors.map((e: { message: string }) => e.message).join("\n"), warnings: said.warnings.map((e: { message: string }) => e.message).join("\n") }, code: hs("gate", "g").code, outcome: judged.outcome as string, causes: judged.causes as string[] | undefined, detail: (judged.detail as string[]).join("\n") };
}

test("the capability is there with an open item: the rule fails and names it, and lint has nothing against the rule", () => {
  const c = cases("no open P1 in hall");
  expect([c.outcome, c.code, c.lint.code]).toEqual(["fails", 1, 0]);
  expect(c.detail).toContain("X-1");
});

test("no such capability, the map read whole: unknown, config, with the nearest name, in the gate and in lint", () => {
  const c = cases("no open P1 in hal");
  expect([c.outcome, c.causes, c.code, c.lint.code]).toEqual(["unknown", ["config"], 1, 1]);
  expect(c.detail).toContain("did you mean hall?");
  expect(c.lint.errors).toContain("did you mean hall?");
});

test("a real capability with nothing open holds", () => {
  const c = cases("no open P1 in lamp");
  expect([c.outcome, c.code, c.lint.code]).toEqual(["holds", 0, 0]);
});

test("the map's provider could not be read: unknown, unread, and the name is not called a mistake", () => {
  const c = cases("no open P1 in lamp", 'source = "provider:map"');
  expect([c.outcome, c.causes, c.code]).toEqual(["unknown", ["unread"], 1]);
  expect(c.detail).toContain("the feature map from provider:map was not read");
  expect(c.detail).not.toContain("did you mean");
  // lint fails for the map it was not given, names the source, and of the rule says only that it does not know.
  expect(c.lint.code).toBe(1);
  expect(c.lint.errors).toContain("the provider gave no capabilities");
  expect(c.lint.errors).not.toContain("lamp");
  expect(c.lint.warnings).toContain("whether lamp is a capability is not known: the feature map from provider:map was not read");
});

test("a capability covers what is under it, and an alias is the capability it stands for", () => {
  for (const [rule, more] of [["no open P1 in house", ""], ["no open P1 in lamp", '[atlas.aliases]\n"house/old" = "lamp"\n']]) {
    const hs = repo("", {
      ".haystack": `[register]\nsources = ["r.md"]\n[atlas]\nsource = "atlas.md"\n${more}${gate(rule!)}`,
      "r.md": "| id | what | kind | state | pri | capability |\n|---|---|---|---|---|---|\n| X-1 | a fault | defect | open | P1 | house/old |\n",
    });
    const r = hs("gate", "g");
    expect([r.code, r.out.includes("X-1")]).toEqual([1, true]);
  }
});
