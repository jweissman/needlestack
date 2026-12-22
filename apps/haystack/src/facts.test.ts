import { collecting } from "./observation.ts";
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
// A bare context observes (NS-614); these tests exercise the collecting path, so the fixture says so.
const context = (): RunContext => collecting<RunContext>({ root, config: config(), runner: "test", revision });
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

test("a read-only lint, after a snapshot with items was accepted, calls the lost items an error, not a beginning (Kyrie, PR #2)", async () => {
  expect((await verify(context())).failures).toEqual([]);
  const { lint } = await import("./lint.ts");
  const { localState } = await import("./ledger.ts");
  rmSync(localState(root, "providers"), { recursive: true, force: true });
  const r = await lint(root, config());
  expect(r.errors.find((e) => e.rule === "missing-source")?.message).toContain("the accepted snapshot held 2 items");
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

test("a red pin never hides the register: until something is accepted, reads show the last run that has no fault (NS-692)", async () => {
  const { acceptedResults, lastProvided } = await import("./providers.ts");
  const { readRegister } = await import("./register.ts");
  const ids = async () => (await readRegister(root, config().register)).items.map((i) => i.id);
  // Nothing was ever accepted here, and verify does not pass.
  provider({ items: [item("MG-1"), item("MG-2")], pins: [{ ...pin("travel/gold"), holds: false }] });
  expect((await verify(context())).failures.length).toBeGreaterThan(0);
  expect([await ids(), acceptedResults(root).size]).toEqual([["MG-1", "MG-2"], 0]);
  // One with a fault is not shown.
  provider({ summary: { items: 9 }, items: [item("MG-1")], pins: [] });
  await verify(context());
  expect(await ids()).toEqual([]);
  // A pass accepts, and then only another replaces it (NS-584).
  provider({ items: [item("MG-1"), item("MG-2")], pins: [pin("travel/gold")] });
  expect((await verify(context())).failures).toEqual([]);
  provider({ items: [item("MG-1"), item("MG-2"), item("MG-3")], pins: [{ ...pin("travel/gold"), holds: false }] });
  expect((await verify(context())).failures.length).toBeGreaterThan(0);
  expect([await ids(), lastProvided(root, config())[0]!.items!.length]).toEqual([["MG-1", "MG-2"], 2]);
});

test("a source naming a provider .haystack does not declare is an error, never an empty register", async () => {
  const c = context();
  c.config.register = { sources: ["provider:spces"] };
  expect((await lintFacts(c)).errors.map((e) => e.rule)).toContain("unknown-provider");
});

// NS-317 (Kyrie's N3): a provider may own the map, and every reader names the same capabilities and pins.

test("a provider's capability tree is the atlas: verify, hs atlas, health and ci agree, and reading runs nothing", async () => {
  const { atlasView, renderAtlas, allCapabilities } = await import("./atlas.ts");
  const { readAtlas } = await import("./facts.ts");
  const { touchedPins } = await import("./ci.ts");
  const { asPins } = await import("./providers.ts");
  provider({
    capabilities: [
      { id: "travel.road", title: "Roads", path: ["Play", "Travel"] },
      { id: "travel.river", title: "Rivers", path: ["Play", "Travel"] },
      { id: "page.footer", title: "Footer", path: ["Page"] },
    ],
    items: [{ ...item("MG-1"), capability: "travel.road" }],
    pins: [
      { ...pin("travel.road/joins"), capability: "travel.road" },
      { ...pin("page.footer/sits"), capability: "page.footer", proofs: [{ file: "spec/page.mag", test: "sits" }] },
    ],
  });
  const c = context();
  c.config.atlas = { source: "provider:specs" } as HaystackConfig["atlas"];
  const v = await verify(c);
  expect(v.failures).toEqual([]);
  expect(v.pins.map((p) => p.name).sort()).toEqual(["page.footer/sits", "travel.road/joins"]);
  const ran = runs();

  // Read-only views: the accepted result, no provider run, and the same two pins on the same three capabilities.
  const read = await readAtlas(root, c.config, []);
  expect(read.stale).toBeUndefined();
  expect([...allCapabilities(read.atlas).keys()]).toEqual(["travel.road", "travel.river", "page.footer"]);
  const view = atlasView(read.atlas, []);
  expect([view.totals.capabilities, view.totals.pinned, view.totals.pins]).toEqual([3, 2, 2]);
  expect(renderAtlas(view)).toContain("2/3 pinned (2 pins)");
  expect(view.nodes.map((n) => n.title)).toEqual(["Play", "Page"]);
  const { projectHealth } = await import("./health.ts");
  const health = await projectHealth(root, c.config);
  expect(health.facets.features.says).toContain("2/2 pins hold");
  // hs ci: a changed proof file touches the provided pin that names it.
  expect(touchedPins(read.atlas, asPins(read.providers), ["spec/page.mag"]).map((p) => p.name)).toEqual(["page.footer/sits"]);
  expect(runs()).toBe(ran);
});

test("a provider atlas that is empty or failed is an error in a command; a view says it is stale", async () => {
  const { readAtlas } = await import("./facts.ts");
  const c = context();
  c.config.atlas = { source: "provider:specs" } as HaystackConfig["atlas"];
  provider({ capabilities: [{ id: "travel", path: ["World"] }], items: [item("MG-1")], pins: [] });
  expect((await verify(c)).failures).toEqual([]);
  provider({ items: [item("MG-1")], pins: [] });
  const c2 = context();
  c2.config.atlas = { source: "provider:specs" } as HaystackConfig["atlas"];
  expect((await lintFacts(c2)).errors.map((e) => e.rule)).toContain("missing-atlas");
  // A failed attempt: the view keeps the accepted map and says why it may be old.
  writeFileSync(join(root, "provide.sh"), "exit 4\n");
  await verify(context());
  const read = await readAtlas(root, c.config, []);
  expect(read.atlas.roots.map((n) => n.title)).toEqual(["World"]);
  expect(read.stale).toContain("the last attempt failed");
});

// NS-318 (Kyrie's N4): identity and history. Kyrie's second report said every oldest item was 0d old.

test("a provider item's history is optional: a date gives an age, none gives 'unknown', never 0d", async () => {
  const { stats, render } = await import("./stats.ts");
  provider({
    items: [
      { ...item("MG-1"), date: "2026-11-20", owner: "human", needs: ["MG-2"], section: "I. Play" },
      item("MG-2"),
    ],
    pins: [],
  });
  const c = context();
  await verify(c);
  const s = await stats(c, { now: new Date("2026-12-04T12:00:00Z") });
  expect(s.flow.oldest_open).toEqual([{ id: "MG-1", what: "MG-1", age_days: 14 }]);
  expect(s.flow.unknown_age).toBe(1);
  expect(s.flow.unseen_sources).toEqual(["provider:specs"]);
  const text = render(s);
  expect(text).toContain("(1 of unknown age)");
  expect(text).toContain("flow in provider:specs is unknown");
  expect(text).not.toContain("MG-2 (0d)");
  const mg1 = (await (await import("./register.ts")).readRegister(root, c.config.register)).items.find((i) => i.id === "MG-1")!;
  expect([mg1.owner, mg1.needs, mg1.section, mg1.since]).toEqual(["human", ["MG-2"], "I. Play", "2026-11-20"]);
});

test("a malformed history field is a fault, not a guess", async () => {
  provider({ items: [{ ...item("MG-1"), date: "20 Nov" }, { ...item("MG-2"), needs: "MG-1" }], pins: [] });
  const failures = (await verify(context())).failures.join("\n");
  expect(failures).toContain('item MG-1: date "20 Nov" is not YYYY-MM-DD');
  expect(failures).toContain("item MG-2: needs is not a list of IDs");
});

test("identity is authored: a pin whose claim and proof move keeps its ID, and its census holds", async () => {
  const { tightenRatchets } = await import("./execute.ts");
  const withCensus = (): RunContext => {
    const c = context();
    (c.config.provider as Record<string, { census?: string }>).specs!.census = "census.json";
    return c;
  };
  provider({ items: [item("MG-1")], pins: [pin("travel/gold")] });
  await tightenRatchets(withCensus());
  provider({ items: [{ ...item("MG-1"), what: "roads join, reworded" }], pins: [{ ...pin("travel/gold"), claim: "gold is continuous", proofs: [{ file: "spec/moved.mag", test: "gold, renamed" }] }] });
  const v = await verify(withCensus());
  expect(v.failures).toEqual([]);
  expect(v.notices).toEqual([]);
});

// NS-394: one acceptance rule. Only the verify gate's passing verdict accepts a provider snapshot.
const snapshotFile = () => join(root, ".git", "haystack", "snapshot.json");

test("a non-verify gate that passes does not accept a provider snapshot", async () => {
  const g = await runGate(context(), "lintFirst");
  expect(g.passed).toBe(true);
  expect(existsSync(snapshotFile())).toBe(false);
});

test("hs pins alone does not accept a provider snapshot", async () => {
  const { execute } = await import("./execute.ts");
  const r = await execute(context(), { run: "r", capability: "pins", inputs: {} } as never, () => {});
  expect(r.status).toBe("passed");
  expect(existsSync(snapshotFile())).toBe(false);
});

test("only the verify gate's passing verdict accepts: a failed verify leaves the last accepted", async () => {
  const { acceptSnapshot } = await import("./facts.ts");
  const { factsOf } = await import("./execute.ts");
  const facts = await factsOf(context());
  expect(acceptSnapshot(root, facts, "pins", "holds")).toBeUndefined();
  expect(acceptSnapshot(root, facts, "lintFirst", "holds")).toBeUndefined();
  expect(acceptSnapshot(root, facts, "verify", "fails")).toBeUndefined();
  expect(acceptSnapshot(root, facts, "verify", "unknown")).toBeUndefined();
  expect(existsSync(snapshotFile())).toBe(false);
  expect((await verify(context())).failures).toEqual([]);
  expect(JSON.parse(readFileSync(snapshotFile(), "utf8")).by).toBe("verify");
});

test("verify says how long a slow provider took, or that its kept answer was reused (NS-694)", async () => {
  const { memoScope } = await import("./gitmemo.ts");
  const { trailerOf } = await import("./commands/kit.ts");
  const config_ = { ...config(), provider: { specs: { command: "sleep 0.6; sh provide.sh", shell: true } } } as unknown as HaystackConfig;
  const c = { ...context(), config: config_ };
  const v = await memoScope(() => verify(c));
  expect(v.providers?.map((p) => p.name)).toEqual(["specs"]);
  expect(v.providers![0]!.ms).toBeGreaterThanOrEqual(600);
  const receipt = { revision: "abc", runner: "test", started_at: "2026-12-22T10:00:00.000Z", finished_at: "2026-12-22T10:00:01.200Z", capability: { name: "verify" }, outputs: { providers: v.providers } } as never;
  expect(trailerOf(receipt)).toMatch(/^at abc on test · 1\.2s \(provider specs 0\.\ds\)$/);
  // A quick one, or one whose kept answer was reused, is not worth the words.
  expect(trailerOf({ ...(receipt as object), outputs: { providers: [{ name: "specs", ms: 80 }] } } as never)).toBe("at abc on test · 1.2s");
  // One with inputs answers from its kept result the second time, and says that instead of a time.
  const kept = () => ({ ...context(), config: { ...config(), provider: { specs: { command: "sh provide.sh", inputs: ["atlas.md"] } } } as unknown as HaystackConfig });
  await verify(kept());
  const again = await verify(kept());
  expect(again.providers).toEqual([{ name: "specs", reused: true }]);
  expect(again.evidence.observations.find((o) => o.id === "provider:specs")!.reused).toBe("the revision is the same, and its declared inputs are unchanged");
});

test("a provider that failed is asked again, not answered from its failure (NS-298)", async () => {
  const cfg = { ...config(), provider: { specs: { command: "sh once.sh", inputs: ["atlas.md"] } } } as unknown as HaystackConfig;
  writeFileSync(join(root, "once.sh"), "if [ -f ready ]; then sh provide.sh; else exit 3; fi\n");
  expect((await verify({ ...context(), config: cfg })).failures.join(" ")).toContain("exited 3");
  writeFileSync(join(root, "ready"), "");
  expect((await verify({ ...context(), config: cfg })).failures).toEqual([]);
});

test("a read keys a provider as its run did, its environment and age included (NS-298)", async () => {
  const { providerKey, runProviders } = await import("./providers.ts");
  const p = { command: "sh provide.sh", inputs: ["atlas.md"], cache_env: ["NS298_TOWN"] };
  const was = process.env.NS298_TOWN;
  try {
    process.env.NS298_TOWN = "one";
    const [out] = await runProviders({ root, revision, run: async () => ({ exitCode: 0, stdout: "{}", tail: [] }) }, { provider: { specs: p } });
    expect(out!.input).toBeDefined();
    expect(await providerKey(root, "specs", p, `${revision}+dirty`)).toBe(out!.input!);
    process.env.NS298_TOWN = "two";
    expect(await providerKey(root, "specs", p, revision)).not.toBe(out!.input!);
  } finally {
    if (was === undefined) delete process.env.NS298_TOWN;
    else process.env.NS298_TOWN = was;
  }
});
