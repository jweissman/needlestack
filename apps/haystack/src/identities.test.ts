import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { lintFacts } from "./run-facts.ts";
import { tightenRatchets } from "./ratchet-tighten.ts";
import type { RunContext } from "./run-context.ts";

// NS-391: one census for Markdown identities: items, capabilities, pins.

let root: string;
const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root, stderr: "pipe", stdout: "pipe" });
const w = (f: string, t: string) => writeFileSync(join(root, f), t);
const REGISTER = "| id | what | state | pri |\n|---|---|---|---|\n| T-1 | first | open | P1 |\n| T-2 | second | closed | P1 |\n";
const ATLAS = "# Atlas\n## I. Core\n### A. Parts\n- `alpha` Alpha\n  - pin: alpha holds → a.test.ts › alpha works\n  - pin: alpha twice → a.test.ts › alpha twice\n- `beta` Beta\n";
const TESTS = 'import { test } from "bun:test";\ntest("alpha works", () => {});\ntest("alpha twice", () => {});\n';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-ident-"));
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  w("register.md", REGISTER);
  w("atlas.md", ATLAS);
  w("a.test.ts", TESTS);
  git("add", ".");
  git("commit", "-qm", "seed");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = (census = true): RunContext => ({
  root,
  runner: "test",
  revision: "r",
  fresh: true,
  config: { register: { sources: ["register.md"], ...(census ? { census: "ratchets/identities.json" } : {}) }, atlas: { source: "atlas.md" } } as unknown as HaystackConfig,
});
const commit = (m: string) => (git("add", "."), git("commit", "-qm", m));
const census = () => JSON.parse(readFileSync(join(root, "ratchets/identities.json"), "utf8"));
const censusErrors = async () => (await lintFacts(ctx())).errors.filter((e) => e.rule === "census").map((e) => e.message);

test("the identity census: a vanished item, pin or capability fails by name; new ones pass; retirement is a person's edit; unconfigured changes nothing", async () => {
  // Before a census exists: a warning, never an error; --update starts it.
  expect(await censusErrors()).toEqual([]);
  expect((await tightenRatchets(ctx()))[0]).toContain("census identities: +");
  expect(census()).toEqual({ items: ["T-1", "T-2"], capabilities: ["alpha", "beta"], pins: ["alpha/alpha-holds", "alpha/alpha-twice"] });
  commit("census");
  expect(await censusErrors()).toEqual([]);
  expect(await tightenRatchets(ctx())).toEqual([]);

  // New ones pass and update records them.
  w("register.md", `${REGISTER}| T-3 | third | open | P2 |\n`);
  w("atlas.md", `${ATLAS}- \`gamma\` Gamma\n  - pin: gamma holds → a.test.ts › alpha works\n`);
  expect(await censusErrors()).toEqual([]);
  expect((await tightenRatchets(ctx()))[0]).toContain("+3");
  expect(census().items).toEqual(["T-1", "T-2", "T-3"]);
  expect(census().pins).toContain("gamma/gamma-holds");
  commit("grow");

  // A deleted row fails naming the ID and the commit that last touched it.
  w("register.md", REGISTER);
  let errs = await censusErrors();
  expect(errs.join("\n")).toContain("T-3");
  expect(errs.join("\n")).toContain("last touched at");
  expect(errs.join("\n")).toContain("by removing it from ratchets/identities.json");
  expect(await tightenRatchets(ctx())).toEqual([]);
  expect(census().items).toContain("T-3");
  w("register.md", `${REGISTER}| T-3 | third | open | P2 |\n`);

  // A deleted pin line fails naming the pin; a deleted capability, naming it (and its pins).
  w("atlas.md", ATLAS.replace("  - pin: alpha twice → a.test.ts › alpha twice\n", "") + "- `gamma` Gamma\n  - pin: gamma holds → a.test.ts › alpha works\n");
  errs = await censusErrors();
  expect(errs).toHaveLength(1);
  expect(errs[0]).toContain("alpha/alpha-twice");
  w("atlas.md", ATLAS);
  errs = await censusErrors();
  expect(errs.join("\n")).toContain("gamma");
  expect(errs.join("\n")).toContain("capabilities");

  // A deliberate retirement: the ID leaves the census in the same change.
  const c = census();
  c.capabilities = c.capabilities.filter((x: string) => x !== "gamma");
  c.pins = c.pins.filter((x: string) => x !== "gamma/gamma-holds");
  w("ratchets/identities.json", `${JSON.stringify(c, null, 2)}\n`);
  expect(await censusErrors()).toEqual([]);
  commit("retire gamma");

  // A census that was committed and is gone is an error, not empty.
  rmSync(join(root, "ratchets/identities.json"));
  expect((await censusErrors()).join("\n")).toContain("was committed");

  // Without the key, nothing is judged.
  w("register.md", "| id | what | state | pri |\n|---|---|---|---|\n| T-9 | only | open | P1 |\n");
  const plain = await lintFacts(ctx(false));
  expect(plain.errors.filter((e) => e.rule === "census")).toEqual([]);
  expect(plain.identities).toBeUndefined();
});

test("NS-404: new IDs are one notice in verify's watch list and in stats; offboarding removes the census file", async () => {
  const { watchList, censusNotice } = await import("./verify.ts");
  const { haystackFiles } = await import("./upkeep.ts");
  expect(await censusNotice(ctx(false))).toBeUndefined();
  await tightenRatchets(ctx());
  commit("census");
  expect(await censusNotice(ctx())).toBeUndefined();
  expect((await watchList(ctx())).notices).toEqual([]);
  w("register.md", `${REGISTER}| T-3 | third | open | P2 |\n`);
  const notice = (await watchList(ctx())).notices;
  expect(notice).toHaveLength(1);
  expect(notice[0]).toContain("1 new ID is not in ratchets/identities.json yet");
  const { stats, render } = await import("./stats.ts");
  const s = await stats(ctx());
  expect(s.census).toBe(notice[0]);
  expect(render(s)).toContain(`census     ${notice[0]}`);
  expect(haystackFiles(root, ctx().config)).toContain("ratchets/identities.json");
  expect(haystackFiles(root, ctx(false).config)).not.toContain("ratchets/identities.json");
});

test("hs ratchets --update records a new id without running the suite that a number is read from, and names that number (NS-1173)", () => {
  const hs = (...a: string[]) => {
    const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: "1", HAYSTACK_OFFLINE: "1", CI: undefined };
    return Bun.spawnSync([process.execPath, join(import.meta.dir, "cli.ts"), "ratchets", "--update", ...a], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env }).stdout.toString();
  };
  w(".haystack", '[register]\nsources = ["register.md"]\ncensus = "identities.json"\n\n[atlas]\nsource = "atlas.md"\n\n[support.test]\ncommand = "echo ran >> .git/ran; echo 7 pass"\npermissions = ["repository:read"]\ncache_inputs = ["*.ts"]\n\n[ratchet.passing]\nfrom = "repo:test"\npattern = "(\\\\d+) pass"\ncompare = "nondecreasing"\nbaseline = "passing.json"\n');
  const runs = () => Bun.spawnSync(["cat", ".git/ran"], { cwd: root }).stdout.toString().split("\n").length - 1;
  // The first number is read, since it was asked to be written.
  expect(hs()).toContain("passing: none → 7");
  commit("held");
  w("register.md", `${REGISTER}| T-3 | third | open | P2 |\n`);
  w("a.test.ts", `${TESTS}// more\n`);
  const before = runs();
  const said = hs();
  expect(said).toContain("census identities: +1");
  expect(said).toContain("not read: passing: repo:test has not passed on these files (hs ratchets --update --run runs it)");
  expect(runs()).toBe(before);
  hs("--run");
  expect(runs()).toBe(before + 1);
});
