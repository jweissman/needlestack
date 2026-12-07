import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HaystackConfig } from "../../../packages/protocol/src/index.ts";
import { lintFacts, verify, type RunContext } from "./execute.ts";
import { runGate } from "./gate.ts";

// NS-315 (Kyrie's N1): one facts snapshot per command. Kyrie's second trial needed requires = ["pins", "lint", …]
// because lint could read a provider's items only after pins had run it; lint alone on a cold clone saw nothing.

let root: string;
let revision: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hs-facts-"));
  const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root, stderr: "pipe" });
  git("init", "-q");
  writeFileSync(join(root, "atlas.md"), "## I. World\n- `travel` Travel\n");
  // The provider counts its runs (outside the repository's sources) and prints items and one pin for this revision.
  writeFileSync(
    join(root, "provide.sh"),
    [
      "echo run >> runs.log",
      'rev=$(git rev-parse HEAD)',
      `printf '{"schema":1,"revision":"%s","items":[{"id":"MG-1","what":"roads join","state":"open","kind":"defect","pri":"P2","capability":"travel"},{"id":"MG-2","what":"rivers flow","state":"closed","capability":"travel"}],"pins":[{"id":"travel/gold","capability":"travel","claim":"gold","proofs":[{"file":"spec/t.mag","test":"gold"}],"holds":true}]}' "$rev"`,
    ].join("\n"),
  );
  git("add", ".");
  git("commit", "-qm", "seed");
  revision = git("rev-parse", "HEAD").stdout.toString().trim();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const config = (): HaystackConfig =>
  ({
    register: { sources: ["provider:specs"] },
    atlas: "atlas.md",
    provider: { specs: { command: "sh provide.sh" } },
    gate: { lintFirst: { requires: ["lint", "pins"] }, pinsFirst: { requires: ["pins", "lint"] } },
  }) as unknown as HaystackConfig;
const context = (): RunContext => ({ root, config: config(), runner: "test", revision });
const runs = () => (existsSync(join(root, "runs.log")) ? readFileSync(join(root, "runs.log"), "utf8").trim().split("\n").length : 0);

test("a cold gate reads a provider's items in lint without pins running first, and the provider runs once", async () => {
  const lintFirst = await runGate(context(), "lintFirst");
  expect(lintFirst.passed).toBe(true);
  expect(runs()).toBe(1);
  // The other order gives the same verdict; a new command is a new snapshot, so it runs the provider again, once.
  const pinsFirst = await runGate(context(), "pinsFirst");
  expect(pinsFirst.passed).toBe(true);
  expect(pinsFirst.requirements.map((r) => [r.requirement, r.passed])).toEqual([["pins", true], ["lint", true]]);
  expect(runs()).toBe(2);
});

test("lint alone on a cold clone sees the provider's items, not 'no items yet'", async () => {
  const r = await lintFacts(context());
  expect(r.errors).toEqual([]);
  expect(r.warnings.filter((w) => w.rule === "missing-source")).toEqual([]);
  expect(r.checked.rows).toBe(2);
});

test("verify builds one snapshot: items and provided pins agree, and the provider ran once", async () => {
  const v = await verify(context());
  expect(v.failures).toEqual([]);
  expect(v.stats.items).toBe(2);
  expect(v.stats.open).toBe(1);
  expect(v.pins.map((p) => p.name)).toContain("travel/gold");
  expect(runs()).toBe(1);
});

test("a provider that fails is a fault every reader sees in the same command", async () => {
  writeFileSync(join(root, "provide.sh"), "echo run >> runs.log\nexit 3\n");
  const ctx = context();
  const v = await verify(ctx);
  expect(v.failures.some((f) => f.startsWith("pin: provider:specs"))).toBe(true);
  expect((await lintFacts(ctx)).errors.find((w) => w.rule === "missing-source")?.message).toContain("the provider gave no items");
  expect(runs()).toBe(1);
});

// NS-316 (Kyrie's N2): configured provider data fails closed.

/** A provider printing exactly this manifest body (the revision is filled in). */
const provider = (body: object) =>
  writeFileSync(join(root, "provide.sh"), `rev=$(git rev-parse HEAD)\ncat <<EOF\n${JSON.stringify({ schema: 1, revision: "REV", ...body }).replace("REV", "$rev")}\nEOF\n`);
const item = (id: string) => ({ id, what: id, state: "open", capability: "travel" });
const pin = (id: string) => ({ id, capability: "travel", claim: id, proofs: [{ file: "spec/t.mag", test: id }], holds: true });

test("a summary that disagrees with the lists fails: a count catches truncation, a digest catches a swap", async () => {
  const { setDigest } = await import("./providers.ts");
  provider({ summary: { items: 3, pins: 1 }, items: [item("MG-1"), item("MG-2")], pins: [pin("travel/gold")] });
  expect((await verify(context())).failures.join("\n")).toContain("summary says 3 items, the manifest lists 2");
  provider({ summary: { items: 2, item_set: setDigest(["MG-1", "MG-2"]) }, items: [item("MG-1"), item("MG-3")], pins: [] });
  expect((await verify(context())).failures.join("\n")).toContain("summary's item_set does not match the items listed");
  provider({ summary: { items: 2, item_set: setDigest(["MG-2", "MG-1"]), pins: 1, pin_set: setDigest(["travel/gold"]) }, items: [item("MG-1"), item("MG-2")], pins: [pin("travel/gold")] });
  expect((await verify(context())).failures).toEqual([]);
});

test("a census fails by name when an ID disappears; new IDs are a notice, and an update only adds", async () => {
  const { tightenRatchets } = await import("./execute.ts");
  const withCensus = (): RunContext => {
    const c = context();
    (c.config.provider as Record<string, { census?: string }>).specs!.census = "census.json";
    return c;
  };
  provider({ items: [item("MG-1"), item("MG-2")], pins: [pin("travel/gold")] });
  // No census yet: everything is new, and the update writes it.
  expect((await verify(withCensus())).notices[0]).toContain("2 items and 1 pins are not in its census yet");
  expect(await tightenRatchets(withCensus())).toEqual(["census specs: +3 (census.json)"]);
  expect(JSON.parse(readFileSync(join(root, "census.json"), "utf8"))).toEqual({ items: ["MG-1", "MG-2"], pins: ["travel/gold"] });
  // One item and the pin disappear, one appears: the gone ones fail, by name, however the count looks.
  provider({ items: [item("MG-1"), item("MG-3")], pins: [pin("travel/silver")] });
  const v = await verify(withCensus());
  expect(v.failures.join("\n")).toContain("1 items in census.json are missing: MG-2");
  expect(v.failures.join("\n")).toContain("1 pins in census.json are missing: travel/gold");
  // An update adds MG-3 and travel/silver but never forgets MG-2: only a person's edit retires an ID.
  await tightenRatchets(withCensus());
  expect(JSON.parse(readFileSync(join(root, "census.json"), "utf8"))).toEqual({ items: ["MG-1", "MG-2", "MG-3"], pins: ["travel/gold", "travel/silver"] });
  expect((await verify(withCensus())).failures.join("\n")).toContain("MG-2");
});

test("a failed attempt never replaces the accepted result: read-only views keep the last good one, and the attempt says why", async () => {
  const { lastAttempt, lastProvided } = await import("./providers.ts");
  await verify(context());
  expect(lastProvided(root, config())[0]!.items!.map((i) => i.id)).toEqual(["MG-1", "MG-2"]);
  provider({ items: [item("MG-1")], pins: [{ id: "travel/gold", capability: "nowhere", proofs: [], holds: true }] });
  expect((await verify(context())).failures.length).toBeGreaterThan(0);
  expect(lastProvided(root, config())[0]!.items!.map((i) => i.id)).toEqual(["MG-1", "MG-2"]);
  expect(lastAttempt(root, "specs")!.faults.join(" ")).toContain('capability "nowhere" is not in the atlas');
});

test("a source naming a provider .haystack does not declare is an error, never an empty register", async () => {
  const c = context();
  c.config.register = { sources: ["provider:spces"] };
  expect((await lintFacts(c)).errors.map((e) => e.rule)).toContain("unknown-provider");
});
