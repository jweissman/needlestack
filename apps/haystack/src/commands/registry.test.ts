import { expect, test } from "bun:test";
import { OPS } from "../kernel.ts";
import { COMMANDS as STEWARD } from "../steward.ts";
import { COMMANDS } from "./index.ts";
import { GROUPS, helpAll, manPage, MODES, plumbingGaps, readsOnly, registry, type Command } from "./registry.ts";

// Every word hs answered to before the registry (cli.ts's switch, NS-295).
const OLD = "profile support capabilities explain run ratchets land lane register wake publish note notes handoffs lint atlas intake nominations tidy punchlist recon stats boundaries boundary sprint sprints streams kanban board doctor tutor guru ideas concepts health fleet measure attention assess state upkeep offboard shadow ci trend pins pin ratchet metric agents agent work cold baselines validate burnzone warden steward evolve listen gate mcp kernel serve init verify".split(" ");

test("one registry: every command has a group, a mode, a summary and help lines, and a word routes to one command (NS-295)", () => {
  for (const c of COMMANDS.all) {
    expect(Object.keys(GROUPS)).toContain(c.group);
    expect(Object.keys(MODES)).toContain(c.mode);
    expect(c.summary.length).toBeGreaterThan(10);
    expect(c.usage.length).toBeGreaterThan(0);
    expect(c.usage[0]!.split(/\s/)[0]).toBe(c.name);
    for (const op of c.reads ?? []) expect(OPS as readonly string[]).toContain(op);
  }
  for (const w of OLD) expect(COMMANDS.find(w)).toBeDefined();
  const twice = { name: "x", group: "core", mode: "show", summary: "s", usage: ["x"], run: async () => 0 } as Command;
  expect(() => registry([twice, { ...twice, name: "y", aliases: ["x"] }])).toThrow("command word x is taken by x");
});

test("help is generated from the registry: hs help all lists every listed command by group, and each has a page (NS-295)", async () => {
  const all = helpAll(COMMANDS);
  for (const c of COMMANDS.all.filter((x) => !x.hidden)) expect(all).toContain(`  ${c.usage[0]}`);
  expect(all).not.toContain("  metric NAME");
  const page = manPage(COMMANDS.find("board")!);
  expect(page).toStartWith("hs kanban — ");
  expect(page).toContain("mode      show: reads only");
  expect(page).toContain("aliases   board");
  const cli = (...args: string[]) => Bun.spawnSync([process.execPath, "apps/haystack/src/cli.ts", ...args], { stdout: "pipe", stderr: "pipe" });
  const r = cli("help", "register");
  expect(r.exitCode).toBe(0);
  expect(r.stdout.toString()).toContain("needs     kernel items, item");
  const bad = cli("lane", "frob");
  expect(bad.exitCode).toBe(2);
  expect(bad.stderr.toString()).toContain("hs: that is not a use of lane");
  expect((await Bun.file("apps/haystack/src/cli.ts").text()).split("\n").length).toBeLessThan(300);
});

test("the steward and the warden name only commands the registry holds, and the read grant reaches only what reads (NS-295)", async () => {
  for (const s of STEWARD) {
    const c = COMMANDS.find(s.argv[0]!);
    expect(c).toBeDefined();
    if (s.grant === "read") expect(readsOnly(c!, s.argv)).toBe(true);
  }
  expect(readsOnly(COMMANDS.find("sprint")!, ["sprint"])).toBe(true);
  expect(readsOnly(COMMANDS.find("sprint")!, ["sprint", "plan", "--apply"])).toBe(false);
  expect(readsOnly(COMMANDS.find("note")!, ["note", "-m", "x"])).toBe(false);
  const warden = await Bun.file("apps/haystack/src/warden.ts").text();
  const words = [...warden.matchAll(/argv: \["([a-z]+)"/g)].map((m) => m[1]!);
  expect(words.length).toBeGreaterThan(3);
  for (const w of words) expect(COMMANDS.find(w)).toBeDefined();
});

test("each command says what it is made of: kernel operations, and what it reads beyond the kernel (NS-295)", () => {
  const { onKernel, gaps } = plumbingGaps(COMMANDS);
  expect(onKernel).toContain("atlas");
  expect(onKernel).toContain("tidy");
  expect(gaps.get("history")).toContain("punchlist");
});
